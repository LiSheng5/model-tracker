"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export default function CompanyPicker({
  companies,
  selectedIds = [],
  range = "month",
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState(() => new Set(selectedIds));

  const rangeQuery = range !== "month" ? `range=${range}` : "";

  const toggle = (id) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const goCompany = (id) => {
    setOpen(false);
    router.push(`/models/${id}`);
  };

  const viewSelected = () => {
    setOpen(false);
    const query = [
      `company=${[...selected].join(",")}`,
      rangeQuery,
    ]
      .filter(Boolean)
      .join("&");
    router.push(`/models?${query}`);
  };

  return (
    <>
      <button className="picker-trigger" onClick={() => setOpen(true)}>
        选择公司
      </button>

      {open && (
        <div className="picker-overlay" onClick={() => setOpen(false)}>
          <div
            className="picker-sheet"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="选择公司"
          >
            <div className="picker-top">
              <span className="title">选择公司</span>
              <button onClick={() => setSelected(new Set())}>全部</button>
            </div>

            <div className="company-grid">
              {companies.map((company) => {
                const checked = selected.has(company.id);
                return (
                  <div className="company-cell" key={company.id}>
                    <button
                      className="company-btn"
                      onClick={() => goCompany(company.id)}
                    >
                      <span className="avatar">{company.initial}</span>
                      <span>{company.name}</span>
                    </button>
                    <button
                      className={`company-check${checked ? " checked" : ""}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggle(company.id);
                      }}
                      aria-label={`${checked ? "取消选择" : "选择"} ${company.name}`}
                      aria-pressed={checked}
                    >
                      <span className="check-box">{checked ? "✓" : ""}</span>
                    </button>
                  </div>
                );
              })}
            </div>

            {selected.size > 0 && (
              <div className="picker-foot">
                <button className="view-selected" onClick={viewSelected}>
                  查看已选 {selected.size} 家
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
