import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";

// 让 `next dev` 也跑在 workerd 语义下（绑定、nodejs_compat 行为一致），避免本地能跑线上挂
initOpenNextCloudflareForDev();

const isDev = process.env.NODE_ENV !== "production";

// Web Analytics 的 beacon 只在配置了 token 时才放行，平时不白白放宽 CSP。
// workers.dev 不会自动注入统计脚本，所以要手动放这段；token 是公开的站点标识，不是密钥。
const waToken = process.env.NEXT_PUBLIC_CF_WA_TOKEN;

/**
 * CSP 只在生产启用：开发模式要 HMR 的 ws 连接和 eval，上了会一直报错。
 * Next 会注入内联脚本，所以 script-src 需要 'unsafe-inline'；
 * 真正的防护点是 frame-ancestors / base-uri / form-action 和禁止外域资源。
 */
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${waToken ? " https://static.cloudflareinsights.com" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  `connect-src 'self'${waToken ? " https://cloudflareinsights.com" : ""}`,
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  ...(isDev ? [] : [{ key: "Content-Security-Policy", value: csp }]),
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders }];
  },
  experimental: {
    // 运行时读 web/data 下的 JSON（sync-data.mjs 从 ../data 复制而来），
    // 明确告诉打包器把这些文件带上，否则 Cloudflare 上会读不到数据。
    outputFileTracingIncludes: {
      "*": ["./data/**"],
    },
  },
};

export default nextConfig;
