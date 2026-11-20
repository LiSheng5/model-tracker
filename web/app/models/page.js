import CompanyPicker from "../../components/CompanyPicker";
import RangeSwitch from "../../components/RangeSwitch";
import ReleaseItem from "../../components/ReleaseItem";
import SelectedTags from "../../components/SelectedTags";
import { getCompanies, getTimeline } from "../../lib/data";

export const dynamic = "force-dynamic";

const RANGES = new Set(["week", "month", "all"]);

export default async function ModelsPage({ searchParams }) {
  const sp = await searchParams;
  const range = RANGES.has(sp.range) ? sp.range : "month";

  const companies = getCompanies();
  const idSet = new Set(companies.map((c) => c.id));
  const companyIds = String(sp.company || "")
    .split(",")
    .map((s) => s.trim())
    .filter((id) => idSet.has(id));
  const selectedCompanies = companyIds.map((id) =>
    companies.find((c) => c.id === id)
  );

  const items = getTimeline({ companyIds, range });

  return (
    <>
      <h1 className="page-title">大模型时间线</h1>

      <div className="toolbar">
        <RangeSwitch range={range} companyIds={companyIds} />
        <CompanyPicker
          key={companyIds.join(",")}
          companies={companies}
          selectedIds={companyIds}
          range={range}
        />
      </div>

      <SelectedTags selectedCompanies={selectedCompanies} range={range} />

      <div className="timeline">
        {items.length === 0 ? (
          <p className="empty">该时间范围内没有动态，试试切换到「全部」。</p>
        ) : (
          items.map((item) => (
            <ReleaseItem key={item.release.url || item.release.title} item={item} />
          ))
        )}
      </div>
    </>
  );
}
