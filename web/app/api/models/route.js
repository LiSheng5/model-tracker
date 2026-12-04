import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import {
  MODEL_TAGS,
  MODEL_TYPES,
  dataFingerprint,
  getCatalogMeta,
  getModels,
  isMultimodal,
  modelTypes,
} from "../../../lib/data";

export const dynamic = "force-dynamic";

const CACHE_CONTROL = "public, max-age=600, stale-while-revalidate=3600";

/** ETag = 数据文件指纹 + 查询串。同样的查询、同一份数据 → 304，不重传正文。 */
function etagFor(search) {
  const digest = createHash("sha1")
    .update(`${dataFingerprint("models.json")}|${search}`)
    .digest("hex")
    .slice(0, 16);
  return `W/"${digest}"`;
}

function headers(etag, extra = {}) {
  return {
    "access-control-allow-origin": "*",
    "cache-control": CACHE_CONTROL,
    etag,
    ...extra,
  };
}

/**
 * GET /api/models
 *
 * 给 AI / agent 用的增量拉取接口。
 *
 * 查询参数：
 *   since       YYYY-MM-DD，只返回该日期之后发布的模型
 *   vendor      厂商名（大小写不敏感，支持部分匹配；逗号分隔可传多家，命中任一即返回）
 *   open        true / false，按权重是否可公开下载过滤
 *   modality    text | image | video | audio，按输入模态过滤
 *   type        模型类型：llm | image_gen | video_gen | speech | world_model |
 *               robotics | embedding | other（一个模型可有多个类型，命中任一即返回）
 *   tag         模型标签：code | reasoning | translate | safety | long_context |
 *               agentic | realtime | open_weight
 *   multimodal  true / false，按是否支持多模态输入过滤
 *   q           搜索词（匹配名称 / 厂商 / 描述）
 *   limit       返回条数上限，默认 100，最大 500
 *   offset      分页偏移
 *   format      json（默认）| ndjson
 */
export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const etag = etagFor(searchParams.toString());

  // 客户端/CDN 已有同样内容：直接 304，省掉过滤 + 序列化 + 传输
  if (request.headers.get("if-none-match") === etag) {
    return new NextResponse(null, { status: 304, headers: headers(etag) });
  }

  const since = searchParams.get("since");
  const vendors = (searchParams.get("vendor") || "")
    .split(",")
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean);
  const open = searchParams.get("open");
  const modality = (searchParams.get("modality") || "").trim().toLowerCase();
  const type = (searchParams.get("type") || "").trim().toLowerCase();
  const tag = (searchParams.get("tag") || "").trim().toLowerCase();
  const multimodal = searchParams.get("multimodal");
  const q = (searchParams.get("q") || "").trim().toLowerCase();
  const format = searchParams.get("format") || "json";

  let limit = Number.parseInt(searchParams.get("limit") || "100", 10);
  if (Number.isNaN(limit) || limit < 1) limit = 100;
  limit = Math.min(limit, 500);

  let offset = Number.parseInt(searchParams.get("offset") || "0", 10);
  if (Number.isNaN(offset) || offset < 0) offset = 0;

  let models = getModels();

  if (since) {
    models = models.filter((m) => (m.released || "") >= since);
  }
  if (vendors.length) {
    models = models.filter((m) => {
      const name = (m.vendor || "").toLowerCase();
      return vendors.some((v) => name.includes(v));
    });
  }
  if (open === "true") {
    models = models.filter((m) => m.is_open_weight === true);
  } else if (open === "false") {
    models = models.filter((m) => m.is_open_weight === false);
  }
  if (modality) {
    models = models.filter((m) => (m.input_modalities || []).includes(modality));
  }
  if (type) {
    // 多类型模型命中任一即返回
    models = models.filter((m) => modelTypes(m).includes(type));
  }
  if (tag) {
    models = models.filter((m) => (m.tags || []).includes(tag));
  }
  if (multimodal === "true") {
    models = models.filter((m) => isMultimodal(m));
  } else if (multimodal === "false") {
    models = models.filter((m) => !isMultimodal(m));
  }
  if (q) {
    models = models.filter((m) =>
      `${m.name} ${m.vendor} ${m.id} ${m.description}`.toLowerCase().includes(q)
    );
  }

  models.sort((a, b) => (b.created || 0) - (a.created || 0));
  const total = models.length;
  const page = models.slice(offset, offset + limit);

  if (format === "ndjson") {
    const body = page.map((m) => JSON.stringify(m)).join("\n");
    return new NextResponse(body, {
      headers: headers(etag, { "content-type": "application/x-ndjson; charset=utf-8" }),
    });
  }

  return NextResponse.json(
    {
      meta: {
        total,
        limit,
        offset,
        count: page.length,
        // generated_at 是本次响应生成时间，as_of 才是数据快照抓取时间。
        generated_at: new Date().toISOString(),
        as_of: getCatalogMeta().updated_at,
        source: "https://openrouter.ai/api/v1/models",
        license: "数据可自由引用，请注明来源 model-tracker",
        // 给出可用取值，AI 才能自己发现能怎么筛
        available_types: MODEL_TYPES.map((t) => ({ key: t.key, label: t.label, desc: t.desc })),
        available_tags: MODEL_TAGS,
      },
      models: page,
    },
    { headers: headers(etag) }
  );
}
