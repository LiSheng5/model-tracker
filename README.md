# model-tracker

追踪 AI 公司新模型发布。**无人值守设计** —— 抓取、分类、发布全链路自动跑，人只在例外时介入。

**线上地址：<https://model-tracker.bli023610.workers.dev>**（Cloudflare Workers，每 4 小时自动更新并重新部署）

## 它解决什么问题

AI 公司的发布信息散落在各家博客、RSS、文档站里。想知道最近有哪些新模型需要逐个网站翻，而且只看标题根本判断不了「是不是真的发了新模型」——OpenAI 的 news RSS 里 2026 年 11 月有 15 条，**没有一条是模型发布**。

model-tracker 做三件事：

1. **抓** —— 定时抓取 18 个官方源，产出候选发布记录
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
                    │ agent.py    → 分类 + 分流        │      │ workflow_run
                    │ taxonomy.py → 模型类型标注        │      ▼
                    └──────────────────────────────────┘   ci.yml
                                                              │
                                                              ▼
                                       校验 → 构建 → 部署到 Cloudflare Workers
```

> `track.yml` 用 `GITHUB_TOKEN` 推送数据提交，而 GitHub 规定**这种推送不会触发 push 事件**，
> 所以数据更新后的重新部署必须靠 `ci.yml` 里的 `workflow_run` 监听抓取任务完成来补上。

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
- 价格口径：页面上的价格全部是 **OpenRouter API 的美元标价**（per token × 10⁶），
  不是各厂商官网价 —— 官网的人民币价、促销价、阶梯计价可能不同。
- 窄屏（≤1180px）：目录表每行变成一张卡片，9 个字段全部显示，不用横滑 ——
  手机单列，平板 / 半屏窗口两列；筛选面板在 ≤720px 默认折叠成一个按钮（有筛选条件时自动展开）。
  ≥1181px 仍是 9 列表格（表格最小宽度约 1140px）。
- 外链：每个模型给 官网 / OpenRouter / Hugging Face 三个链接。「官网」在厂商有官方定价页时
  直达定价页，方便核对官网价；映射维护在 `web/lib/vendorLinks.js`，
  没收录的社区上传者（TheDrummer、Sao10K 等）不显示官网链接。


## agent 怎么判断

不做二元丢弃，而是**分类** —— 四类全收，只是进不同视图：

| 分类              | 含义                             | 处置                     |
| --------------- | ------------------------------ | ---------------------- |
| `model_release` | 全新模型 / 新系列 / 变体 / 尺寸 / 升级版     | approved（入库，暂不对外展示） |
| `api_change`    | 定价 / API / 限流 / 缓存变更           | approved（入库，暂不对外展示） |
| `research`      | 论文 / 数据集 / 评测 / 安全评估           | approved（入库，暂不对外展示） |
| `company_news`  | 公司合作 / 政策 / 客户案例 / 融资          | rejected               |
| `tool_release`  | 库或客户端版本号（transformers v5.23.0） | rejected               |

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
所以世界模型、机器人这两类目前只存在于抓取数据里 —— 站点不展示发布事件，
它们也就不会出现在页面上；等抓取数据质量验证通过、重新上线发布事件视图后才补得上。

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
python scripts/validate_data.py   # 校验 data/*.json 结构（CI 也会跑）

cd web && npm install && npm run dev   # http://localhost:3000
# 本地审核页：http://localhost:3000/local-review（只在 dev 下存在）
```

本地开发读的是仓库根的 `data/`（唯一数据源，审核页直接写它）。
生产构建前 `web/scripts/sync-data.mjs` 会把 `data/*.json` 复制到 `web/data`，
因为托管平台的运行时没有仓库根目录 —— `web/data` 是构建产物，已进 `.gitignore`。

## 开放数据

全部接口支持 CORS、无需鉴权。

| 端点              | 说明                                                                                |
| --------------- | --------------------------------------------------------------------------------- |
| `/models.json`  | 全量结构化模型目录（flat 文件）                                                                |
| `/llms.txt`     | AI 入口说明（遵循 llmstxt.org 约定）                                                        |
| `/api/models`   | 支持 `since` / `type` / `tag` / `vendor` / `open` / `modality` / `multimodal` / `q` / `limit` / `offset` / `format` |

```bash
# 增量拉取：只要 11 月之后的新模型
curl 'https://model-tracker.bli023610.workers.dev/api/models?since=2026-11-01'

# 只要开源且支持视频输入的
curl 'https://model-tracker.bli023610.workers.dev/api/models?open=true&modality=video'

# 多家厂商（逗号分隔，命中任一即返回）
curl 'https://model-tracker.bli023610.workers.dev/api/models?vendor=openai,anthropic'

# 按类型：最近有哪些新的视频生成模型
curl 'https://model-tracker.bli023610.workers.dev/api/models?type=video_gen&since=2026-11-01'

# 按标签：带工具调用能力的开源模型
curl 'https://model-tracker.bli023610.workers.dev/api/models?tag=agentic&open=true'

# 按能力：只看支持多模态输入（图 / 音 / 视频）的
curl 'https://model-tracker.bli023610.workers.dev/api/models?multimodal=true'
```

响应 `meta` 里带 `available_types` 和 `available_tags`，AI 能自己发现可以怎么筛。
两个接口的 `meta` 都带 `as_of`（数据快照抓取时间）—— **判断数据新旧看它**。
`/api/models` 另有 `generated_at`（本次响应生成时间）；`/models.json` 不带，
因为它的正文要缓存复用并配合 ETag 回 304，塞一个每次都变的时间戳会让缓存失效
（在读不到文件 mtime 的 Cloudflare 上还会被冻结成首次请求的时间）。
页脚会显示 `as_of`，超过 6 小时没更新就标黄提示「可能延迟」。
一个模型可以有多个类型，筛选按包含关系匹配 —— `type=image_gen` 会返回
GPT-5-image（它同时是图像生成和语言模型）。

接口带 `ETag` 与 `Cache-Control`（`max-age` + `stale-while-revalidate`）：
带 `If-None-Match` 命中就返回 304，不重传正文。目录页每页 50 条。

### 调用方必须带 User-Agent

站点跑在 Cloudflare 的 `workers.dev` 子域上，**强制开启 Browser Integrity Check（关不掉）**。
带「默认库 User-Agent」的自动客户端 —— 比如 Python `urllib` / `requests` 的默认 UA ——
会在请求到达 Worker 之前被直接拒绝（实测返回 403），而且**不会出现在服务端日志里**。

调用方请发送一个能说明身份的 User-Agent，不需要伪装成浏览器：

```
User-Agent: my-app/1.0 (+https://example.com)
```

curl 的默认 UA 可以直接用。绑了自定义域名后可以用 configuration rule 关掉 BIC（见「部署」）。

## 部署

推荐 **Cloudflare Workers（OpenNext 适配器）** —— Next.js 的 API 路由和动态渲染都保留，
免费额度足够；后续做邮件订阅可以直接接 Workers + D1 + Cron。

线上跑的就是这套：<https://model-tracker.bli023610.workers.dev>

```bash
cd web
npm run cf:preview          # 本地用 workerd 预览（先构建再起预览）
npm run cf:deploy           # 构建并部署（需要先 wrangler login，或设好下面两个环境变量）
```

**推荐用 GitHub Actions 自动部署**（见下一节）：master 上校验通过后自动构建并发布。
也可以把仓库连到 Cloudflare 的 Workers Builds（构建命令 `npm run cf:build`），但两者选一个就行，
否则每次数据提交会触发两次部署。

### 首次部署前的两个前置条件

1. **注册 `workers.dev` 子域**（一次性，账户级）：Cloudflare → Workers & Pages →
   Register a workers.dev subdomain。子域全局唯一且注册后基本改不了。
   没注册时 `wrangler deploy` 会报 `You need to register a workers.dev subdomain`——
   CI 里没人能应答它的交互式提问，所以必须先在控制台注册。
   站点地址 = `model-tracker.<你的子域>.workers.dev`。
2. **建 API Token**（见下一节的密钥表）。

### 数据为什么要同步进 `web/data`

Cloudflare 的运行时没有仓库文件系统，`fs` 读不到 `../data`。所以构建前
`web/scripts/sync-data.mjs` 会把 `data/*.json` 复制到 `web/data`，数据层
（`web/lib/data.js`）优先读磁盘，读不到就回退到打包内联的 JSON 快照。
`web/data` 是构建产物，已进 `.gitignore`。

也可以用 **Vercel**（Next.js 原生，最省事）：导入仓库、Root Directory 设为 `web`，
构建命令 `npm run build`。缺点是以后做订阅要另找数据库和发信服务。

**GitHub Pages 不适用**：它只能托管静态文件，本站的 API 路由（`/api/models`、
`/llms.txt`、`/models.json`）和服务端筛选都会失效。

### 绑自定义域名（想要 WAF / 速率限制 / 真正省额度时才需要）

`workers.dev` 是 Cloudflare 的 zone，不是你的 —— 所以**自定义 WAF 规则、速率限制规则、
托管规则集、Bot Fight Mode、安全事件面板全都配不了**，Worker 响应也不会被 CDN 缓存。
绑上自己的域名后这些才有。

1. 先把域名加到 Cloudflare（Domains → Add domain）
2. Worker → **Settings → Domains & Routes → Add custom domain** → 填子域（如 `models.example.com`），
   Cloudflare 会自动建好代理的 DNS 记录
3. 编辑 API Token，加一条 Zone policy：`Workers Routes → Edit` + 选你的域名
   （账户里没有域名时模板那条 Zone policy 是空的、报 `Choose a zone resource`，直接删掉即可）
4. 在 `wrangler.jsonc` 里设 `"workers_dev": false` 再部署 ——
   否则 `workers.dev` 那条地址会绕过你所有规则，等于前门上锁、侧门大开
5. 之后就能用 Cache Rules 缓存 `/` 和 `/models.json`（`web/middleware.js` 已经把
   `Cache-Control` 设成 `s-maxage=3600`，规则一开就生效）

### 接入 Web Analytics（看页面访问量 / 来源 / 地区）

免费，但 `workers.dev` **不会自动注入**统计脚本，需要手动开：

1. Cloudflare → **Web Analytics** → Add a site → 选「手动安装」，hostname 填站点域名 → 拿到 token
   （这是公开的站点标识，不是密钥）
2. GitHub 仓库 → Settings → Secrets and variables → Actions → **Variables** 页签 →
   新建 `NEXT_PUBLIC_CF_WA_TOKEN` = 那个 token
3. 下次部署生效：`web/app/layout.js` 会按这个变量渲染 beacon，
   `web/next.config.mjs` 也只在配了它时才把 `static.cloudflareinsights.com` 放进 CSP
   （没配就完全不渲染脚本、也不放宽 CSP）

局限：只能统计浏览器里的真实访问，看不到 API 调用和爬虫 —— 那部分看 Workers 的 Metrics / Logs。

## GitHub Actions

| workflow    | 触发                             | 做什么                                                             |
| ----------- | ------------------------------ | --------------------------------------------------------------- |
| `track.yml` | 每 4 小时 / 手动                  | monitor → catalog → agent → taxonomy → **校验数据** → 提交 `data/` |
| `ci.yml`    | push / PR / 手动 / **抓取任务完成后** | Python 语法 + 数据结构校验 + 站点构建；master 上通过后部署到 Cloudflare        |

- `track.yml` 提交前会跑 `scripts/validate_data.py`，结构不对就不提交 —— 站点直接读这些 JSON 渲染页面。
- `track.yml` 手动触发时的 `force_reclassify` 开关已接上 `agent.py --force-reclassify`：
  重跑全部记录的分类，**人工判定过的记录会跳过**（本地审核页写入的 `manual` 字段不被覆盖）。
- `ci.yml` 的部署 job 只在这些情况跑：master 的 push、手动触发、
  **抓取任务（`model-tracker`）成功完成且在 master 上**。PR 只做校验。
- 抓取任务完成后触发的那条链就是 `workflow_run`：
  `track.yml` 用 `GITHUB_TOKEN` 推的数据提交**不会**产生 push 事件，
  不监听 `workflow_run` 的话数据更新后站点会一直用旧数据。

### 部署需要的密钥

在 GitHub 仓库 **Settings → Secrets and variables → Actions** 里加（**两个都要建成 Secret，不是 Variables**）：

| Secret                   | 必需 | 说明                                             |
| ------------------------ | -- | ---------------------------------------------- |
| `CLOUDFLARE_API_TOKEN`   | ✅  | Cloudflare → 右上角人形图标 → My Profile → API Tokens → Create Token |
| `CLOUDFLARE_ACCOUNT_ID`  | ✅  | Account home 里按 `Ctrl+K` 搜 `Copy account ID`，或 Workers & Pages → Account Details |

**建 token 的省事做法**：模板选 **Edit Cloudflare Workers**（13 个权限），
它已经包含部署必需的 `Workers Scripts Write` + `Account Settings Read`。

- 账户里**没有域名**时，模板会多出一条 Zone policy 且资源下拉是空的，
  报 `Choose a zone resource` —— **直接删掉那条 Zone policy**（我们不绑路由，用不到）。
- Account policy 的资源要选上你的账户（或 `All accounts`），否则报 `Choose an account resource`。
- **Token expiration 保持 `No expiration`**；**Client IP address filtering 留空** ——
  GitHub Actions 出口 IP 是动态的，填了 IP 会把 CI 部署全拒掉。
- 想要最小权限就选 `Start from scratch`，只加 `Account → Workers Scripts → Edit`
  和 `Account → Account Settings → Read`。

没配 `CLOUDFLARE_API_TOKEN` 时部署步骤会**跳过并给出警告**（不会把 CI 跑红），配好之后下次 push 自动开始部署。
**token 不要提交进仓库、也不要贴进聊天**；泄露了去 Cloudflare 撤销重建。

### 安全


- 站点是只读公开数据，没有登录、没有用户输入，攻击面很小。
- 已加安全响应头：CSP（仅生产）、`X-Content-Type-Options`、`Referrer-Policy`、
  `X-Frame-Options`、`Permissions-Policy`（见 `web/next.config.mjs`）。
- 本地审核接口 `/api/local-review` 有双重开关：必须 `NODE_ENV=development`，
  且检测到托管平台环境变量（`VERCEL` / `CF_PAGES` / `NETLIFY` / …）就关闭；
  可用 `ALLOW_LOCAL_REVIEW=1|0` 显式覆盖（见 `web/lib/guard.js`）。
- `npm run dev` 只监听 `127.0.0.1`（`next dev --hostname 127.0.0.1`）：
  审核页没有登录，绑定到本机才能保证「只有本机能审核」。副作用是同一局域网的
  手机 / 平板也预览不了站点 —— 需要时临时改回 `next dev`。
- Cloudflare 自带免费 DDoS 防护与 WAF，这种量级不需要额外买安全服务。
- 以后做邮箱订阅时才是真正要上心的时候：邮箱地址不能进仓库、必须双重确认（opt-in）
  与一键退订、注册接口要限流。

## 运维：看数据、判断异常、额度

### 看流量

| 入口 | 看什么 |
| --- | --- |
| Workers & Pages → `model-tracker` → **Metrics** | 请求数、错误、CPU 时间、延迟、状态码分布 |
| 同一个 Worker → **Logs** | 逐条请求（路径 / 状态 / 耗时 / IP / UA）。免费版每天 0.5 GB 摄入、保留 7 天，超了当天停摄入、UTC 0 点恢复 |
| 本地 `npx wrangler tail` | 实时看请求，免费 |
| 左侧 **可观测性** | 自定义仪表盘 + **Alerts**（可用 SQL 写条件，发邮件或 webhook，免费） |

重点盯 `Metrics → Errors → Invocation Statuses`：
`Exceeded CPU Time Limits`、`Exceeded Memory`、`Error 1027` 出现就说明出问题了。

### 判断有没有被攻击

- 现在免费就有的：DDoS 防护（所有计划默认开）+ workers.dev 上强制开启的 Browser Integrity Check。
- 现在**没有**的：WAF 规则、速率限制、安全事件面板 —— 要绑自定义域名才有（见「部署」）。
  所以目前只能靠 Metrics / Logs 里的异常信号：请求量突增、错误率上升、单一 IP 或 UA 高频、
  top 路径集中在 `/models.json` 和 `/api/models`。
- ⚠️ 盲区：被 BIC 拦掉的请求**不进 Worker 日志**，日志干净 ≠ 没人打。

### 额度（真正的风险点）

| 项 | Workers Free | Workers Paid |
| --- | --- | --- |
| 请求数 | **10 万 / 天**（UTC 0 点重置），超了返回 **Error 1027**，整站下线到 UTC 午夜 | 无上限（$5/月含 1000 万请求） |
| CPU | 10 ms / 请求 | 5 分钟 / 请求（默认 30 秒） |

被爬虫或脚本刷流量可能把免费额度打满、站点当天挂掉，而且免费版没有超额计费兜底。
建议开一个 Alerts 盯请求量和错误率；流量涨起来或担心被刷就升 Paid。
注意：Worker 内部的缓存（Cache API）**不会**减少请求计数，只有自定义域名上的
Cache Rules 命中时请求才不进 Worker。

## 数据来源

- 模型目录：[OpenRouter API](https://openrouter.ai/api/v1/models)
- 发布事件：OpenAI / Anthropic / Google DeepMind / Google AI / Alibaba Qwen / DeepSeek / Meta / Mistral / xAI / 智谱 / 月之暗面 / MiniMax / 百度 / 腾讯 等官方博客与 RSS

## 待办

- [ ] LLM 判断层（可插拔，规则层先跑，统计准确率后再接入）
- [ ] 邮箱 magic link 登录 + opt-in 新模型邮件通知
- [ ] 模型能力对比视图
