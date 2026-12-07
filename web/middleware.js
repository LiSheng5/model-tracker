import { NextResponse } from "next/server";

/**
 * 目录页和模型详情页是只读公开数据，但它们读 searchParams / params，
 * Next 会当成动态渲染并回 `Cache-Control: private, no-cache, no-store`，
 * 于是每次访问都要重跑一遍服务端渲染（读 JSON + 渲染 50 行表格）。
 *
 * 这里把响应头改成可被边缘缓存：按完整 URL 缓存（查询参数不同就是不同的一份），
 * 数据 4 小时才变一次，缓存 1 小时不影响新鲜度。
 *
 * 注意两个边界：
 * 1. `workers.dev` 上的 Worker 响应默认不会被 CDN 存下来，所以这一步主要是
 *    ① 浏览器与下游 CDN 复用；② 绑了自定义域名后 Cache Rules 才存得住它们。
 *    想真正减少 Worker 调用次数，靠自定义域名 + Cache Rules（见 README「部署」）。
 * 2. 审核页 / 接口绝不能缓存 —— 它们不在 matcher 里。
 */
const CACHEABLE = [/^\/$/, /^\/models\/[^/]+$/];

const CACHE_CONTROL = "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400";

export function middleware(request) {
  const response = NextResponse.next();

  if (request.method === "GET" && CACHEABLE.some((re) => re.test(request.nextUrl.pathname))) {
    response.headers.set("Cache-Control", CACHE_CONTROL);
  }

  return response;
}

export const config = {
  matcher: ["/", "/models/:path*"],
};
