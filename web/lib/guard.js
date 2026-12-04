/**
 * 本地审核页的开关。
 *
 * 只看 NODE_ENV 不够：哪天有人把 `next dev` 跑在公网机器上，
 * 审核接口就等于开了仓库写权限。所以再叠一层 —— 检测到托管平台环境变量
 * 就一律关闭，除非显式设 ALLOW_LOCAL_REVIEW=1。
 */
const HOSTING_ENV = [
  "VERCEL",
  "VERCEL_ENV",
  "CF_PAGES",
  "CF_PAGES_BRANCH",
  "NETLIFY",
  "RENDER",
  "FLY_APP_NAME",
  "GITHUB_ACTIONS",
  "AWS_LAMBDA_FUNCTION_NAME",
];

export function localReviewEnabled() {
  if (process.env.NODE_ENV !== "development") return false;
  if (process.env.ALLOW_LOCAL_REVIEW === "0") return false;
  if (process.env.ALLOW_LOCAL_REVIEW === "1") return true;
  return !HOSTING_ENV.some((key) => process.env[key]);
}
