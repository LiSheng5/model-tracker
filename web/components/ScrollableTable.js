"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const EMPTY = { overflow: false, atStart: true, atEnd: false, ratio: 1, pos: 0 };

function sameView(a, b) {
  return (
    a.overflow === b.overflow &&
    a.atStart === b.atStart &&
    a.atEnd === b.atEnd &&
    Math.abs(a.ratio - b.ratio) < 0.001 &&
    Math.abs(a.pos - b.pos) < 0.001
  );
}

/**
 * 窄屏可横滑表格容器。
 *
 * 手机上一屏只看得到前几列，iOS 又默认不显示滚动条 —— 不给提示的话用户
 * 不知道右边还有内容。这里在表格上下各放一条细滑块（宽度按可见比例、
 * 位置跟随 scrollLeft），右侧加渐隐 + 箭头，滑到最右自动淡出。
 * 所有提示只在 ≤720px 且表格确实溢出时显示（见 globals.css 响应式段），
 * 桌面端有原生滚动条，不额外加东西。
 */
export default function ScrollableTable({ children }) {
  const wrapRef = useRef(null);
  const [view, setView] = useState(EMPTY);

  const measure = useCallback(() => {
    const el = wrapRef.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    if (max <= 1) {
      setView((prev) => (prev.overflow ? EMPTY : prev));
      return;
    }
    const left = Math.min(Math.max(el.scrollLeft, 0), max);
    const next = {
      overflow: true,
      atStart: left <= 1,
      atEnd: left >= max - 1,
      ratio: el.clientWidth / el.scrollWidth,
      pos: left / max,
    };
    setView((prev) => (sameView(prev, next) ? prev : next));
  }, []);

  // 内容变了（翻页 / 筛选）重新量一次；状态没变时 setView 返回原值，不会循环
  useEffect(() => {
    measure();
  });

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    el.addEventListener("scroll", measure, { passive: true });
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => {
      el.removeEventListener("scroll", measure);
      ro.disconnect();
    };
  }, [measure]);

  const { overflow, atStart, atEnd, ratio, pos } = view;

  // 滑块太短会看不清，最窄给 10%；位移按剩余轨道换算，保证到最右时刚好贴边
  const widthPct = Math.max(ratio * 100, 10);
  const thumbStyle = { width: `${widthPct}%`, left: `${pos * (100 - widthPct)}%` };

  const cls = [
    "table-shell",
    overflow ? "is-scrollable" : "",
    atStart ? "at-start" : "",
    atEnd ? "at-end" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={cls}>
      <div className="scroll-rail scroll-rail-top" aria-hidden="true">
        <span className="scroll-thumb" style={thumbStyle} />
      </div>

      <div className="table-wrap" ref={wrapRef}>
        {children}
      </div>

      <div className="scroll-rail scroll-rail-bottom" aria-hidden="true">
        <span className="scroll-thumb" style={thumbStyle} />
      </div>

      <div className="scroll-fade" aria-hidden="true">
        <span className="scroll-cue">
          <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
            <path
              d="M3.5 2 6.5 5 3.5 8"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
      </div>
    </div>
  );
}
