"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { buildHref, sameVendors } from "../lib/query";
import { TAGS_EVENT, loadVendorTags, removeVendorTag } from "../lib/vendorTags";

/**
 * 用户保存的厂商组合标签，渲染在上方类型栏里。
 *
 * 点一下就恢复那组厂商；× 删掉标签。数据在 localStorage，
 * 服务端渲染时拿不到，所以挂载后再读 —— 首次渲染返回 null。
 */
export default function SavedVendorTags({ current = {}, counts = {} }) {
  const router = useRouter();
  const [tags, setTags] = useState([]);

  useEffect(() => {
    const sync = () => setTags(loadVendorTags());
    sync();
    window.addEventListener(TAGS_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(TAGS_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  if (tags.length === 0) return null;

  return (
    <>
      <span className="typebar-sep" title="你在厂商选择器里保存的组合">
        我的标签
      </span>
      {tags.map((tag) => {
        const active = sameVendors(current.vendors || [], tag.vendors);
        const total = tag.vendors.reduce((sum, key) => sum + (counts[key] || 0), 0);
        return (
          <span key={tag.name} className={`type-chip saved ${active ? "active" : ""}`}>
            <button
              type="button"
              className="saved-apply"
              title={`${tag.vendors.length} 家厂商`}
              onClick={() =>
                router.push(buildHref(current, { vendors: active ? [] : tag.vendors }))
              }
            >
              <span className="type-name">{tag.name}</span>
              <span className="type-count">{total}</span>
            </button>
            <button
              type="button"
              className="saved-del"
              title="删除这个标签"
              aria-label={`删除标签 ${tag.name}`}
              onClick={() => removeVendorTag(tag.name)}
            >
              ×
            </button>
          </span>
        );
      })}
    </>
  );
}
