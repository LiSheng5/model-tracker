import { redirect } from "next/navigation";

/**
 * 目录页已经搬到首页（打开网站直接就是模型目录）。
 * 旧链接 /models?type=llm 仍然可用 —— 原样带着参数跳回首页。
 */
export default async function ModelsRedirect({ searchParams }) {
  const sp = await searchParams;
  const params = new URLSearchParams();

  for (const [key, value] of Object.entries(sp || {})) {
    const first = Array.isArray(value) ? value[0] : value;
    if (typeof first === "string" && first) params.set(key, first);
  }

  const qs = params.toString();
  redirect(qs ? `/?${qs}` : "/");
}
