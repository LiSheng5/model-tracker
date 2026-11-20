import Link from "next/link";
import ReleaseItem from "../components/ReleaseItem";
import { getTimeline } from "../lib/data";

export const dynamic = "force-dynamic";

export default function HomePage() {
  const items = getTimeline().slice(0, 20);

  return (
    <>
      <h1 className="page-title">大模型 · 最新动态</h1>
      <p className="page-sub">
        <Link href="/models">查看完整时间线 →</Link>
      </p>
      <div className="timeline">
        {items.length === 0 ? (
          <p className="empty">暂无已审核通过的动态。</p>
        ) : (
          items.map((item) => (
            <ReleaseItem key={item.release.url || item.release.title} item={item} />
          ))
        )}
      </div>
    </>
  );
}
