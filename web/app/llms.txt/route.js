import { NextResponse } from "next/server";
import { getCatalogAsOf, getStats } from "../../lib/data";

export const dynamic = "force-dynamic";

/**
 * GET /llms.txt
 *
 * 遵循 llmstxt.org 约定：告诉 LLM 这个站点有什么数据、怎么拿。
 * 这是让 AI agent 主动发现并引用本站数据的主要入口。
 */
export async function GET() {
  const stats = getStats();
  const asOf = getCatalogAsOf() || "未知";
  const today = new Date().toISOString().slice(0, 10);

  const body = `# model-tracker

> 大模型结构化目录。${stats.totalModels} 个模型、${stats.vendors} 家厂商，每 4 小时自动更新。数据可自由引用，请注明来源。

本站提供**结构化模型目录**：每个模型的上下文长度、定价、权重开放状态、输入输出模态、描述。
数据来自 OpenRouter API（\`https://openrouter.ai/api/v1/models\`）。

## 快速开始

- [模型目录 JSON](/models.json) —— 全量结构化数据，直接 \`fetch\` 即可
- [增量拉取](/api/models?since=${today.slice(0, 7)}-01) —— 只取某日期之后的新模型
- 当前快照抓取时间：${asOf}（也可读 \`/models.json\` 的 \`meta.as_of\` 字段）

## API

所有接口支持 CORS（\`Access-Control-Allow-Origin: *\`），无需鉴权，无需 API key。

### ⚠️ 必须带 User-Agent

本站跑在 Cloudflare 的 \`workers.dev\` 子域上，**强制开启 Browser Integrity Check**（关不掉）。
带「默认库 User-Agent」的自动客户端 —— 比如 Python \`urllib\` / \`requests\` 的默认 UA ——
会在请求到达 Worker 之前被直接拒绝（返回 403），而且**不会出现在服务端日志里**。

请发送一个能说明身份的 User-Agent，不需要伪装成浏览器：

\`\`\`
User-Agent: my-app/1.0 (+https://example.com)
\`\`\`

curl 的默认 UA 可以直接用。

### GET /api/models

模型目录，支持过滤与分页。

| 参数 | 说明 | 示例 |
|---|---|---|
| \`since\` | 只返回该日期后发布的模型 | \`since=2026-11-01\` |
| \`type\` | 按模型类型过滤（多类型模型命中任一即返回） | \`type=video_gen\` |
| \`tag\` | 按标签过滤 | \`tag=code\` |
| \`multimodal\` | 按是否支持多模态输入过滤 | \`multimodal=true\` |
| \`vendor\` | 厂商名（部分匹配，逗号分隔可传多家） | \`vendor=openai,anthropic\` |
| \`open\` | 按权重是否可公开下载过滤 | \`open=true\` |
| \`modality\` | 按输入模态过滤 | \`modality=video\` |
| \`q\` | 搜索名称 / 厂商 / 描述 | \`q=reasoning\` |
| \`limit\` | 条数上限（默认 100，最大 500） | \`limit=50\` |
| \`offset\` | 分页偏移 | \`offset=100\` |
| \`format\` | \`json\`（默认）或 \`ndjson\` | \`format=ndjson\` |

### 模型类型（\`type\` 参数取值）

**一个模型可以有多个类型**，筛选按包含关系匹配。例如 \`openai/gpt-5-image\`
输出 text+image，它的 \`types\` 是 \`["image_gen", "llm"]\` ——
\`type=image_gen\` 和 \`type=llm\` 都能查到它。

| key | 说明 |
|---|---|
| \`llm\` | 大语言模型：输出文本，含代码 / 推理 / 翻译变体 |
| \`image_gen\` | 图像生成与编辑 |
| \`video_gen\` | 视频生成 |
| \`speech\` | 语音与音频：TTS、ASR、音频对话、音乐 |
| \`world_model\` | 世界模型：环境与物理仿真 |
| \`robotics\` | 机器人模型：具身智能、机械臂控制 |
| \`embedding\` | 向量与检索：embedding、rerank |
| \`other\` | 其他专用：定理证明、蛋白质设计等 |

### 多模态能力（\`multimodal\` 字段）

\`multimodal\` 是**能力标记而非品类**：输入模态含 image / audio / video 即为 \`true\`。
一个模型看了图它还是语言模型，所以不单独设「多模态模型」这个类型。
想找「能看图的模型」用 \`multimodal=true\`，想找「能生成图的模型」用 \`type=image_gen\`。

### 模型标签（\`tag\` 参数取值）

\`code\`（代码）、\`reasoning\`（推理）、\`translate\`（翻译）、\`safety\`（安全护栏）、
\`long_context\`（上下文 ≥ 1M）、\`agentic\`（工具调用）、\`open_weight\`（开源权重）、\`realtime\`（实时）

## 数据字段

### 模型（models.json / /api/models）

\`\`\`json
{
  "id": "openai/gpt-5-image",
  "name": "GPT-5 Image",
  "vendor": "OpenAI",
  "types": ["image_gen", "llm"],
  "multimodal": true,
  "tags": [],
  "released": "2025-10-14",
  "context_length": 400000,
  "max_output": 128000,
  "is_open_weight": false,
  "hugging_face_id": null,
  "modality": "text+image+file->text+image",
  "input_modalities": ["file", "image", "text"],
  "output_modalities": ["image", "text"],
  "pricing": {
    "input_per_mtok": 10.0,
    "output_per_mtok": 10.0,
    "cache_read_per_mtok": 1.25
  },
  "description": "...",
  "type_reasons": ["输出模态含 image", "输出文本，同时具备生成能力（双修模型）", "支持多模态输入：image"]
}
\`\`\`

价格单位是「美元 / 百万 token」（\`per_mtok\`），取自 OpenRouter API 的标价，
**不是各厂商官网价** —— 官网的人民币价、促销价、阶梯计价可能不同。
\`types\` 是**数组** ——
一个模型可属多个类型（上面这个既生成图像也输出文本）。
\`multimodal\` 表示能否输入图像 / 音频 / 视频。\`type_reasons\` 是分类依据（便于核对）。

### 关于 \`is_open_weight\`

\`true\` = 权重可公开下载。\`false\` **只代表权重目前不可下载，不等于厂商承诺闭源** ——
有些模型只是还没放出权重（站台上显示为「未开源」）。

## 数据来源与更新频率

- 模型目录：OpenRouter API（\`https://openrouter.ai/api/v1/models\`）
- 更新：GitHub Actions 每 4 小时抓取一次并提交回仓库

## 许可

数据可自由使用、引用与再分发，请注明来源 "model-tracker"。
`;

  return new NextResponse(body, {
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "access-control-allow-origin": "*",
      "cache-control": "public, max-age=3600",
    },
  });
}
