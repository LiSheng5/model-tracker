import fs from "node:fs";
import path from "node:path";

const DATA_DIR = path.join(process.cwd(), "..", "data");

function readJson(name) {
  return JSON.parse(fs.readFileSync(path.join(DATA_DIR, name), "utf-8"));
}

export function getCompanies() {
  return readJson("companies.json");
}

function norm(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "");
}

/** release.company 可能是 id（如 "anthropic"）或展示名（如 "Anthropic"），两种都匹配。 */
function matchesCompany(release, company) {
  const key = norm(release.company);
  return key === norm(company.id) || key === norm(company.name);
}

/** 排序 / 时间范围 / NEW 标签用的毫秒时间戳，取不到返回 0。 */
function effectiveTime(release) {
  for (const value of [
    release.published_at,
    release.date,
    release.detected_at,
  ]) {
    const ms = Date.parse(value || "");
    if (!Number.isNaN(ms)) return ms;
  }
  return 0;
}

export function displayDate(release) {
  return (
    release.date ||
    (release.published_at || "").slice(0, 10) ||
    "（无日期）"
  );
}

export function getReleases() {
  return readJson("releases.json").filter((r) => r.status === "approved");
}

/** 时间线：按 published_at 从新到旧。 */
export function getTimeline({ companyIds = [], range = "all" } = {}) {
  const companies = getCompanies();
  const selected = new Set(companyIds);
  const now = Date.now();
  const rangeMs = { week: 7, month: 30 }[range];

  return getReleases()
    .map((release) => {
      const company = companies.find((c) => matchesCompany(release, c));
      return { release, company, time: effectiveTime(release) };
    })
    .filter(({ company }) => {
      if (selected.size === 0) return true;
      return company ? selected.has(company.id) : false;
    })
    .filter(({ time }) => {
      if (!rangeMs) return true;
      return time > 0 && now - time <= rangeMs * 24 * 60 * 60 * 1000;
    })
    .sort((a, b) => b.time - a.time);
}

export function getCompanyReleases(companyId) {
  const companies = getCompanies();
  const company = companies.find((c) => c.id === companyId);
  if (!company) return null;

  const releases = getReleases()
    .filter((release) => matchesCompany(release, company))
    .map((release) => ({ release, company, time: effectiveTime(release) }))
    .sort((a, b) => b.time - a.time);
  return { company, releases };
}

export function isNew(time) {
  return time > 0 && Date.now() - time <= 7 * 24 * 60 * 60 * 1000;
}
