import Link from "next/link";
import { getCatalogAsOf } from "../lib/data";
import { localReviewEnabled } from "../lib/guard";
import "./globals.css";

export const metadata = {
  title: "model-tracker · 大模型目录",
  description:
    "结构化大模型目录：上下文长度、定价、权重开放状态、输入输出模态，数据来自 OpenRouter API，每 4 小时自动更新。数据开放给 AI 与 agent 读取。",
};

const NAV = [
  { href: "/", label: "模型目录" },
  { href: "/api", label: "API" },
];

// 审核页只在本地开发时出现：线上构建里路由返回 404，导航也不显示。
const DEV_NAV = [{ href: "/local-review", label: "本地审核" }];

// 抓取每 4 小时一次。超过 6 小时还没新快照，多半是 Actions 挂了或被禁用，
// 这时候页脚不能继续装成「一切正常」。
const STALE_AFTER_MS = 6 * 60 * 60 * 1000;

function asOfInfo(value) {
  const ms = Date.parse(value || "");
  if (Number.isNaN(ms)) return { text: "未知", stale: false };
  const text = `${new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(ms)}（UTC+8）`;
  return { text, stale: Date.now() - ms > STALE_AFTER_MS };
}

export default function RootLayout({ children }) {
  const nav = localReviewEnabled() ? [...NAV, ...DEV_NAV] : NAV;
  const asOf = asOfInfo(getCatalogAsOf());
  // Cloudflare Web Analytics：没配 token 就不渲染脚本（workers.dev 不会自动注入）
  const waToken = process.env.NEXT_PUBLIC_CF_WA_TOKEN;

  return (
    <html lang="zh-CN">
      <body>
        <header className="site-header">
          <div className="container">
            <Link href="/" className="site-name">
              model-tracker<span className="cursor">_</span>
            </Link>
            <nav className="nav">
              {nav.map((item) => (
                <Link key={item.href} href={item.href}>
                  {item.label}
                </Link>
              ))}
            </nav>
          </div>
        </header>

        <main className="container">{children}</main>

        <footer className="site-footer">
          <div className="container">
            <div className="row">
              <span>数据源：OpenRouter API</span>
              <span>
                开放数据：<code>/models.json</code> <code>/llms.txt</code>
              </span>
              <span
                className={asOf.stale ? "asof stale" : "asof"}
                title={
                  asOf.stale
                    ? "快照抓取时间已超过 6 小时，可能同步任务没跑成功"
                    : "数据快照的抓取时间"
                }
              >
                数据截至：{asOf.text}
                {asOf.stale && "（可能延迟）"} · 每 4 小时同步
              </span>
            </div>
          </div>
        </footer>

        {waToken && (
          <script
            defer
            src="https://static.cloudflareinsights.com/beacon.min.js"
            data-cf-beacon={JSON.stringify({ token: waToken })}
          />
        )}
      </body>
    </html>
  );
}
