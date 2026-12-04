import { NextResponse } from "next/server";
import { getModels } from "../../lib/data";

export const dynamic = "force-dynamic";

/**
 * GET /models.json
 *
 * 全量结构化模型目录，作为静态 flat 文件直接给 AI / agent 读取。
 * 与 /api/models 的区别：这里不做过滤、不分页，就是完整快照。
 */
export async function GET() {
  const models = getModels();

  return NextResponse.json(
    {
      meta: {
        count: models.length,
        generated_at: new Date().toISOString(),
        source: "https://openrouter.ai/api/v1/models",
        license: "数据可自由引用，请注明来源 model-tracker",
        docs: "/llms.txt",
      },
      models,
    },
    {
      headers: {
        "access-control-allow-origin": "*",
        "cache-control": "public, max-age=1800",
      },
    }
  );
}
