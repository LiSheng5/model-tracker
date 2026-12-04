import fs from "node:fs";
import { NextResponse } from "next/server";
import { dataPath } from "../../../lib/data";
import { localReviewEnabled } from "../../../lib/guard";

export const dynamic = "force-dynamic";

const FILE = dataPath("releases.json");
const ALLOWED = new Set(["approved", "rejected", "pending"]);

/**
 * POST /api/local-review
 *
 * 本地审核页写状态用。**只在本地开发可用** —— 生产构建、以及任何托管平台
 * 环境下都返回 404（见 lib/guard.js），线上没人能通过这个接口改仓库数据。
 */
export async function POST(request) {
  if (!localReviewEnabled()) {
    return NextResponse.json({ error: "仅本地开发可用" }, { status: 404 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "请求体不是合法 JSON" }, { status: 400 });
  }

  const { url = "", title = "", status } = body || {};
  if (!ALLOWED.has(status)) {
    return NextResponse.json({ error: "status 只能是 approved / rejected / pending" }, { status: 400 });
  }

  let list;
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, "utf-8"));
    list = Array.isArray(raw) ? raw : raw?.releases;
    if (!Array.isArray(list)) throw new Error("releases.json 结构异常");
  } catch (err) {
    return NextResponse.json({ error: `读取失败：${err.message}` }, { status: 500 });
  }

  const index = list.findIndex((r) => (r.url || "") === url && (r.title || "") === title);
  if (index < 0) {
    return NextResponse.json({ error: "没找到这条记录（可能已被重新抓取覆盖）" }, { status: 404 });
  }

  list[index].status = status;
  list[index].manual = {
    decided_at: new Date().toISOString(),
    by: "local-review",
  };

  try {
    fs.writeFileSync(FILE, `${JSON.stringify(list, null, 2)}\n`, "utf-8");
  } catch (err) {
    return NextResponse.json({ error: `写入失败：${err.message}` }, { status: 500 });
  }

  return NextResponse.json({ ok: true, status, title, url });
}
