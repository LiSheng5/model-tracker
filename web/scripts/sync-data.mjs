#!/usr/bin/env node
/**
 * 把仓库根的 data/*.json 复制到 web/data。
 *
 * 为什么需要：站点运行时读的是 JSON 文件。本地开发直接读 `../data`（唯一数据源，
 * 本地审核页也写它）；但 Cloudflare / Vercel 的运行时没有仓库根目录，
 * 所以生产构建前先复制一份到 `web/data`，让打包器把它带进去。
 *
 * `web/data` 已进 .gitignore —— 它是构建产物，不是数据源。
 */
import fs from "node:fs";
import path from "node:path";

const src = path.join(process.cwd(), "..", "data");
const dest = path.join(process.cwd(), "data");
const FILES = ["models.json", "releases.json", "state.json"];

if (!fs.existsSync(src)) {
  console.log("[sync-data] 没找到 ../data，沿用已有的 web/data");
  process.exit(0);
}

fs.mkdirSync(dest, { recursive: true });
let copied = 0;
for (const name of FILES) {
  const from = path.join(src, name);
  if (!fs.existsSync(from)) continue;
  fs.copyFileSync(from, path.join(dest, name));
  copied += 1;
  console.log(`[sync-data] ${name}`);
}
console.log(`[sync-data] 完成，复制 ${copied} 个文件 -> web/data`);
