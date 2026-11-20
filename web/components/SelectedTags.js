import Link from "next/link";

export default function SelectedTags({ selectedCompanies, range }) {
  if (selectedCompanies.length === 0) return null;

  return (
    <div className="selected-tags">
      {selectedCompanies.map((company) => {
        const rest = selectedCompanies
          .filter((c) => c.id !== company.id)
          .map((c) => c.id);
        const query = [
          rest.length > 0 ? `company=${rest.join(",")}` : "",
          range !== "month" ? `range=${range}` : "",
        ]
          .filter(Boolean)
          .join("&");
        return (
          <Link
            key={company.id}
            href={query ? `/models?${query}` : "/models"}
            className="selected-tag"
          >
            {company.name}
            <span className="x">×</span>
          </Link>
        );
      })}
    </div>
  );
}
