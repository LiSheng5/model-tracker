"use client";

import { useState } from "react";

/**
 * 筛选面板外壳。
 *
 * 桌面端：开关按钮隐藏（CSS），面板始终展开，和原来一样。
 * 手机端：默认折叠成一个「筛选条件」按钮，点开才显示表单 ——
 * 否则 5 组筛选 + 搜索框会占掉整个首屏，模型列表要滑很久才看得到。
 * 有筛选条件时由服务端传 defaultOpen，避免展开状态水合时闪一下。
 */
export default function FilterDisclosure({ defaultOpen = false, activeCount = 0, children }) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <div className={`filter-shell${open ? " is-open" : ""}`}>
      <button
        type="button"
        className="filter-toggle"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="filter-toggle-title">筛选条件</span>
        <span className="filter-toggle-meta">
          {activeCount > 0 ? `已选 ${activeCount} 项` : "时间 / 权重 / 模态 / 排序"}
        </span>
        <span className="filter-toggle-caret" aria-hidden="true">
          ▾
        </span>
      </button>
      <div className="filter-body">{children}</div>
    </div>
  );
}
