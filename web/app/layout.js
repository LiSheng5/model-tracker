import Link from "next/link";
import { getCatalogMeta } from "../lib/data";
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

function formatAsOf(value) {
  const ms = Date.parse(value || "");
  if (Number.isNaN(ms)) return "未知";
  return `${new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(ms)}（UTC+8）`;
}

export default function RootLayout({ children }) {
  const nav = localReviewEnabled() ? [...NAV, ...DEV_NAV] : NAV;
  const asOf = formatAsOf(getCatalogMeta().updated_at);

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
              <span>数据截至：{asOf} · 每 4 小时同步</span>
            </div>
          </div>
        </footer>
      </body>
    </html>
  );
}
