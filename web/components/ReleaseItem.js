import { displayDate, isNew } from "../lib/data";

export default function ReleaseItem({ item }) {
  const { release, company, time } = item;
  const summary = (release.summary || "").trim();

  return (
    <article className="release-item">
      <div className="release-meta">
        <span>{displayDate(release)}</span>
        <span className="dot">·</span>
        <span>{company ? company.name : release.company}</span>
        {isNew(time) && <span className="new-tag">NEW</span>}
      </div>
      <h2 className="release-title">{release.title}</h2>
      {summary && <p className="release-summary">{summary}</p>}
      {release.url && (
        <a className="release-link" href={release.url} target="_blank" rel="noreferrer">
          官网 →
        </a>
      )}
    </article>
  );
}
