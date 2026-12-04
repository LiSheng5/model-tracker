import { NextResponse } from "next/server";
import { dataFingerprint, dataStat, getModels } from "../../lib/data";

export const dynamic = "force-dynamic";

const CACHE_CONTROL = "public, max-age=1800, stale-while-revalidate=3600";

// 全量快照 465 KB，每次请求都重新序列化很浪费 —— 按数据指纹缓存正文。
let bodyCache = { fp: null, body: null };

/**
 * GET /models.json
 *
 * 全量结构化模型目录，作为静态 flat 文件直接给 AI / agent 读取。
 * 与 /api/models 的区别：这里不做过滤、不分页，就是完整快照。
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
    const stat = dataStat("models.json");
    bodyCache = {
      fp,
      body: JSON.stringify({
        meta: {
          count: getModels().length,
          // 用数据文件的修改时间而不是「此刻」，正文才能被缓存复用
          generated_at: stat ? new Date(stat.mtimeMs).toISOString() : new Date().toISOString(),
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
