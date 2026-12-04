/**
 * 用户自建的「厂商组合标签」，存在浏览器本地（localStorage）。
 *
 * 为什么不放服务端：这是个人筛选习惯，不是站点数据。
 * 换浏览器 / 清缓存会丢，但不会污染仓库里的 JSON。
 */

const STORE_KEY = "mt-vendor-tags-v1";
export const TAGS_EVENT = "mt-vendor-tags-changed";

export function loadVendorTags() {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((t) => t && typeof t.name === "string" && Array.isArray(t.vendors));
  } catch {
    return [];
  }
}

export function saveVendorTags(tags) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(STORE_KEY, JSON.stringify(tags));
  window.dispatchEvent(new Event(TAGS_EVENT));
}

/** 新增一个标签；同名则覆盖。返回新的完整列表。 */
export function addVendorTag(tag) {
  const tags = loadVendorTags().filter((t) => t.name !== tag.name);
  tags.push(tag);
  saveVendorTags(tags);
  return tags;
}

export function removeVendorTag(name) {
  const tags = loadVendorTags().filter((t) => t.name !== name);
  saveVendorTags(tags);
  return tags;
}

/** 默认标签名：「OpenAI + Anthropic」，超过 3 家加「等」。 */
export function suggestTagName(names = []) {
  if (names.length === 0) return "";
  if (names.length <= 3) return names.join(" + ");
  return `${names.slice(0, 3).join(" + ")} 等 ${names.length} 家`;
}
