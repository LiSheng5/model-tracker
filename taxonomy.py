#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""model-tracker: 模型分类体系（taxonomy）。

为什么需要
----------
releases.json / models.json 原本只区分「是不是模型发布」，不区分「什么类型的模型」。
但用户想查的往往是「最近有什么新的视频生成模型」「机器人的进展如何」——
按类型筛是这类站点的核心用法，比按厂商筛更贴近真实意图。

设计：类型可叠加 + 多模态是能力标记
------------------------------------
早期版本把 type 设成互斥单值，结果遇到三类问题：

1. **多输出模态的模型无法归类。** 16 / 337 个模型同时输出多种模态 ——
   GPT-5-image 输出 text+image、Gemini Omni 输出 text+video、Lyria 输出
   text+audio。硬选一个会丢信息，所以改为**数组**：这类模型在每个
   相关分类下都出现。

2. **llm 与 multimodal 是假对立。** 「能不能看图」是能力维度，不是品类维度 ——
   一个模型看了图它还是语言模型。分成两类导致 203 vs 115 的虚假对比。
   合并为 llm，多模态降为布尔标记 `multimodal`。

3. **专用品类与生成能力正交。** Genie 4、Gemini Robotics 的输出模态都是
   纯文本，但它们是世界模型 / 机器人模型 —— 所以专用品类靠关键词独立判定，
   不和输出模态二选一。

判定顺序
--------
    1. 专用品类（关键词）：world_model / robotics / embedding
    2. 生成能力（输出模态，可叠加）：image_gen / video_gen / speech
    3. 语言能力：输出 text → llm
    4. 兜底：other

`multimodal` 独立判定：输入模态含 image / audio / video 即为 true。

分类来源
--------
    models.json   有 OpenRouter 的 modality 字段 -> 模态判定可靠
    releases.json 只有标题+摘要 -> 只能靠关键词，覆盖率低但能抓到
                  OpenRouter 完全没有的品类（世界模型、机器人）

用法
----
    python taxonomy.py            # 对现有数据重跑分类并写回
    python taxonomy.py --dry-run  # 只看分布不写文件
"""

import argparse
import json
import re
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DATA_DIR = ROOT / "data"
MODELS_PATH = DATA_DIR / "models.json"
RELEASES_PATH = DATA_DIR / "releases.json"


# --------------------------------------------------------------------------
# 主类定义（顺序即展示顺序）
# --------------------------------------------------------------------------

TYPES = [
    ("llm", "大语言模型", "输出文本。含代码、推理、翻译等专用变体。"),
    ("image_gen", "图像生成", "输出图像。含图像编辑。"),
    ("video_gen", "视频生成", "输出视频。"),
    ("speech", "语音与音频", "TTS、ASR、音频对话、音乐生成。"),
    ("world_model", "世界模型", "模拟环境与物理规律，用于生成式交互与仿真。"),
    ("robotics", "机器人模型", "具身智能、机械臂控制、灵巧操作。"),
    ("embedding", "向量与检索", "Embedding、rerank、检索专用。"),
    ("other", "其他专用", "定理证明、蛋白质设计、科学计算等无法归入上述品类。"),
]

TYPE_KEYS = [k for k, _, _ in TYPES]
TYPE_LABEL = {k: label for k, label, _ in TYPES}
TYPE_DESC = {k: desc for k, _, desc in TYPES}


# --------------------------------------------------------------------------
# 标签定义（多选）
# --------------------------------------------------------------------------

TAGS = {
    "code": "代码",
    "reasoning": "推理",
    "math": "数学",
    "translate": "翻译",
    "safety": "安全护栏",
    "long_context": "超长上下文",
    "agentic": "Agent 工具调用",
    "open_weight": "开源权重",
    "realtime": "实时交互",
}


# --------------------------------------------------------------------------
# 关键词规则
# --------------------------------------------------------------------------

# 世界模型：Genie 是 Google 的世界模型系列名；world simulation 是官方表述。
# 注意不能匹配「in the physical world」这类修辞 —— Glimpse 的描述里就有，
# 但它是多模态视觉推理，不是世界模型。所以 physical world 必须是主语位置。
WORLD_RE = re.compile(
    r"\b(genie\s*\d*|world\s+model\w*|world\s+simulat\w+|world\s+generator|"
    r"environment\s+simulat\w+|world\s+action\s+model|世界模型)\b",
    re.I,
)

# 机器人/具身。embodied reasoning / physical agent 是 Perceptron 这类厂商的表述。
ROBOTICS_RE = re.compile(
    r"\b(robot\w*|embodied|dexterity|dexterous|manipulat\w+|"
    r"physical\s+agent\w*|humanoid|locomotion|机械臂|具身)\b",
    re.I,
)

# 非模型的路由条目：OpenRouter 的 Auto Router / Auto Code
ROUTER_RE = re.compile(r"^(openrouter/)?auto[-\s]?(router|code|beta)\b", re.I)

# 向量/检索
EMBED_RE = re.compile(
    r"\b(embed\w*|rerank\w*|retriev\w+|vector\s+model|bge-|e5-|gte-)\b",
    re.I,
)

# 语音/音频（名称层面，用于 OpenRouter 没标 audio 输出的情况）
SPEECH_NAME_RE = re.compile(
    r"\b(tts|text[-\s]to[-\s]speech|speech|asr|speech[-\s]to[-\s]text|"
    r"whisper|voice|vocal|audio|lyria|music|sound|sonic|voxtral|"
    r"语音|音频|音乐)\b",
    re.I,
)

# 图像生成（名称层面）
IMAGE_NAME_RE = re.compile(
    r"\b(image[-\s]gen\w*|text[-\s]to[-\s]image|imagen|flux|stable[-\s]?diffusion|"
    r"dall[-\s]?e|midjourney|nano[-\s]banana|image[-\s]edit\w*|"
    r"qwen[-\s]?image|h\d\s+image)\b",
    re.I,
)

# 视频生成（名称层面）
VIDEO_NAME_RE = re.compile(
    r"\b(video[-\s]gen\w*|text[-\s]to[-\s]video|veo|sora|kling|runway|"
    r"video[-\s]edit\w*|hailuo|vidu)\b",
    re.I,
)

# ---- 标签关键词 ----
TAG_CODE_RE = re.compile(
    r"\b(cod(er|ing|e)|codex|copilot|programming|swe[-\s]?bench|代码)\b", re.I
)
TAG_REASONING_RE = re.compile(
    r"\b(reason\w*|think\w*|qwq|chain[-\s]of[-\s]thought|o[134](?:-[\w.]+)?\b|"
    r"proof|theorem|math\w*|推理)\b",
    re.I,
)
TAG_TRANSLATE_RE = re.compile(r"\b(translat\w+|mt\b|machine[-\s]translation|翻译)\b", re.I)
TAG_SAFETY_RE = re.compile(
    r"\b(guard|safeguard|moderat\w*|safety|jailbreak|red[-\s]team\w*|护栏|安全)\b", re.I
)
TAG_AGENTIC_RE = re.compile(
    r"\b(agent\w*|tool[-\s]use|function[-\s]call\w*|computer[-\s]use|mcp)\b", re.I
)
TAG_REALTIME_RE = re.compile(r"\b(realtime|real[-\s]time|live|streaming)\b", re.I)


def _has(text, pattern):
    m = pattern.search(text or "")
    return m.group(0) if m else None


# --------------------------------------------------------------------------
# 分类核心
# --------------------------------------------------------------------------


def classify_model(model):
    """对 models.json 的一条记录分类。

    model 需含 id / name / architecture 相关字段（catalog.py 的 normalize 产出）。
    返回 {"type", "tags", "reasons"}。
    """
    name = model.get("name") or ""
    model_id = model.get("id") or ""
    desc = model.get("description") or ""
    ident = f"{model_id} {name}"
    text = f"{ident} {desc}"

    out_mods = set(model.get("output_modalities") or [])
    in_mods = set(model.get("input_modalities") or [])
    multimodal_in = bool(in_mods & {"image", "audio", "video"})

    reasons = []
    tags = []
    types = []

    # 路由器条目不是模型（OpenRouter 的 Auto Router / Auto Code）
    if ROUTER_RE.search(model_id) or ROUTER_RE.search(name):
        reasons.append("OpenRouter 路由器条目，非具体模型")
        return {"types": ["other"], "multimodal": False, "tags": [], "reasons": reasons}

    # ---- 专用品类：关键词优先（具体品类 > 宽泛模态）----
    # 这三类是「模型是干什么的」，和输出模态正交 —— Genie 4、Gemini Robotics
    # 的输出模态都是纯文本，只看 modality 会全判成 llm。

    hit = _has(text, WORLD_RE)
    if hit:
        reasons.append(f"命中世界模型关键词「{hit}」")
        types.append("world_model")

    hit = _has(text, ROBOTICS_RE)
    if hit:
        reasons.append(f"命中机器人关键词「{hit}」")
        types.append("robotics")

    hit = _has(ident, EMBED_RE)
    if hit:
        reasons.append(f"模型名含向量/检索标识「{hit}」")
        types.append("embedding")

    # ---- 生成能力：按输出模态，可叠加 ----
    # 一个模型可以同时输出 text 和 image（GPT-5-image）、text 和 video
    # （Gemini Omni）、text 和 audio（Lyria）—— 所以这里是「加」而不是「选」。
    # 16 / 337 个模型输出多种模态，它们理应出现在多个分类下。

    if "image" in out_mods:
        reasons.append("输出模态含 image")
        types.append("image_gen")
    if "video" in out_mods:
        reasons.append("输出模态含 video")
        types.append("video_gen")
    if "audio" in out_mods:
        reasons.append("输出模态含 audio")
        types.append("speech")

    # 输出只有 text 时，名称可能已表明是图像/视频/语音模型
    # （OpenRouter 没标输出模态，但模型名说得很清楚）
    if not out_mods or out_mods == {"text"}:
        hit = _has(ident, IMAGE_NAME_RE)
        if hit:
            reasons.append(f"模型名含图像生成标识「{hit}」")
            types.append("image_gen")
        hit = _has(ident, VIDEO_NAME_RE)
        if hit:
            reasons.append(f"模型名含视频生成标识「{hit}」")
            types.append("video_gen")
        hit = _has(ident, SPEECH_NAME_RE)
        if hit:
            reasons.append(f"模型名含语音/音频标识「{hit}」")
            types.append("speech")

    # ---- 语言能力 ----
    # llm 和 multimodal 合并成一类，多模态降为布尔标记：
    # 「能不能看图」是能力维度，不是品类维度 —— 一个模型看了图它还是语言模型。
    # 分成两类反而制造了假对立：203 个 multimodal 和 115 个 llm 其实是同一批东西。
    #
    # 但不能「输出 text 就归 llm」—— 那会让 336/337 个模型都成 LLM，
    # 分类失去筛选意义。Lyria（音乐生成）、Voxtral（语音识别）也输出 text，
    # 但它们不是语言模型。规则：**有明确专用品类就不加 llm**。
    # 例外是「生成 + 对话」双修的（GPT-5-image、Gemini Omni）——
    # 它们是真正的语言模型顺带能生成，名称里没有专用标识。
    if "text" in out_mods or not out_mods:
        # 专用品类：世界模型、机器人、向量 —— 这些是「模型是干什么的」，
        # 输出文本只是副产品，不该因此被算成语言模型。
        specialty_only = types and all(
            t in ("world_model", "robotics", "embedding") for t in types
        )
        named_specialty = bool(
            _has(ident, IMAGE_NAME_RE) or _has(ident, VIDEO_NAME_RE) or _has(ident, SPEECH_NAME_RE)
        )
        if not types:
            reasons.append("输出文本，无专用品类标识")
            types.append("llm")
        elif specialty_only:
            reasons.append("输出文本，但属专用模型（世界模型/向量），不归入语言模型")
        elif named_specialty:
            reasons.append("输出文本，但模型名表明是专用生成/识别模型，不归入语言模型")
        else:
            # 输出多模态且无专用名标识 -> 生成 + 对话双修
            reasons.append("输出文本，同时具备生成能力（双修模型）")
            types.append("llm")
        if multimodal_in:
            reasons.append(
                "支持多模态输入：" + "/".join(sorted(in_mods & {"image", "audio", "video"}))
            )

    # 兜底：既没输出模态也没命中关键词
    if not types:
        reasons.append("无明确类型线索")
        types.append("other")

    # 去重保序
    types = list(dict.fromkeys(types))

    # ---- 标签 ----
    hit = _has(ident, TAG_CODE_RE)
    if hit:
        tags.append("code")
        reasons.append(f"标签 code：模型名含「{hit}」")
    hit = _has(ident, TAG_REASONING_RE)
    if hit:
        tags.append("reasoning")
        reasons.append(f"标签 reasoning：模型名含「{hit}」")
    hit = _has(text, TAG_TRANSLATE_RE)
    if hit:
        tags.append("translate")
        reasons.append(f"标签 translate：命中「{hit}」")
    hit = _has(ident, TAG_SAFETY_RE)
    if hit:
        tags.append("safety")
        reasons.append(f"标签 safety：模型名含「{hit}」")
    hit = _has(text, TAG_AGENTIC_RE)
    if hit:
        tags.append("agentic")
        reasons.append(f"标签 agentic：命中「{hit}」")
    hit = _has(text, TAG_REALTIME_RE)
    if hit:
        tags.append("realtime")
        reasons.append(f"标签 realtime：命中「{hit}」")

    # 超长上下文：>= 1M tokens
    ctx = model.get("context_length")
    if isinstance(ctx, int) and ctx >= 1_000_000:
        tags.append("long_context")
        reasons.append(f"标签 long_context：上下文 {ctx:,}")

    if model.get("is_open_weight"):
        tags.append("open_weight")

    return {
        "types": types,
        "multimodal": multimodal_in,
        "tags": tags,
        "reasons": reasons,
    }


# --------------------------------------------------------------------------
# 博客条目 ↔ 模型目录 关联
# --------------------------------------------------------------------------

# 从博客标题里定位「模型名从哪里开始」，用于和 models.json 匹配。
#
# 这里只负责定位起点，具体长度由 match_catalog() 靠索引反查决定 ——
# 因为贪婪匹配会把标题后续词吃进来（"Gemini 4 Neon: Our next" -> gemini4neonournext），
# 非贪婪又切不全（"Gemini 4" 丢掉 Neon）。早期版本就栽在这里：20 条只匹配上 1 条。
_CANDIDATE_START_RE = re.compile(
    r"\b("
    r"GPT-?\d|Claude|Gemini|Gemma|Qwen|QwQ|QVQ|DeepSeek|GLM|Kimi|MiniMax|"
    r"Genie|Lyria|AlphaProof|AlphaFold|EmbeddingGemma|Llama|Mistral|Grok|"
    r"ERNIE|Perceptron|Voxtral|Solar|Step|Ling|Hunyuan|Doubao|MiMo|"
    r"Nemotron|Phi|Nova|Imagen|Veo|Sora|Flux|Whisper|Codex"
    r")",
    re.I,
)


def _slug(text):
    """归一化用于匹配：去厂商前缀、去掉非字母数字、转小写。"""
    return re.sub(r"[^a-z0-9]", "", (text or "").lower())


def build_catalog_index(models):
    """建立 模型名片段 -> 分类 的索引，供博客条目借用。

    索引键包含完整名和去掉后缀的核心名，让
    「Gemini Omni 1.2 Flash」能匹配到 models.json 里的 gemini-omni-1.2-flash。
    """
    index = {}
    for m in models:
        if not m.get("types"):
            continue
        entry = {
            "types": m["types"],
            "multimodal": m.get("multimodal", False),
            "tags": m.get("tags") or [],
            "id": m.get("id"),
            "name": m.get("name"),
        }
        keys = set()
        for raw in (m.get("name"), (m.get("id") or "").split("/")[-1]):
            s = _slug(raw)
            if len(s) >= 4:
                keys.add(s)
        for k in keys:
            # 已存在时保留更具体的分类（避免 router/other 覆盖真实分类）
            prev = index.get(k)
            if prev is None or (prev["types"] == ["other"] and entry["types"] != ["other"]):
                index[k] = entry
    return index


def match_catalog(title, index):
    """在标题里找能命中索引的模型名。命中返回 (entry, 匹配片段)，否则 (None, None)。

    做法：正则只负责定位「模型名从哪开始」，具体长度靠索引反查 ——
    从起点开始，按空格/连字符逐词扩展，取能在索引命中的最长前缀。

    为什么不直接用正则精确切出模型名：贪婪匹配会把标题后续词也吃进来
    （"Gemini 4 Neon: Our next" -> gemini4neonournext），非贪婪又切不全
    （"Gemini 4" 丢掉 Neon）。靠索引反查最稳：标题怎么写都能匹配，
    匹配不上就是真的没有。
    """
    best = None
    for start in _CANDIDATE_START_RE.finditer(title or ""):
        # 从匹配起点之后的完整标题取词，逐级缩短
        tail = (title or "")[start.start() :]
        # 冒号等标点截断 —— 模型名不会跨标点。
        # 注意：切不可把 "." 放进标点类 —— 版本号里的小数点会被当标点，
        # "Claude Haiku 5.5" 被切成 "Claude Haiku 5"，匹配到错误的旧版本。
        tail = re.split(
            r"[:;!?()\[\]\"']|\s+(?:is|are|was|were|with|for|and|to|in|on|our|the|now)\s+",
            tail,
            maxsplit=1,
        )[0]
        # 末尾的逗号/句号去掉（"MiniMax M3.1 Flash, now" 这类）
        tail = tail.rstrip(",.")
        words = [w for w in re.split(r"[\s\-]+", tail.strip()) if w]
        # 从长到短试：Gemini 4 Neon -> Gemini 4 -> Gemini
        for n in range(len(words), 0, -1):
            frag = " ".join(words[:n])
            s = _slug(frag)
            if len(s) < 4:
                continue
            entry = index.get(s)
            if entry:
                if best is None or len(s) > len(_slug(best[1])):
                    best = (entry, frag)
                break
    return best if best else (None, None)


def classify_release(release, catalog_index=None):
    """对 releases.json 的一条发布事件分类。

    只有标题和摘要，没有模态字段 —— 只能靠关键词。
    这条线的价值恰恰在于抓到 OpenRouter 完全没有的品类：
    世界模型（Genie 4）、机器人（Gemini Robotics）、定理证明（AlphaProof Code）。

    catalog_index 给定时，优先借用 models.json 的权威分类：
    博客摘要往往只有一句话（「longer clips」），判不准，
    而目录里有 OpenRouter 的 modality 字段。
    """
    title = release.get("title") or ""
    summary = release.get("summary") or ""
    text = f"{title} {summary}"

    reasons = []
    tags = []
    types = []

    # ---- 优先：目录里有对应模型就用权威分类 ----
    if catalog_index:
        entry, frag = match_catalog(title, catalog_index)
        if entry:
            reasons.append(f"标题中的「{frag}」匹配到模型目录 {entry['id']}，采用其权威分类")
            return {
                "types": list(entry["types"]),
                "multimodal": entry.get("multimodal", False),
                "tags": list(entry["tags"]),
                "reasons": reasons,
                "linked_model": entry["id"],
            }

    # ---- 专用品类（可叠加）----
    # 关键词只对标题判定更严格：摘要里出现 "world" 往往只是修辞

    hit = _has(title, WORLD_RE) or _has(summary, WORLD_RE)
    if hit:
        reasons.append(f"命中世界模型关键词「{hit}」")
        types.append("world_model")

    hit = _has(title, ROBOTICS_RE) or _has(summary, ROBOTICS_RE)
    if hit:
        reasons.append(f"命中机器人关键词「{hit}」")
        types.append("robotics")

    hit = _has(title, EMBED_RE)
    if hit:
        reasons.append(f"标题含向量/检索标识「{hit}」")
        types.append("embedding")

    # ---- 生成能力（可叠加）----
    hit = _has(title, VIDEO_NAME_RE) or _has(summary, VIDEO_NAME_RE)
    if hit:
        reasons.append(f"命中视频生成标识「{hit}」")
        types.append("video_gen")

    hit = _has(title, IMAGE_NAME_RE) or _has(summary, IMAGE_NAME_RE)
    if hit:
        reasons.append(f"命中图像生成标识「{hit}」")
        types.append("image_gen")

    hit = _has(title, SPEECH_NAME_RE)
    if hit:
        reasons.append(f"标题含语音/音频标识「{hit}」")
        types.append("speech")

    # ---- 语言能力 ----
    # 博客侧没有模态字段，无法确知输出，所以只有「明确不是语言模型」才排除。
    # 图像/视频/语音生成模型往往也能对话（GPT-5-image 输出 text+image），
    # 但摘要太短判不出来 —— 保守起见，命中生成类就不再加 llm。
    if not types:
        if re.search(
            r"\b(proof|theorem|protein|material|science|scientific|weather|"
            r"alpha\w+|fold)\b",
            title,
            re.I,
        ):
            reasons.append("标题属科学/定理证明类专用模型")
            types.append("other")
        else:
            reasons.append("无明确类型线索，按大语言模型处理")
            types.append("llm")

    # 多模态输入：博客侧只能靠标题里的视觉/多模态表述判断
    multimodal = bool(
        re.search(r"\b(vl|vision|omni|multimodal|see\s+the\s+world|visual)\b", title, re.I)
    )
    if multimodal:
        reasons.append("标题含视觉/多模态表述，标记为支持多模态输入")

    types = list(dict.fromkeys(types))

    # ---- 标签 ----
    for key, pattern in (
        ("code", TAG_CODE_RE),
        ("reasoning", TAG_REASONING_RE),
        ("translate", TAG_TRANSLATE_RE),
        ("safety", TAG_SAFETY_RE),
        ("agentic", TAG_AGENTIC_RE),
        ("realtime", TAG_REALTIME_RE),
    ):
        hit = _has(title, pattern) or _has(summary, pattern)
        if hit:
            tags.append(key)
            reasons.append(f"标签 {key}：命中「{hit}」")

    return {
        "types": types,
        "multimodal": multimodal,
        "tags": tags,
        "reasons": reasons,
    }


# --------------------------------------------------------------------------
# 批量重跑
# --------------------------------------------------------------------------


def rerun(dry_run=False):
    catalog_index = {}
    models = []

    # ---- models.json ----
    if MODELS_PATH.exists():
        data = json.load(open(MODELS_PATH, encoding="utf-8"))
        models = data.get("models", [])
        for m in models:
            res = classify_model(m)
            m["types"] = res["types"]
            m["multimodal"] = res["multimodal"]
            m["tags"] = res["tags"]
            m["type_reasons"] = res["reasons"]
            # 清理旧字段，避免两种 schema 并存
            m.pop("type", None)
        catalog_index = build_catalog_index(models)
        multi = sum(1 for m in models if len(m["types"]) > 1)
        print(f"models.json：{len(models)} 个模型已分类")
        print(f"  其中 {multi} 个属于多个类型（输出多种模态）")
        # 计数按「模型数」而非「类型数」—— 多类型模型会在每个类型下各计一次
        for k, cnt in Counter(t for m in models for t in m["types"]).most_common():
            print(f"    {TYPE_LABEL.get(k, k):10} {cnt:>4}")
        mm = sum(1 for m in models if m["multimodal"])
        print(f"  支持多模态输入：{mm} / {len(models)}")
        tagc = Counter(t for m in models for t in m["tags"])
        print("  标签：")
        for k, cnt in tagc.most_common():
            print(f"    {TAGS.get(k, k):12} {cnt:>4}")
        if not dry_run:
            json.dump(
                data, open(MODELS_PATH, "w", encoding="utf-8"), ensure_ascii=False, indent=2
            )

    # ---- releases.json ----
    # 只分类已批准的：rejected 里混着公司新闻和工具发版，
    # 给它们打模型类型没有意义，还会污染统计。
    if RELEASES_PATH.exists():
        rel = json.load(open(RELEASES_PATH, encoding="utf-8"))
        target = [
            r
            for r in rel
            if r.get("category") == "model_release" and r.get("status") == "approved"
        ]
        linked = 0
        for r in target:
            res = classify_release(r, catalog_index)
            r["model_types"] = res["types"]
            r["multimodal"] = res["multimodal"]
            r["model_tags"] = res["tags"]
            r.pop("model_type", None)
            if res.get("linked_model"):
                r["linked_model"] = res["linked_model"]
                linked += 1
            elif r.get("linked_model"):
                del r["linked_model"]
        print(f"\nreleases.json：{len(target)} 条已批准的模型发布已分类")
        print(f"  其中 {linked} 条关联到模型目录（借用权威分类）")
        for k, cnt in Counter(t for r in target for t in r["model_types"]).most_common():
            print(f"    {TYPE_LABEL.get(k, k):10} {cnt:>4}")
        if not dry_run:
            json.dump(rel, open(RELEASES_PATH, "w", encoding="utf-8"), ensure_ascii=False, indent=2)

    return 0


def main():
    ap = argparse.ArgumentParser(description="模型分类体系")
    ap.add_argument("--dry-run", action="store_true", help="只看分布不写文件")
    args = ap.parse_args()
    return rerun(dry_run=args.dry_run)


if __name__ == "__main__":
    raise SystemExit(main())
