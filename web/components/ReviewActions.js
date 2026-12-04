"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/**
 * 本地审核按钮：直接改 data/releases.json 里那条记录的 status。
 * 只在 dev 下可用（见 /api/local-review）。
 */
export default function ReviewActions({ url = "", title = "", status }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function decide(next) {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/local-review", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url, title, status: next }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `请求失败（${res.status}）`);
      router.refresh();
    } catch (err) {
      setError(err.message || "操作失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="review-actions">
      <button
        type="button"
        className="btn ok"
        disabled={busy || status === "approved"}
        onClick={() => decide("approved")}
      >
        批准
      </button>
      <button
        type="button"
        className="btn bad"
        disabled={busy || status === "rejected"}
        onClick={() => decide("rejected")}
      >
        拒绝
      </button>
      <button
        type="button"
        className="btn ghost"
        disabled={busy || status === "pending"}
        onClick={() => decide("pending")}
      >
        退回待审
      </button>
      {error && <span className="review-error">{error}</span>}
    </div>
  );
}
