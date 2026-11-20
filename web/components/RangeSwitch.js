import Link from "next/link";

const RANGES = [
  { key: "week", label: "1周" },
  { key: "month", label: "1个月" },
  { key: "all", label: "全部" },
];

export default function RangeSwitch({ range, companyIds = [] }) {
  const base = companyIds.length > 0 ? `company=${companyIds.join(",")}` : "";

  return (
    <nav className="range-switch">
      {RANGES.map(({ key, label }) => {
        const query = [base, key !== "month" ? `range=${key}` : ""]
          .filter(Boolean)
          .join("&");
        return (
          <Link
            key={key}
            href={query ? `/models?${query}` : "/models"}
            className={range === key ? "active" : ""}
          >
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
