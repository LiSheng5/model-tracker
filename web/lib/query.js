/**
 * 目录页的查询参数工具。
 *
 * 纯函数、不读文件 —— 服务端页面和客户端组件（厂商多选、已存标签）共用。
 */

const DEFAULT_QUERY = {
  vendors: [], // 厂商 key 数组（多选）
  type: "",
  tag: "",
  openness: "all", // all | open | notyet
  modality: "",
  multimodal: "",
  range: "all",
  sort: "new",
  q: "",
  page: 1,
};

function first(value) {
  if (Array.isArray(value)) return value[0] ?? "";
  return typeof value === "string" ? value : "";
}

/** Next.js 的 searchParams -> 规范化后的查询对象。 */
export function parseQuery(sp = {}) {
  const vendors = first(sp.vendors)
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);

  const page = Number.parseInt(first(sp.page) || "1", 10);

  return {
    vendors,
    type: first(sp.type),
    tag: first(sp.tag),
    openness: first(sp.openness) || "all",
    modality: first(sp.modality),
    multimodal: first(sp.multimodal),
    range: first(sp.range) || "all",
    sort: first(sp.sort) || "new",
    q: first(sp.q),
    page: Number.isNaN(page) || page < 1 ? 1 : page,
  };
}

/**
 * 在当前查询上打补丁并生成链接。
 *
 * 改任何筛选条件都会把页码重置回第 1 页 —— 否则「翻到第 5 页再换个厂商」
 * 很可能落进一个空页面。默认值不写进 URL，保持地址干净、可分享。
 */
export function buildHref(current, patch = {}, base = "/") {
  const merged = { ...DEFAULT_QUERY, ...current, ...patch };

  const touchesFilter = Object.keys(patch).some((key) => key !== "page");
  if (touchesFilter && patch.page === undefined) merged.page = 1;

  const params = new URLSearchParams();

  const vendors = (merged.vendors || []).filter(Boolean);
  if (vendors.length) params.set("vendors", vendors.join(","));
  if (merged.type) params.set("type", merged.type);
  if (merged.tag) params.set("tag", merged.tag);
  if (merged.openness && merged.openness !== "all") params.set("openness", merged.openness);
  if (merged.modality) params.set("modality", merged.modality);
  if (merged.multimodal) params.set("multimodal", merged.multimodal);
  if (merged.range && merged.range !== "all") params.set("range", merged.range);
  if (merged.sort && merged.sort !== "new") params.set("sort", merged.sort);
  if (merged.q) params.set("q", merged.q);
  if (merged.page > 1) params.set("page", String(merged.page));

  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}

/** 两组厂商是否完全相同（顺序无关）。 */
export function sameVendors(a = [], b = []) {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((v) => set.has(v));
}
