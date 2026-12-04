#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""model-tracker: 无人值守审核 agent —— 替代人工按 y/n 的那个「守夜人」。

职责：读 data/releases.json 中 status = "pending" 的记录，判断它到底属于哪一类，
      并按置信度决定 approved / rejected / 保持 pending。

设计要点
--------
1. 不做二元丢弃，而是分类。你勾选的四个类别全部保留，只是进不同视图：
      model_release  全新模型 / 新系列 / 变体 / 尺寸 / 升级版   -> approved（入库，暂不对外展示）
      api_change     定价 / API / 限流 / 上下文缓存等变更        -> approved（入库，暂不对外展示）
      research       论文 / 数据集 / 评测 / 安全评估             -> approved（入库，暂不对外展示）
      company_news   公司合作 / 政策 / 客户案例 / 融资            -> rejected（默认不展示）
      tool_release   库或客户端的版本号（transformers v5.23.0）  -> rejected（默认不展示）

2. 置信度分流，这是无人值守的安全阀：
      高置信  -> 直接落定（approved / rejected）
      低置信  -> 保持 pending，附上 reasons，等你回来批量看
   错放上线的风险因此接近零，而你回来只需处理例外，不用重看全部。

3. 每条决策都写 reasons 字段。规则层完全可解释，出错时能立刻定位是哪条规则。

4. LLM 层可插拔但默认关闭。规则层先跑，统计准确率后再决定是否接入。

用法
----
    python agent.py                # 处理所有 pending
    python agent.py --dry-run      # 只打印判断，不写文件
    python agent.py --limit 20     # 最多处理 20 条
    python agent.py --explain 123  # 解释某条记录为什么被判成这样
    python agent.py --force-reclassify   # 规则改过后重跑全部记录（跳过人工判定的）
"""

import argparse
import json
import os
import re
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DATA_DIR = ROOT / "data"
RELEASES_PATH = DATA_DIR / "releases.json"

# ---------------------------------------------------------------- 分类常量

CAT_MODEL = "model_release"
CAT_API = "api_change"
CAT_RESEARCH = "research"
CAT_NEWS = "company_news"
CAT_TOOL = "tool_release"

# 展示优先级：决定 approved 之后进哪个视图
PRIMARY_CATEGORIES = {CAT_MODEL}
SECONDARY_CATEGORIES = {CAT_API, CAT_RESEARCH}

# 置信度阈值：达到即自动落定，低于则保持 pending 等人工
CONFIDENCE_AUTO = 0.70

STATUS_APPROVED = "approved"
STATUS_REJECTED = "rejected"
STATUS_PENDING = "pending"

# ---------------------------------------------------------------- 规则表

# 模型名模式：命中即强烈指向「模型发布」
# 摘要里明确点名新模型的措辞。标题常是 API / 产品名，模型名只出现在摘要。
# 例：「Gemini Decisions API, powered by our state-of-the-art model Gemini Decision」
#
# name 捕获组不要求版本号 —— 「Gemini Decision」「Claude Code」这类产品名没有版本号，
# 而 MODEL_NAME_RE 为了避免误判裸词（step / nova / phi）要求必须带数字，会漏掉它们。
POWERED_BY_RE = re.compile(
    r"\b(?:powered|built|trained|backed)\s+by\s+"
    r"(?:our\s+)?(?:new\s+|latest\s+|state-of-the-art\s+)?(?:model\s+)?"
    r"(?P<name>[A-Z][\w.\-]*(?:\s+[A-Z][\w.\-]*){0,3})",
    re.I,
)

# 捕获到的名字尾部常带介词短语（「Gemini Decision for fast」），需要截断
_NAME_TAIL_RE = re.compile(
    r"\s+(?:for|to|with|that|which|in|on|and|or|the|a|an|at|of|from|by|as|is|was)\b.*$",
    re.I,
)


def clean_model_name(raw):
    """去掉捕获到的模型名尾部的介词短语。"""
    return _NAME_TAIL_RE.sub("", (raw or "").strip()).strip()

MODEL_NAME_RE = re.compile(
    r"""
    # 注意：每个模式都要求带数字或明确后缀，避免把英文裸词（step / nova / phi / flux）
    # 误判成模型名 —— 「A step toward...」曾被误判为阶跃 Step 模型。
    \b(
        GPT-\d[\w.\-]*                 # GPT-6, GPT-5.1, GPT-6-Astra
      | o[134](?:-[\w.]+)?             # o1, o3-mini, o4
      | Claude\s+(?:Opus|Sonnet|Haiku|Fable|Mythos)\s*[\d.]*\w*
      | Claude\s+\d[\w.\-]*
      | Gemini\s+[\w.\-]*\d[\w.\-]*   # Gemini 3 Pro
      | Gemini\s+(?:Flash|Pro|Ultra)\b
      | Llama\s*\d[\w.\-]*
      | Qwen[\d.\-]*\w*                # Qwen3, Qwen2.5-VL-32B
      | QwQ-?[\w.\-]*\d                 # QwQ-32B
      | QVQ-?[\w.\-]*\d                 # QVQ-Max, QVQ-72B
      | QVQ\b                           # QVQ（无数字后缀的写法）
      | QwQ\b                           # QwQ
      | DeepSeek[-\w.]*\d               # DeepSeek-V4.1-Flash
      | DeepSeek\s+V[\d.]+              # DeepSeek V2.5（空格写法）
      | deepseek[-\w]*                  # deepseek-coder / deepseek-chat（小写写法）
      | GLM-?\d[\w.\-]*                 # GLM-5.4
      | Kimi[\s-]?[\w.]*\d              # Kimi K3.1 Pro / Kimi-k2（国内常见空格写法）
      | MiniMax[\s-]?[\w.]*\d           # MiniMax M3.1 Flash / MiniMax-M4
      | Mistral\s+\w*\d\w*              # Mistral Large 4
      | Grok-?\d[\w.\-]*
      | Doubao[-\w.]*\d
      | ERNIE[-\w.]*\d
      | Yi-?\d[\w.\-]*                  # Yi-Lightning
      | Step[\s-]?\d[\w.\-]*            # Step-5 / Step 5（必须带数字）
      | Ling[-\w.]*\d                   # Ling-3.1
      | Baichuan-?\d[\w.\-]*
      | InternLM-?\d[\w.\-]*
      | Hunyuan[-\w.]*\d
      | Tiangong[-\w.]*\d
      | Nemotron[-\w.]*\d
      | Command\s+[\w.\-]*\d
      | Phi-?\d[\w.\-]*
      | Nova[\s-]?\d[\w.\-]*            # Nova 2 / Nova-2（必须带数字）
      | Llava[-\w.]*\d
      | Flux-?\d[\w.\-]*
      | Whisper-?\d[\w.\-]*
      | GPT-4o[\w.\-]*                 # GPT-4o, GPT-4o-mini
      | Codex[\w.\-]*
      | Sora[-\w.]*\d
      | Genie\s*\d[\w.\-]*              # Genie 4（世界模型）
      | AlphaProof[\w.\-]*             # AlphaProof Code
      | AlphaFold[\w.\-]*
      | AlphaZero[\w.\-]*
      | EmbeddingGemma[\w.\-]*         # EmbeddingGemma 2
      | Gemini\s+Omni[\w.\-]*          # Gemini Omni 1.2 Flash
      | Gemini\s+Robotics[\w.\-]*      # Gemini Robotics 2.5
      | Gemma\s*\d[\w.\-]*             # Gemma 3
      | Imagen[\w.\-]*\d
      | Veo\s*\d[\w.\-]*
      | Claude\s+Code[\w.\-]*
      | Computer\s+Use[\w.\-]*
      | WebGPT[\w.\-]*
      | DALL[-\s]?E[\w.\-]*
      | Whisper[\w.\-]*
      | TTS[\w.\-]*\d
      | Speech\s*\d[\w.\-]*            # MiniMax Speech 2.8
      | Music[\w.\-]*\d
      | Hy\d[\w.\-]*                   # 腾讯 Hy4 / Hy4 flash
      | MiMo[-\w.]*\d                  # 小米 MiMo-V2.6
      | ERNIE[-\w.]*\d
      | Solar\s+[\w.\-]*\d             # Upstage Solar Mini 4.5
      | LFM\d[\w.\-]*                  # LiquidAI LFM3
      | Inkling[\w.\-]*\d              # Thinking Machines Inkling 2
      | Flint[\w.\-]*\d                # Recursive Flint 1.1
      | Muse\s+\w+                     # Meta Muse Ember
      | dots\b                         # OpenAI 的 dots 产品线
    )\b
    """,
    re.X | re.I,
)

# 发布动词：标题里出现说明是「发布/推出」某个东西
RELEASE_VERB_RE = re.compile(
    r"\b(introduc\w*|announc\w*|releas\w*|launch\w*|unveil\w*|debut\w*|"
    r"now\s+available|is\s+here|open[-\s]sourc\w*|"
    r"发布|推出|上线|开源)\b",
    re.I,
)

# 弱动词：update / improve / expand 这类词在合作公告、综述文章里也很常见，
# 不能单独作为「发布」的证据 —— 需标题以模型名开头，或无新闻信号时才采信。
WEAK_VERB_RE = re.compile(
    r"\b(update[ds]?|upgrad\w*|improv\w*|expand\w*|extend\w*|accelerat\w*|"
    r"升级|更新)\b",
    re.I,
)

# 纯版本号：库/客户端发版，不是模型发布
VERSION_ONLY_RE = re.compile(
    r"^\s*(?:patch\s+release\s+|release[:\s]+)?v?\d+\.\d+(?:\.\d+)?"
    r"(?:[-.](?:rc|beta|alpha|preview)\d*)?\s*$",
    re.I,
)
# 版本号 + 冒号后带内容（如 "v5.22.0: Mistral Large 4 (Le Chonk)"）
VERSION_PREFIX_RE = re.compile(
    r"^\s*(?:patch\s+release\s+|release[:\s]+)?v?\d+\.\d+(?:\.\d+)?"
    r"(?:[-.](?:rc|beta|alpha|preview)\d*)?\s*[:\-–]\s*(.+)$",
    re.I,
)

# 公司新闻信号
NEWS_RE = re.compile(
    r"\b(partner\w*|collaborat\w*|IPO|roadshow|funding|raises?|valuation|"
    r"policy|usage\s+policy|terms\s+of|governance|board|appoint\w*|hires?|"
    r"customer\s+stor\w*|case\s+stud\w*|how\s+\w+\s+(?:uses|ships|builds|raises)|"
    r"for\s+(?:chile|scientists|healthcare|businesses|developers\s+in)|"
    r"mission|initiative|program|alliance|coalition|pledge|commit\w*|"
    r"expansion|opens?\s+\w+\s+office|award|celebrat\w*|anniversary|"
    r"合作|战略|伙伴|融资|上市|政策|合规|客户案例|携手)\b",
    re.I,
)

# 客户案例：某公司「用我们的模型做出了什么」。即使标题含模型名也不是发布。
# 例：「Hebbia sees improvements in financial research with GPT-6」
#     「Momentic builds software tests that adapt as products change」
CUSTOMER_STORY_RE = re.compile(
    r"\b("
    # 「公司名 + 动词 + …」句式，动词是客户视角的动作
    r"^\s*[A-Z][\w.\-]+\s+(?:sees|saw|helps?|helped|builds?|built|ships?|shipped|"
    r"uses?|used|automates?|automated|accelerates?|accelerated|improves?|improved|"
    r"transforms?|transformed|scales?|scaled|cuts?|cut|reduces?|reduced|"
    r"raises?|raised|wins?|won|delivers?|delivered|powers?|powered|"
    r"brings?|brought|makes?|made|gets?|got|keeps?|kept)\s+\w+"
    r"|how\s+\w+\s+(?:uses?|used|builds?|built|ships?|shipped|scales?|scaled|"
    r"automates?|improves?|cuts?|raises?|delivers?|keeps?)"
    r"|\b\d+%\s+(?:faster|less|more|reduction|improvement|increase)\b"
    r"|\bin\s+\d+\s+(?:days?|hours?|weeks?|minutes?)\b"
    r"|customer|client|enterprise\s+story|success\s+story"
    # 产品推广句式：「把 X 带给更多人」「X 现在可用」之外的运营公告
    r"|bringing\s+\w+\s+to\s+(?:more|new|everyone|all)\b"
    r"|\bnow\s+available\s+(?:to|for|in)\b"
    r"|\broll(?:s|ed|ing)?\s+out\s+(?:to|for)\b"
    r"|\bexpanding\s+(?:access|availability)\b"
    r")",
    re.I,
)

# 研究成果展示：模型「展示了某种能力」，是研究不是发布。
# 例：「GPT-6 models demonstrate intrinsic protein-design capabilities」
CAPABILITY_DEMO_RE = re.compile(
    r"\b(demonstrat\w+|showcas\w+|exhibit\w+|reveals?\s+(?:that|how)|"
    r"capabilit\w+|breakthrough|advanc\w+\s+in|state\s+of\s+the\s+art|"
    r"achiev\w+|outperform\w+|surpass\w+|protein|weather|materials?|"
    r"drug\s+candidat\w*|protein[-\s]design)\b",
    re.I,
)

# 产品集成公告：把模型塞进已有产品，不是模型发布。
# 例：「Google Search gets a major upgrade with Gemini 4 Hydrogen」
PRODUCT_INTEGRATION_RE = re.compile(
    r"\b("
    r"\w+\s+gets?\s+(?:a\s+)?(?:major\s+|big\s+|new\s+)?(?:upgrade|boost|update|"
    r"improvement|enhancement|power[-\s]?up)"
    r"|now\s+in\s+\w+\s+(?:search|app|product|platform)"
    r"|\b(?:search|assistant|app|platform|product|service|suite)\s+"
    r"(?:gets?|adds?|gains?|integrates?|now\s+uses?)\b"
    r"|\bbringing\s+\w+\s+to\s+\w+\s+(?:search|assistant|app|users|customers)\b"
    r"|\bintegrat\w+\s+\w+\s+into\b"
    r"|\bavailable\s+(?:in|inside|within)\s+\w+\s+(?:app|search|product|platform)\b"
    r")",
    re.I,
)

# 网页抓取带进来的导航栏 / 页脚垃圾
NAV_JUNK_RE = re.compile(
    r"\(opens?\s+in\s+a\s+new\s+window\)|^try\s+\w+$|^models?$|^products?$|"
    r"^pricing$|^research$|^company$|^blog$|^news$|^api$|^docs?$|"
    r"^sign\s+(?:in|up)$|^log\s*in$|^contact$|^about$|^careers$|^home$",
    re.I,
)


# 定价 / API 变更信号
API_RE = re.compile(
    r"\b(pricing|price[ds]?|cost[s]?\s+(?:less|more)|cheaper|discount|"
    r"rate\s+limit\w*|quota|billing|free\s+tier|context\s+cach\w*|"
    r"prompt\s+cach\w*|caching|API\s+(?:launch\w*|update\w*|change\w*)|"
    r"deprecat\w*|sunset\w*|endpoint|SDK|function\s+calling|"
    r"tool\s+use|structured\s+output\w*|batch\s+API|"
    r"定价|降价|价格|限流|配额|缓存|接口|弃用)\b",
    re.I,
)

# 研究 / 论文信号
RESEARCH_RE = re.compile(
    r"\b(paper|arxiv|preprint|dataset|benchmark\w*|evaluat\w*|"
    r"red[-\s]team\w*|alignment|safety\s+(?:report|evaluation)|"
    r"research|stud(?:y|ies)|findings|lattice|theorem|proof|"
    r"论文|数据集|评测|榜单|安全评估|研究)\b",
    re.I,
)

# 已知「非模型」公司：这些源本身发的是库/工具版本
TOOL_COMPANIES = {
    "hugging face (transformers)",
    "ollama",
    "vllm",
    "llama.cpp",
}

# 明确不是模型发布的标题模式（即使含模型名）
NON_MODEL_TITLE_RE = re.compile(
    r"\b(how\s+to|guide|tutorial|best\s+practices|getting\s+started|"
    r"cookbook|workshop|webinar|meetup|conference|keynote|"
    r"a\s+step\s+toward|our\s+first\s+phase|an\s+update\s+on)\b",
    re.I,
)


# ---------------------------------------------------------------- 工具函数

def load_releases():
    if not RELEASES_PATH.exists():
        print(f"找不到 {RELEASES_PATH}", file=sys.stderr)
        sys.exit(1)
    with RELEASES_PATH.open("r", encoding="utf-8") as fh:
        data = json.load(fh)
    if not isinstance(data, list):
        print(f"{RELEASES_PATH.name} 格式异常：顶层应为列表", file=sys.stderr)
        sys.exit(1)
    return data


def save_releases(data):
    """原子写回，避免中途退出留下半截 JSON。"""
    tmp = RELEASES_PATH.with_suffix(RELEASES_PATH.suffix + ".tmp")
    with tmp.open("w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
    os.replace(tmp, RELEASES_PATH)


def now_iso():
    return datetime.now().astimezone().isoformat(timespec="seconds")


# ---------------------------------------------------------------- 分类核心

def classify(record):
    """对单条记录分类。

    返回 dict：
        category    分类结果
        confidence  0.0-1.0
        reasons     list[str]，人类可读的判断依据
        signals     dict，各项规则命中情况（便于调试和统计）
    """
    title = (record.get("title") or "").strip()
    summary = (record.get("summary") or "").strip()
    company = (record.get("company") or "").strip()
    text = f"{title} {summary}"
    title_lower = title.lower()
    company_lower = company.lower()

    reasons = []
    signals = {}

    # ---- 收集信号
    model_in_title = MODEL_NAME_RE.search(title)
    model_in_text = model_in_title or MODEL_NAME_RE.search(summary)
    signals["model_in_title"] = bool(model_in_title)
    signals["model_in_text"] = bool(model_in_text)

    has_release_verb = bool(RELEASE_VERB_RE.search(title))
    signals["release_verb"] = has_release_verb

    has_weak_verb = bool(WEAK_VERB_RE.search(title))
    signals["weak_verb"] = has_weak_verb

    version_only = bool(VERSION_ONLY_RE.match(title))
    version_prefix = VERSION_PREFIX_RE.match(title)
    signals["version_only"] = version_only
    signals["version_prefix"] = bool(version_prefix)

    has_news = bool(NEWS_RE.search(text))
    has_api = bool(API_RE.search(text))
    has_research = bool(RESEARCH_RE.search(text))
    signals["news"] = has_news
    signals["api"] = has_api
    signals["research"] = has_research

    non_model_title = bool(NON_MODEL_TITLE_RE.search(title))
    signals["non_model_title"] = non_model_title

    is_tool_company = company_lower in TOOL_COMPANIES
    signals["tool_company"] = is_tool_company

    is_customer_story = bool(CUSTOMER_STORY_RE.search(title))
    signals["customer_story"] = is_customer_story

    is_capability_demo = bool(CAPABILITY_DEMO_RE.search(title))
    signals["capability_demo"] = is_capability_demo

    is_nav_junk = bool(NAV_JUNK_RE.search(title)) or len(title) < 8
    signals["nav_junk"] = is_nav_junk

    is_product_integration = bool(PRODUCT_INTEGRATION_RE.search(title))
    signals["product_integration"] = is_product_integration

    # ---- 决策树（顺序即优先级）

    # 0. 网页抓取带进来的导航栏垃圾 -> 直接丢弃
    if is_nav_junk:
        reasons.append(f"标题「{title}」是网页导航/页脚元素，非内容条目")
        return _result(CAT_NEWS, 0.97, reasons, signals)

    # 0.3 产品集成：把模型塞进已有产品（Search/ChatGPT/助手），不是模型发布
    if is_product_integration:
        reasons.append("标题是产品集成公告（模型进入已有产品），不是模型发布")
        return _result(CAT_NEWS, 0.85, reasons, signals)

    # 0.5 客户案例：即使标题含模型名也不是发布（最高优先级的排除项）
    if is_customer_story:
        reasons.append("标题是客户案例句式（某公司用模型做成了什么），不是模型发布")
        return _result(CAT_NEWS, 0.88, reasons, signals)

    # 0.8 研究成果展示：模型「展示了某能力」，属研究而非发布
    if is_capability_demo and not has_release_verb:
        reasons.append("标题描述模型能力展示/研究成果，非发布公告")
        return _result(CAT_RESEARCH, 0.82, reasons, signals)

    # 1. 纯版本号且来自工具公司 -> 库/客户端发版，不是模型
    if version_only and is_tool_company:
        reasons.append(f"标题是纯版本号（{title}），且 {company} 是库/工具源，不是模型发布")
        return _result(CAT_TOOL, 0.95, reasons, signals)

    # 2. 纯版本号但公司不是工具公司 -> 大概率是产品版本，仍需确认
    if version_only:
        reasons.append(f"标题是纯版本号（{title}），未见模型名")
        return _result(CAT_TOOL, 0.55, reasons, signals)

    # 3. 版本号前缀 + 后面带模型名 -> 库更新里提到新模型，值得留意但非一手发布
    if version_prefix and is_tool_company:
        rest = version_prefix.group(1)
        if MODEL_NAME_RE.search(rest):
            reasons.append(
                f"库版本更新中提到模型「{MODEL_NAME_RE.search(rest).group(0)}」，"
                "属间接信息，非厂商一手发布"
            )
            return _result(CAT_TOOL, 0.60, reasons, signals)
        reasons.append(f"库版本更新（{title}），未提及模型名")
        return _result(CAT_TOOL, 0.90, reasons, signals)

    # 4. 标题含模型名 + 发布动词 -> 模型发布（最强信号）
    if model_in_title and has_release_verb:
        name = model_in_title.group(0)
        conf = 0.92
        if has_news:
            conf -= 0.15
            reasons.append("同时命中公司新闻信号，置信度下调")
        if non_model_title:
            conf -= 0.20
            reasons.append("标题含指南/教程类措辞，置信度下调")
        reasons.insert(0, f"标题含模型名「{name}」+ 发布动词")
        return _result(CAT_MODEL, conf, reasons, signals)

    # 4.5 标题含模型名 + 弱动词（update/expand/improve）
    #     这类词在合作公告里也常见，所以只在没有新闻信号时才当作发布
    if model_in_title and has_weak_verb and not has_news:
        name = model_in_title.group(0)
        reasons.append(f"标题含模型名「{name}」+ 更新类动词，且无公司新闻信号")
        return _result(CAT_MODEL, 0.78, reasons, signals)

    # 5. 标题以模型名开头（博客标题惯例，如 "Qwen3-Coder: Agentic Coding..."）
    #    即便没有 introducing 这类动词，标题本身就是在宣告这个模型
    if model_in_title and title_lower.startswith(model_in_title.group(0).lower()):
        name = model_in_title.group(0)
        conf = 0.82
        if has_news:
            conf -= 0.15
            reasons.append("同时命中公司新闻信号，置信度下调")
        if non_model_title:
            conf -= 0.25
            reasons.append("标题含指南/教程类措辞，置信度下调")
        reasons.insert(0, f"标题以模型名「{name}」开头，符合发布公告惯例")
        return _result(CAT_MODEL, conf, reasons, signals)

    # 5.5 标题几乎只有模型名（"Kimi K3.1 Pro"、"MiniMax M3.1 Flash NEW"）
    #     这类标题没有动词，但它本身就是一个发布公告 —— 模型目录页最常见的写法
    if model_in_title:
        name = model_in_title.group(0)
        # 去掉模型名和少量修饰词后，剩余文本是否很短
        residue = MODEL_NAME_RE.sub("", title)
        residue = re.sub(
            r"\b(new|now|available|release[ds]?|launch\w*|is|here|the|a|an|"
            r"model|models|preview|beta|rc|version|update[ds]?|升级|发布|全新)\b",
            "",
            residue,
            flags=re.I,
        )
        residue = re.sub(r"[\s:：\-–—!！.。,，()（）]+", "", residue)
        if len(residue) <= 12 and not has_news:
            reasons.append(
                f"标题几乎只由模型名「{name}」构成，符合模型目录式发布公告"
            )
            return _result(CAT_MODEL, 0.80, reasons, signals)

    # 6. 标题含模型名但无发布动词、也不在开头 -> 可能是评测、介绍、回顾
    if model_in_title:
        name = model_in_title.group(0)
        if has_news and not has_release_verb:
            reasons.append(f"标题含模型名「{name}」，但整体是公司新闻语境")
            return _result(CAT_NEWS, 0.72, reasons, signals)
        if has_research:
            reasons.append(f"标题含模型名「{name}」，但属研究/评测内容")
            return _result(CAT_RESEARCH, 0.70, reasons, signals)
        if has_api:
            reasons.append(f"标题含模型名「{name}」，但主体是 API/定价变更")
            return _result(CAT_API, 0.68, reasons, signals)
        reasons.append(f"标题含模型名「{name}」，但无明确发布动词，需人工确认")
        return _result(CAT_MODEL, 0.55, reasons, signals)

    # 5.5 摘要明确声明「由模型 X 驱动」
    #     这是最可靠的间接信号：厂商发布 API/产品时会在摘要里点名新模型。
    #     例：「Gemini Decisions API, powered by our state-of-the-art model Gemini Decision」
    #     —— 标题是 API 名，模型名在摘要里，靠 MODEL_NAME_RE 抓不到（无版本号）。
    #     措辞足够特定（powered by / built on / trained on + model），误判风险低。
    powered = POWERED_BY_RE.search(text)
    if powered:
        name = clean_model_name(powered.group("name"))
        reasons.append(f"摘要明确声明由模型「{name}」驱动，属于该模型的发布公告")
        return _result(CAT_MODEL, 0.80, reasons, signals)

    # 6. 摘要里出现模型名（标题没有）
    #    标题无模型名时，摘要提及模型不足以判定发布 —— 合作公告、综述文章都会提到模型名
    if model_in_text:
        name = MODEL_NAME_RE.search(text).group(0)
        if has_news:
            reasons.append(f"摘要提及模型「{name}」，但标题是公司新闻语境")
            return _result(CAT_NEWS, 0.85, reasons, signals)
        if has_api:
            reasons.append(f"摘要提及模型「{name}」，主体是 API/定价变更")
            return _result(CAT_API, 0.72, reasons, signals)
        if has_research:
            reasons.append(f"摘要提及模型「{name}」，属研究/评测内容")
            return _result(CAT_RESEARCH, 0.70, reasons, signals)
        reasons.append(f"仅摘要提及模型「{name}」，标题无模型名，需人工确认")
        return _result(CAT_MODEL, 0.45, reasons, signals)

    # 7. 完全无模型名 —— 按其他信号归类
    if has_api and not has_news:
        reasons.append("无模型名，命中定价/API 变更信号")
        return _result(CAT_API, 0.80, reasons, signals)

    if has_research and not has_news:
        reasons.append("无模型名，命中研究/论文/评测信号")
        return _result(CAT_RESEARCH, 0.78, reasons, signals)

    if has_news:
        reasons.append("无模型名，命中公司新闻信号（合作/政策/客户案例）")
        return _result(CAT_NEWS, 0.85, reasons, signals)

    # 8. 什么都没有 —— 拿不准，交给人
    reasons.append("未命中任何模型名或分类信号，无法判断")
    return _result(CAT_NEWS, 0.30, reasons, signals)


def _result(category, confidence, reasons, signals):
    return {
        "category": category,
        "confidence": round(max(0.0, min(1.0, confidence)), 2),
        "reasons": reasons,
        "signals": signals,
    }


def decide(result):
    """置信度 -> 状态。返回 (status, 是否自动落定)。"""
    if result["confidence"] < CONFIDENCE_AUTO:
        return STATUS_PENDING, False
    if result["category"] in PRIMARY_CATEGORIES or result["category"] in SECONDARY_CATEGORIES:
        return STATUS_APPROVED, True
    return STATUS_REJECTED, True


# ---------------------------------------------------------------- 主流程

def process(data, dry_run=False, limit=None, verbose=True, force=False):
    """
    分类并落定状态。

    force=False（默认）：只处理 status = pending 的记录。
    force=True（--force-reclassify）：重跑**全部**记录的分类 —— 规则改过了、
    想让历史数据按新规则重新判一遍时用。人工判定过的不动：本地审核页写入的
    manual 字段代表「人已经拍过板」，agent 不该覆盖它。
    """
    if force:
        pending = [r for r in data if not r.get("manual")]
        skipped_manual = len(data) - len(pending)
    else:
        pending = [r for r in data if r.get("status") == STATUS_PENDING]
        skipped_manual = 0

    if limit:
        pending = pending[:limit]

    if not pending:
        if verbose:
            print(
                "没有可重跑分类的记录。"
                if force
                else "没有待审核的记录（status = pending）。"
            )
        return {
            "approved": 0,
            "rejected": 0,
            "kept": 0,
            "by_category": {},
            "skipped_manual": skipped_manual,
        }

    stats = {
        "approved": 0,
        "rejected": 0,
        "kept": 0,
        "by_category": {},
        "skipped_manual": skipped_manual,
    }
    stamp = now_iso()

    for record in pending:
        result = classify(record)
        status, auto = decide(result)
        category = result["category"]
        stats["by_category"][category] = stats["by_category"].get(category, 0) + 1

        if status == STATUS_APPROVED:
            stats["approved"] += 1
        elif status == STATUS_REJECTED:
            stats["rejected"] += 1
        else:
            stats["kept"] += 1

        if verbose:
            mark = {"approved": "✓", "rejected": "✗", "pending": "?"}[status]
            auto_tag = "" if auto else "  [待人工]"
            print(
                f"{mark} {record.get('company', '?'):22} "
                f"{result['confidence']:.2f} {category:14} "
                f"{(record.get('title') or '')[:52]}{auto_tag}"
            )
            for reason in result["reasons"]:
                print(f"      · {reason}")

        if not dry_run:
            record["status"] = status
            record["category"] = category
            record["agent"] = {
                "category": category,
                "confidence": result["confidence"],
                "reasons": result["reasons"],
                "auto": auto,
                "decided_at": stamp,
                "rule_version": 1,
            }

    if not dry_run:
        save_releases(data)

    return stats


def explain(data, needle):
    """解释某条记录为什么被判成这样。needle 匹配 url 或标题片段。"""
    hits = [
        r
        for r in data
        if needle.lower() in (r.get("url") or "").lower()
        or needle.lower() in (r.get("title") or "").lower()
    ]
    if not hits:
        print(f"没有匹配「{needle}」的记录。")
        return

    for record in hits:
        result = classify(record)
        status, auto = decide(result)
        print()
        print("=" * 68)
        print(f"公司：{record.get('company')}")
        print(f"标题：{record.get('title')}")
        print(f"链接：{record.get('url')}")
        print(f"当前状态：{record.get('status')}  已存分类：{record.get('category')}")
        print("-" * 68)
        print(f"agent 判断：{result['category']}  置信度 {result['confidence']:.2f}")
        print(f"将处置为：{status}{'' if auto else '（置信度不足，保持 pending 等人工）'}")
        print("依据：")
        for reason in result["reasons"]:
            print(f"  · {reason}")
        print("信号：")
        for key, value in sorted(result["signals"].items()):
            print(f"  {key:18} {value}")


def main():
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, ValueError):
            pass

    parser = argparse.ArgumentParser(description="model-tracker 无人值守审核 agent")
    parser.add_argument("--dry-run", action="store_true", help="只打印判断，不写文件")
    parser.add_argument("--limit", type=int, help="最多处理多少条 pending")
    parser.add_argument("--explain", metavar="KEYWORD", help="解释某条记录的判断依据")
    parser.add_argument("--quiet", action="store_true", help="只输出汇总")
    parser.add_argument(
        "--force-reclassify",
        action="store_true",
        help="重跑全部记录的分类（不只是 pending）；人工判定过的记录会跳过",
    )
    args = parser.parse_args()

    data = load_releases()

    if args.explain:
        explain(data, args.explain)
        return 0

    stats = process(
        data,
        dry_run=args.dry_run,
        limit=args.limit,
        verbose=not args.quiet,
        force=args.force_reclassify,
    )

    print()
    print("─── 本次 agent 汇总 ─────────────────────────────")
    print(f"approved : {stats['approved']}")
    print(f"rejected : {stats['rejected']}")
    print(f"待人工   : {stats['kept']}")
    if stats.get("skipped_manual"):
        print(f"跳过人工 : {stats['skipped_manual']}（已有人工判定，不覆盖）")
    if stats["by_category"]:
        print("分类分布 :")
        for cat, count in sorted(stats["by_category"].items(), key=lambda kv: -kv[1]):
            print(f"  {cat:16} {count}")
    if args.dry_run:
        print("\n（dry-run，未写入 releases.json）")
    else:
        print(f"\n已写入 {RELEASES_PATH}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
