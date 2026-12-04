# model-tracker

追踪 AI 公司新模型发布。**无人值守设计** —— 抓取、分类、发布全链路自动跑，人只在例外时介入。

## 它解决什么问题

AI 公司的发布信息散落在各家博客、RSS、文档站里。想回答「最近有哪些新模型」需要逐个网站翻，而且只看标题根本判断不了「是不是真的发了新模型」——OpenAI 的 news RSS 里 2026 年 11 月有 15 条，**没有一条是模型发布**。

model-tracker 做三件事：

1. **抓** —— 定时抓取 20+ 个官方源，产出候选发布记录
2. **判** —— `agent.py` 用规则层分类并按置信度分流，替代人工逐条按 y/n
3. **展** —— 结构化模型目录，开放给人和 AI 读取

> **当前对外只展示第 3 件事里的模型目录（OpenRouter API）。**
> 博客 / RSS 抓取的发布事件数据质量还在验证，页面上不露出，只在本地审核页可见
> （见下文「站点展示范围」）。抓取与分类脚本照旧在跑，数据照旧写进 `data/releases.json`。


## 架构

```
                    ┌─── GitHub Actions（每 4 小时）───┐
                    │                                  │
  官方博客/RSS ────▶│ monitor.py  → releases.json     │──▶ git commit
  OpenRouter API ──▶│ catalog.py  → models.json       │      │
                    │ agent.py    → 分类 + 分流        │      │
                    │ taxonomy.py → 模型类型标注        │      │
                    └──────────────────────────────────┘      │
                                                              ▼
                                              Vercel 读仓库 JSON 渲染站点
```

| 文件             | 职责                                                               |
| -------------- | ---------------------------------------------------------------- |
| `monitor.py`   | 抓官方博客 / RSS，去重，写 `pending` 候选；给缺日期的记录补日期                         |
| `catalog.py`   | 抓 OpenRouter API，产出结构化 `models.json`（上下文 / 定价 / 开源 / 模态）         |
| `agent.py`     | **核心决策点**：读 `pending`，分类并按置信度决定 approved / rejected / 保持 pending |
| `taxonomy.py`  | 给模型和发布事件打**类型**标签（LLM / 多模态 / 图像 / 视频 / 语音 / 世界模型 / 机器人 / 向量） |
| `review.py`    | 人工复核低置信度条目（命令行版；也可以用本地审核页 `/local-review`）             |
| `sources.yaml` | 数据源配置                                                            |
| `web/`         | Next.js 站点                                                       |

## 站点展示范围

| 内容                        | 线上                         | 本地 dev                |
| ------------------------- | -------------------------- | ---------------------- |
| 模型目录（OpenRouter）           | ✅ 首页就是                     | ✅                      |
| 发布事件（博客 / RSS 抓取）        | ❌ 页面、API、RSS 全部下线          | ✅ `/local-review` 审核页  |
| `/api/local-review`（改状态）  | ❌ 404                      | ✅ 直接写 `data/releases.json` |

- 打开网站直接是**模型目录**（`/`）；旧的 `/models` 链接会带着参数跳回首页。
- 发布事件页、厂商页、待审页、`/api/releases`、`/feed.xml` 已删除。
- 本地审核页只在 `npm run dev` 下存在：生产构建里页面和接口都返回 404，导航也不显示入口。
- 权重状态只有两种：**开源** / **未开源**。OpenRouter 只给布尔值 `is_open_weight`，
  `false` 只能说明「权重目前不可下载」，不等于厂商承诺闭源（MiniMax M4 就是还没开源）。


## agent 怎么判断

不做二元丢弃，而是**分类** —— 四类全收，只是进不同视图：

| 分类              | 含义                             | 处置             |
| --------------- | ------------------------------ | -------------- |
| `model_release` | 全新模型 / 新系列 / 变体 / 尺寸 / 升级版     | approved（首页）   |
| `api_change`    | 定价 / API / 限流 / 缓存变更           | approved（次级视图） |
| `research`      | 论文 / 数据集 / 评测 / 安全评估           | approved（次级视图） |
| `company_news`  | 公司合作 / 政策 / 客户案例 / 融资          | rejected       |
| `tool_release`  | 库或客户端版本号（transformers v5.23.0） | rejected       |

**置信度分流是无人值守的安全阀**：

- 置信度 ≥ 0.70 → 自动落定
- 置信度 < 0.70 → 保持 `pending`，附判断依据，等人工复核

每条决策都写 `reasons` 字段。规则层完全可解释，出错时能立刻定位是哪条规则。

## 模型类型（taxonomy.py）

`agent.py` 判断「是不是模型发布」，`taxonomy.py` 判断「是什么类型的模型」。
两套数据都打类型标签，因为覆盖范围不同。

**类型可叠加 + 多模态是能力标记。** 早期版本把 type 设成互斥单值，踩了三个坑：

1. **多输出模态的模型无法归类。** 16 个模型同时输出多种模态 —— GPT-5-image
   输出 text+image、Gemini Omni 输出 text+video、Lyria 输出 text+audio。
   改为数组后这类模型在每个相关分类下都出现（**两边都显示**）。
2. **llm 与 multimodal 是假对立。** 「能不能看图」是能力维度，不是品类维度 ——
   一个模型看了图它还是语言模型。合并为 `llm`，多模态降为布尔标记 `multimodal`。
3. **「输出 text 就归 llm」太宽。** 那会让 336/337 个模型都成 LLM，分类失去
   筛选意义。Lyria（音乐）、Voxtral（语音识别）也输出 text，但它们不是语言模型。
   规则改为：**有明确专用品类就不加 llm**。

| 类型            | 含义                  | 判定依据                       |
| ------------- | ------------------- | -------------------------- |
| `llm`         | 大语言模型               | 输出 text 且无专用品类标识          |
| `image_gen`   | 图像生成与编辑             | 输出含 image                  |
| `video_gen`   | 视频生成                | 输出含 video                  |
| `speech`      | 语音与音频（TTS/ASR/音乐）   | 输出含 audio，或名称含 TTS/ASR      |
| `world_model` | 世界模型（环境与物理仿真）       | 关键词 Genie / world simulation |
| `robotics`    | 机器人模型（具身智能）         | 关键词 Robotics / embodied    |
| `embedding`   | 向量与检索               | 名称含 embed / rerank          |
| `other`       | 其他专用（定理证明、路由器）      | 无法归类                       |

`multimodal` 独立判定：输入模态含 image / audio / video 即为 true（221 / 337）。

标签：`code` `reasoning` `translate` `safety` `long_context` `agentic` `open_weight` `realtime`

**判定顺序**：专用品类（关键词）→ 生成能力（输出模态，可叠加）→ 语言能力 → 兜底 other。
专用品类必须排前面：Genie 4、Gemini Robotics 的输出模态都是纯文本，
只看 modality 会全判成 llm。

**博客条目优先借用目录的权威分类。** 博客摘要往往只有一句话
（「Gemini Omni 1.2 Flash: longer clips」），判不准；目录里有 OpenRouter 的
modality 字段。`taxonomy.py` 会从标题提取模型名去目录里反查，匹配上就直接用目录分类。

> 这里踩过三个坑，都记在代码注释里：正则 `[\w.\-]+` 吃不到多词模型名的空格
> （20 条只匹配 1 条）；截断标点类里放了 `.` 会把 `Claude Haiku 5.5` 切成 `5`
> 匹配到旧版本；`physical world` 这类修辞不能当世界模型（Glimpse 其实是多模态）。

**两类数据的覆盖差异是设计前提**：OpenRouter 只收对话端点的模型。实测 2026-10 之后
的 20 条发布事件里 13 条能在目录匹配到，剩下 7 条（Genie 4、AlphaProof Code、
Gemini Robotics 2.5、EmbeddingGemma 2、MiniMax H3 Image）**只在发布事件侧存在**。
所以世界模型、机器人这两类在站点上是「发布事件」的形式，而非结构化条目。

用现有 78 条人工标注数据验证：自动落定 51 条与人工一致，14 条分歧**逐条核查后均为 agent 判断更合理**（人工曾把 transformers 库版本号误批为模型发布），13 条保守留人工。

## 快速开始

```bash
pip install -r requirements.txt

python monitor.py    # 抓发布事件
python catalog.py    # 抓结构化模型目录
python agent.py      # 分类分流（是不是模型发布）
python taxonomy.py   # 打模型类型标签（是什么类型的模型）
python agent.py --dry-run           # 只看判断不写文件
python agent.py --explain "Gemini 4 Neon"   # 解释某条为什么这么判
python taxonomy.py --dry-run        # 只看类型分布不写文件

python review.py    # 人工复核 pending（命令行）

cd web && npm install && npm run dev   # http://localhost:3000
# 本地审核页：http://localhost:3000/local-review
```

## 开放数据

全部接口支持 CORS、无需鉴权。

| 端点              | 说明                                                                                |
| --------------- | --------------------------------------------------------------------------------- |
| `/models.json`  | 全量结构化模型目录（flat 文件）                                                                |
| `/llms.txt`     | AI 入口说明（遵循 llmstxt.org 约定）                                                        |
| `/api/models`   | 支持 `since` / `type` / `tag` / `vendor` / `open` / `modality` / `multimodal` / `q` / `limit` / `offset` / `format` |

```bash
# 增量拉取：只要 11 月之后的新模型
curl 'https://your-site/api/models?since=2026-11-01'

# 只要开源且支持视频输入的
curl 'https://your-site/api/models?open=true&modality=video'

# 多家厂商（逗号分隔，命中任一即返回）
curl 'https://your-site/api/models?vendor=openai,anthropic'

# 按类型：最近有哪些新的视频生成模型
curl 'https://your-site/api/models?type=video_gen&since=2026-11-01'

# 按标签：带工具调用能力的开源模型
curl 'https://your-site/api/models?tag=agentic&open=true'

# 按能力：只看支持多模态输入（图 / 音 / 视频）的
curl 'https://your-site/api/models?multimodal=true'
```

响应 `meta` 里带 `available_types` 和 `available_tags`，AI 能自己发现可以怎么筛。
一个模型可以有多个类型，筛选按包含关系匹配 —— `type=image_gen` 会返回
GPT-5-image（它同时是图像生成和语言模型）。

## 部署

1. 推到 GitHub（public，利于 AI 引用与 Vercel 免费版）
2. Vercel 导入仓库，**Root Directory 设为 `web`**
3. Actions 自动启用，cron 每 4 小时跑一次并提交数据回仓库

Vercel 读的是仓库里的 `data/*.json`，所以 Actions 提交成功即上线。

## 数据来源

- 模型目录：[OpenRouter API](https://openrouter.ai/api/v1/models)
- 发布事件：OpenAI / Anthropic / Google DeepMind / Google AI / Alibaba Qwen / DeepSeek / Meta / Mistral / xAI / 智谱 / 月之暗面 / MiniMax / 百度 / 腾讯 等官方博客与 RSS

## 待办

- [ ] LLM 判断层（可插拔，规则层先跑，统计准确率后再接入）
- [ ] 邮箱 magic link 登录 + opt-in 新模型邮件通知
- [ ] 模型能力对比视图
