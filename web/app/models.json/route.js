import { NextResponse } from "next/server";
import { dataFingerprint, getCatalogAsOf, getModels } from "../../lib/data";

export const dynamic = "force-dynamic";

const CACHE_CONTROL = "public, max-age=1800, stale-while-revalidate=3600";

// 全量快照 465 KB，每次请求都重新序列化很浪费 —— 按数据指纹缓存正文。
let bodyCache = { fp: null, body: null };

/**
 * GET /models.json
 *
 * 全量结构化模型目录，作为静态 flat 文件直接给 AI / agent 读取。
 * 与 /api/models 的区别：这里不做过滤、不分页，就是完整快照。
 *
 * meta 里只有 `as_of`（快照抓取时间），**没有** `generated_at`：
 * 正文要能被缓存复用并配合 ETag 回 304，塞一个每次都变的时间戳会让缓存失效
 * （在读不到文件 mtime 的 Cloudflare 上还会被冻结成首次请求的时间）。
 * 需要「响应生成时间」的话用 /api/models。
 */
export async function GET(request) {
  const fp = dataFingerprint("models.json");
  const etag = `W/"${fp}"`;

  if (request.headers.get("if-none-match") === etag) {
    return new NextResponse(null, {
      status: 304,
      headers: { "access-control-allow-origin": "*", "cache-control": CACHE_CONTROL, etag },
    });
  }

  if (bodyCache.fp !== fp) {
    bodyCache = {
      fp,
      body: JSON.stringify({
        meta: {
          count: getModels().length,
          as_of: getCatalogAsOf(),
          source: "https://openrouter.ai/api/v1/models",
          license: "数据可自由引用，请注明来源 model-tracker",
          docs: "/llms.txt",
        },
        models: getModels(),
      }),
    };
  }

  return new NextResponse(bodyCache.body, {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": "*",
      "cache-control": CACHE_CONTROL,
      etag,
    },
  });
}
