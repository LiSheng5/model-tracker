"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { buildHref } from "../lib/query";
import { addVendorTag, suggestTagName } from "../lib/vendorTags";

/**
 * 厂商多选器。
 *
 * 勾选即刻跳转（不等「确定」按钮）—— 筛选器应该像开关一样直接。
 * 选中的组合可以「存为标签」，标签会出现在上方类型栏里（见 SavedVendorTags）。
 */
export default function VendorPicker({ vendors = [], selected = [], current = {} }) {
  const router = useRouter();
  const wrapRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const [name, setName] = useState("");
  const [saved, setSaved] = useState("");

  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const visible = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    if (!needle) return vendors;
    return vendors.filter((v) => v.name.toLowerCase().includes(needle));
  }, [vendors, filter]);

  const selectedNames = useMemo(
    () => vendors.filter((v) => selectedSet.has(v.key)).map((v) => v.name),
    [vendors, selectedSet]
  );

  // 选中项变化时，把标签名预填成厂商组合，避免每次手输
  useEffect(() => {
    setName(suggestTagName(selectedNames));
    setSaved("");
  }, [selectedNames]);

  // 点外部 / 按 Esc 收起面板
  useEffect(() => {
    if (!open) return;
    function onDocClick(e) {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
    }
    function onKey(e) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function apply(next) {
    router.push(buildHref(current, { vendors: next }));
  }

  function toggle(key) {
    apply(selectedSet.has(key) ? selected.filter((k) => k !== key) : [...selected, key]);
  }

  function saveTag() {
    const trimmed = name.trim();
    if (!trimmed || selected.length === 0) return;
    addVendorTag({ name: trimmed, vendors: [...selected] });
    setSaved(`已保存「${trimmed}」`);
  }

  const label =
    selected.length === 0
      ? "全部厂商"
      : selected.length === 1
        ? selectedNames[0] || "已选 1 家"
        : `已选 ${selected.length} 家厂商`;

  return (
    <div className="vp" ref={wrapRef}>
      <button
        type="button"
        className={`vp-btn ${selected.length ? "active" : ""}`}
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        <span className="vp-btn-label">{label}</span>
        <span className="vp-caret">▾</span>
      </button>

      {open && (
        <div className="vp-panel">
          <input
            type="search"
            className="vp-filter"
            placeholder="筛选厂商…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />

          <div className="vp-list">
            {visible.length === 0 ? (
              <div className="vp-empty">没有匹配的厂商</div>
            ) : (
              visible.map((v) => {
                const checked = selectedSet.has(v.key);
                return (
                  <button
                    type="button"
                    key={v.key}
                    className={`vp-item ${checked ? "checked" : ""}`}
                    onClick={() => toggle(v.key)}
                  >
                    <span className="vp-check">{checked ? "✓" : ""}</span>
                    <span className="vp-name">{v.name}</span>
                    <span className="vp-count">{v.models}</span>
                  </button>
                );
              })
            )}
          </div>

          <div className="vp-foot">
            <button
              type="button"
              className="vp-link"
              onClick={() => apply([])}
              disabled={selected.length === 0}
            >
              清空选择
            </button>
            <span className="vp-hint">勾选后列表立即刷新</span>
          </div>

          {selected.length > 0 && (
            <div className="vp-save">
              <input
                type="text"
                className="vp-save-input"
                value={name}
                maxLength={24}
                placeholder="标签名"
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    saveTag();
                  }
                }}
              />
              <button type="button" className="vp-save-btn" onClick={saveTag}>
                存为标签
              </button>
              {saved && <span className="vp-saved">{saved}</span>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
