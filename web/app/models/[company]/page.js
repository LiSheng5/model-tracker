import { notFound } from "next/navigation";
import ReleaseItem from "../../../components/ReleaseItem";
import { getCompanyReleases } from "../../../lib/data";

export const dynamic = "force-dynamic";

export default async function CompanyPage({ params }) {
  const { company: companyId } = await params;
  const data = getCompanyReleases(companyId);
  if (!data) notFound();

  const { company, releases } = data;

  return (
    <>
      <div className="company-head">
        <span className="avatar">{company.initial}</span>
        <h1>{company.name}</h1>
        <a className="site-link" href={company.url} target="_blank" rel="noreferrer">
          官网 →
        </a>
      </div>
      <p className="page-sub">全部发布（{releases.length} 条）</p>

      <div className="timeline">
        {releases.length === 0 ? (
          <p className="empty">暂无已审核通过的动态。</p>
        ) : (
          releases.map((item) => (
            <ReleaseItem key={item.release.url || item.release.title} item={item} />
          ))
        )}
      </div>
    </>
  );
}
