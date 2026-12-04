import { notFound } from "next/navigation";
import { CATEGORIES, getAllReleases, getReviewStats } from "../../lib/data";
import { localReviewEnabled } from "../../lib/guard";
import ReviewActions from "../../components/ReviewActions";

export const dynamic = "force-dynamic";

const STATUS_LABEL = { approved: "已批准", rejected: "已拒绝", pending: "待审" };

function decidedAt(r) {
  return r.manual?.decided_at || r.agent?.decided_at || "";
}

/**
 * 本地审核页 —— 只在 `npm run dev` 下可访问，生产构建返回 404。
 *
 * 抓取脚本（monitor.py / agent.py）照旧在跑，数据照旧写进 data/releases.json，
 * 只是这个页面不再对外公开：博客 / RSS 抓取的数据质量还在验证。
 */
export default function LocalReviewPage() {
  if (!localReviewEnabled()) notFound();

  const all = getAllReleases();
  const stats = getReviewStats();
  const pending = all
    .filter((r) => r.status === "pending")
    .sort((a, b) => (b.agent?.confidence || 0) - (a.agent?.confidence || 0));
  const decided = all
    .filter((r) => r.status !== "pending")
    .sort((a, b) => decidedAt(b).localeCompare(decidedAt(a)))
    .slice(0, 30);

  return (
    <>
      <div className="page-head">
        <h1 className="page-title">本地审核</h1>
        <p className="page-sub">
          agent 置信度低于 0.70 的条目留在这里等你判断。点按钮直接改{" "}
          <code>data/releases.json</code> 的 <code>status</code>，改完记得提交。
          这个页面只在本地开发时存在，线上不部署。
        </p>
      </div>

      <div className="statbar">
        <div className="stat">
          <div className="stat-label">待审</div>
          <div className="stat-value">{stats.byStatus.pending || 0}</div>
          <div className="stat-sub">需要你判断</div>
        </div>
        <div className="stat">
          <div className="stat-label">已批准</div>
          <div className="stat-value">{stats.byStatus.approved || 0}</div>
          <div className="stat-sub">agent 自动 + 人工</div>
        </div>
        <div className="stat">
          <div className="stat-label">已拒绝</div>
          <div className="stat-value">{stats.byStatus.rejected || 0}</div>
          <div className="stat-sub">agent 自动 + 人工</div>
        </div>
        <div className="stat">
          <div className="stat-label">抓取总数</div>
          <div className="stat-value">{stats.total}</div>
          <div className="stat-sub">不对外展示</div>
        </div>
      </div>

      <div className="page-head">
        <h2 className="page-title">待审（{pending.length}）</h2>
      </div>

      {pending.length === 0 ? (
        <p className="empty">没有待审条目，agent 全部自动处理完了。</p>
      ) : (
        <div className="timeline">
          {pending.map((r) => {
            const conf = r.agent?.confidence ?? 0;
            const confClass = conf < 0.4 ? "low" : "mid";
            return (
              <div className="pending-item" key={r.url || r.title}>
                <div className="pending-head">
                  <span className={`conf ${confClass}`}>{conf.toFixed(2)}</span>
                  <span className={`tag cat-${r.agent?.category || "company_news"}`}>
                    {CATEGORIES[r.agent?.category]?.label || r.agent?.category || "未分类"}
                  </span>
                  <span style={{ color: "var(--fg-2)", fontSize: 12 }}>{r.company}</span>
                  <span className="mono" style={{ color: "var(--fg-3)", fontSize: 12 }}>
                    {r.date || "—"}
                  </span>
                </div>
                <div className="pending-title">
                  {r.url ? (
                    <a href={r.url} target="_blank" rel="noreferrer">
                      {r.title}
                    </a>
                  ) : (
                    r.title
                  )}
                </div>
                {r.summary && <p className="tl-summary">{r.summary}</p>}
                {r.agent?.reasons?.length > 0 && (
                  <ul className="pending-reasons">
                    {r.agent.reasons.map((reason, i) => (
                      <li key={i}>{reason}</li>
                    ))}
                  </ul>
                )}
                <ReviewActions url={r.url} title={r.title} status={r.status} />
              </div>
            );
          })}
        </div>
      )}

      <div className="page-head">
        <h2 className="page-title">最近已处理（{decided.length}）</h2>
        <p className="page-sub">判错了可以退回待审。</p>
      </div>

      <div className="timeline">
        {decided.map((r) => (
          <div className="pending-item" key={r.url || r.title}>
            <div className="pending-head">
              <span className={`tag status-${r.status}`}>{STATUS_LABEL[r.status]}</span>
              <span className={`tag cat-${r.category || "company_news"}`}>
                {CATEGORIES[r.category]?.label || r.category || "未分类"}
              </span>
              <span style={{ color: "var(--fg-2)", fontSize: 12 }}>{r.company}</span>
              {r.manual && <span className="tag">人工</span>}
            </div>
            <div className="pending-title">
              {r.url ? (
                <a href={r.url} target="_blank" rel="noreferrer">
                  {r.title}
                </a>
              ) : (
                r.title
              )}
            </div>
            <ReviewActions url={r.url} title={r.title} status={r.status} />
          </div>
        ))}
      </div>
    </>
  );
}
