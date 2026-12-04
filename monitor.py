#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""model-tracker: 检测 AI 公司是否发布了新模型的监控脚本。

流程：
  sources.yaml -> 逐个抓取 -> 与 data/state.json 对比 -> 新条目经关键词筛选后
  追加到 data/releases.json

数据源优先级：rss/atom > github_releases(官方 Releases/API) > web(网页抓取)。
单个源失败只记日志，不影响其他源。
"""

import calendar
import hashlib
import json
import logging
import re
import sys
import time
from datetime import datetime, timezone
from html import unescape
from pathlib import Path
from urllib.parse import urljoin

import feedparser
import requests
import yaml

ROOT = Path(__file__).resolve().parent
CONFIG_PATH = ROOT / "sources.yaml"
DATA_DIR = ROOT / "data"
STATE_PATH = DATA_DIR / "state.json"
RELEASES_PATH = DATA_DIR / "releases.json"
LOG_DIR = ROOT / "logs"
LOG_PATH = LOG_DIR / "monitor.log"

DEFAULT_SETTINGS = {
    "user_agent": "model-tracker/1.0",
    "request_interval_seconds": 2,
    "timeout_seconds": 15,
    "max_items_per_source": 30,
    "retries": 1,
    "keywords": ["model", "release", "launch", "introducing"],
}

TAG_RE = re.compile(r"<[^>]+>")
WS_RE = re.compile(r"\s+")
DATE_RE = re.compile(r"(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})")
HEADING_RE = re.compile(r"<(h[1-4])[^>]*>(.*?)</\1>", re.S | re.I)
ANCHOR_RE = re.compile(r'<a\s[^>]*href="([^"]+)"[^>]*>(.*?)</a>', re.S | re.I)
FEED_TYPES = {"rss", "atom", "feed", "github_releases"}

# releases.json 每条记录的固定字段
RELEASE_CATEGORY = "models"
RELEASE_STATUS = "pending"

log = logging.getLogger("model-tracker")
_last_request_at = 0.0


# ---------------------------------------------------------------- 基础设施

def setup_logging():
    """同时输出到控制台和 logs/monitor.log。"""
    LOG_DIR.mkdir(parents=True, exist_ok=True)
    fmt = logging.Formatter("%(asctime)s %(levelname)-7s %(message)s", "%Y-%m-%d %H:%M:%S")

    file_handler = logging.FileHandler(LOG_PATH, encoding="utf-8")
    file_handler.setFormatter(fmt)
    file_handler.setLevel(logging.DEBUG)

    console = logging.StreamHandler(sys.stdout)
    console.setFormatter(fmt)
    console.setLevel(logging.INFO)

    log.setLevel(logging.DEBUG)
    log.addHandler(file_handler)
    log.addHandler(console)
    log.propagate = False


def load_config():
    with CONFIG_PATH.open("r", encoding="utf-8") as fh:
        cfg = yaml.safe_load(fh) or {}
    settings = dict(DEFAULT_SETTINGS)
    settings.update(cfg.get("settings") or {})
    settings["request_interval_seconds"] = max(2.0, float(settings["request_interval_seconds"]))
    sources = cfg.get("sources") or []
    return settings, sources


def load_json(path, default):
    if not path.exists():
        return default
    try:
        with path.open("r", encoding="utf-8") as fh:
            return json.load(fh)
    except (json.JSONDecodeError, OSError) as exc:
        log.error("读取 %s 失败，按空数据继续: %s", path.name, exc)
        return default


def save_json(path, data):
    """先写临时文件再替换，避免中途退出留下半截 JSON。"""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    with tmp.open("w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
    tmp.replace(path)


def now_iso():
    return datetime.now().astimezone().isoformat(timespec="seconds")


def http_get(url, settings):
    """带 User-Agent、超时、重试和全局最小间隔的 GET。"""
    global _last_request_at
    attempts = int(settings.get("retries", 0)) + 1
    last_error = None

    for attempt in range(1, attempts + 1):
        wait = settings["request_interval_seconds"] - (time.monotonic() - _last_request_at)
        if wait > 0:
            time.sleep(wait)
        try:
            resp = requests.get(
                url,
                headers={
                    "User-Agent": settings["user_agent"],
                    "Accept": "application/rss+xml, application/atom+xml, application/xml, text/html;q=0.8, */*;q=0.5",
                },
                timeout=settings["timeout_seconds"],
            )
            resp.raise_for_status()
            return resp
        except requests.RequestException as exc:
            last_error = exc
            if attempt < attempts:
                log.warning("  请求失败（第 %d/%d 次），稍后重试: %s", attempt, attempts, url)
        finally:
            _last_request_at = time.monotonic()

    raise last_error


def response_text(resp):
    """HTML 页面统一按 UTF-8 解码，避免 charset 缺失时被当成 latin-1 出现乱码。"""
    content_type = resp.headers.get("content-type", "").lower()
    if "charset=" in content_type:
        return resp.text
    return resp.content.decode("utf-8", errors="replace")


# ---------------------------------------------------------------- 解析

def clean_text(raw, limit=None):
    if not raw:
        return ""
    text = TAG_RE.sub(" ", unescape(str(raw)))
    text = WS_RE.sub(" ", text.replace("\u200b", " ")).strip()
    if limit and len(text) > limit:
        text = text[: limit - 3].rsplit(" ", 1)[0] + "..."
    return text


def item_id(company, url, title):
    seed = f"{company}|{url}|{title}".encode("utf-8")
    return hashlib.sha1(seed).hexdigest()[:16]


def entry_date(entry):
    stamp = entry.get("published_parsed") or entry.get("updated_parsed")
    if stamp:
        try:
            return time.strftime("%Y-%m-%d", stamp)
        except (TypeError, ValueError):
            return None
    return None


def entry_published_at(entry):
    """feed 的发布时间转成 ISO 8601（UTC）；取不到返回空串。"""
    for key in ("published_parsed", "updated_parsed"):
        stamp = entry.get(key)
        if not stamp:
            continue
        try:
            moment = datetime.fromtimestamp(calendar.timegm(stamp), tz=timezone.utc)
            return moment.isoformat()
        except (TypeError, ValueError, OverflowError, OSError):
            continue
    return ""


def parse_feed(content, settings):
    parsed = feedparser.parse(content)
    items = []
    for entry in parsed.entries[: settings["max_items_per_source"]]:
        title = clean_text(entry.get("title"), 160)
        if not title:
            continue
        items.append(
            {
                "title": title,
                "url": entry.get("link") or "",
                "date": entry_date(entry),
                "published_at": entry_published_at(entry),
                "summary": clean_text(entry.get("summary") or entry.get("description"), 300),
            }
        )
    return items


def parse_web(page_url, html, settings):
    """通用网页抓取：列表页卡片（链接）与 changelog 标题（含日期上下文）。"""
    items = []
    seen_urls = set()
    consumed_titles = set()

    def add(title, href, date, summary=""):
        title = clean_text(title, 160)
        if len(title) < 6:
            return
        href = urljoin(page_url, href) if href else page_url
        if href in seen_urls:
            return
        seen_urls.add(href)
        items.append(
            {
                "title": title,
                "url": href,
                "date": date,
                "published_at": date or "",
                "summary": summary,
            }
        )

    # 1) 链接卡片：标题在 <a> 内的标题标签里，描述在同一 <a> 的其余文本里
    for match in ANCHOR_RE.finditer(html):
        href, inner = match.group(1), match.group(2)
        if href.startswith(("#", "javascript:", "mailto:")):
            continue
        heading = HEADING_RE.search(inner)
        if heading:
            title = clean_text(heading.group(2))
            summary = clean_text(HEADING_RE.sub(" ", inner), 300)
            consumed_titles.add(title)
        else:
            title = clean_text(inner, 160)
            summary = ""
            if len(title) < 20:
                continue
        add(title, href, None, summary)

    # 2) 独立标题：changelog 常见「Date: 2026-11-13」+ 条目标题的结构
    current_date = None
    for match in HEADING_RE.finditer(html):
        text = clean_text(match.group(2))
        if not text or text in consumed_titles:
            continue
        date_match = DATE_RE.search(text)
        if date_match and len(text) <= 40:
            year, month, day = date_match.groups()
            current_date = f"{int(year):04d}-{int(month):02d}-{int(day):02d}"
            continue
        link_match = re.search(r'href="([^"]+)"', match.group(2), re.I)
        add(text, link_match.group(1) if link_match else "", current_date)

    return items[: settings["max_items_per_source"]]


def fetch_source(source_type, url, settings):
    resp = http_get(url, settings)
    if source_type in FEED_TYPES:
        items = parse_feed(resp.content, settings)
        if not items and source_type != "github_releases":
            log.warning("  feed 解析不到条目，降级为网页抓取: %s", url)
            items = parse_web(resp.url, response_text(resp), settings)
        return items
    if source_type == "web":
        return parse_web(resp.url, response_text(resp), settings)
    raise ValueError(f"不支持的数据源类型: {source_type}")


# ---------------------------------------------------------------- 日期补全

DETAIL_DATE_PATTERNS = (
    re.compile(r'"datePublished"\s*:\s*"([^"]+)"', re.I),
    re.compile(r'"publishedAt"\s*:\s*"([^"]+)"', re.I),
    re.compile(r'<time[^>]*datetime="([^"]+)"', re.I),
    re.compile(r'property="article:published_time"\s+content="([^"]+)"', re.I),
    re.compile(r"\b(20\d{2}-\d{2}-\d{2})\b"),
)


def extract_detail_date(html):
    """从详情页 HTML 里找发布日期，取第一个能解析成 YYYY-MM-DD 的。"""
    for pattern in DETAIL_DATE_PATTERNS:
        for raw in pattern.findall(html):
            match = DATE_RE.search(raw)
            if match:
                year, month, day = match.groups()
                try:
                    # 校验是真实日期，避免把 2026-13-45 这类噪声当日期
                    datetime(int(year), int(month), int(day))
                except ValueError:
                    continue
                return f"{int(year):04d}-{int(month):02d}-{int(day):02d}"
    return None


def backfill_dates(releases, settings, limit=40):
    """给 date 为空的记录去详情页补日期。

    只处理前 limit 条（按 detected_at 新的优先），避免一次跑太多请求。
    返回补全条数。
    """
    targets = [r for r in releases if not r.get("date") and r.get("url")]
    targets.sort(key=lambda r: r.get("detected_at") or "", reverse=True)
    targets = targets[:limit]

    if not targets:
        return 0

    log.info("日期补全：%d 条记录缺少 date，尝试从详情页提取（上限 %d）", len(targets), limit)
    filled = 0
    for record in targets:
        url = record["url"]
        if not url.startswith(("http://", "https://")):
            continue
        try:
            resp = http_get(url, settings)
            date = extract_detail_date(response_text(resp))
        except Exception as exc:  # noqa: BLE001 单条失败不影响其他
            log.warning("  日期补全失败 %s: %s", url, type(exc).__name__)
            continue
        if date:
            record["date"] = date
            if not record.get("published_at"):
                record["published_at"] = date
            filled += 1
            log.info("  + 日期 %s <- %s", date, record.get("title", "")[:40])
    log.info("日期补全完成：%d / %d", filled, len(targets))
    return filled


def matches_keywords(text, keywords):
    lowered = text.lower()
    return any(kw.lower() in lowered for kw in keywords)


def migrate_releases(raw):
    """读取 releases.json 并补齐字段。

    - 重复记录按 (company, url) 去重，保留第一条；
    - 升级前就存在的记录（没有 backfill 字段）标记为 backfill: true；
    - 补齐 category / status / published_at。
    """
    if not isinstance(raw, list):
        log.error("releases.json 结构异常，本次按空列表处理")
        raw = []

    releases = []
    seen = set()
    for record in raw:
        if not isinstance(record, dict):
            continue
        rec = dict(record)
        key = (rec.get("company"), rec.get("url"))
        if key in seen:
            log.info("  清理重复发布记录（company+url）: %s %s", key[0], key[1])
            continue
        seen.add(key)

        if "backfill" not in rec:
            rec["backfill"] = True
        rec["category"] = rec.get("category") or RELEASE_CATEGORY
        rec["status"] = rec.get("status") or RELEASE_STATUS
        if not rec.get("published_at"):
            rec["published_at"] = rec.get("date") or ""
        releases.append(rec)
    return releases


def new_release(company, item, detected_at, backfill=False):
    """构造一条 releases.json 记录。"""
    return {
        "company": company,
        "title": item["title"],
        "date": item["date"],
        "url": item["url"],
        "summary": item["summary"],
        "category": RELEASE_CATEGORY,
        "status": RELEASE_STATUS,
        "published_at": item.get("published_at") or item.get("date") or "",
        "detected_at": detected_at,
        "backfill": backfill,
    }


# ---------------------------------------------------------------- 主流程

def monitor():
    settings, sources = load_config()
    state = load_json(STATE_PATH, {"version": 1, "updated_at": None, "sources": {}})
    state.setdefault("sources", {})
    releases = migrate_releases(load_json(RELEASES_PATH, []))

    # state.json 不存在或没有任何历史条目 -> 首次运行：只建立基线
    baseline = not state["sources"]
    if baseline:
        log.info("首次运行：state.json 无历史条目，本次只写 state.json，不写 releases.json")

    keywords = [str(k) for k in settings["keywords"]]
    stats = {"ok": 0, "failed": 0, "new_items": 0, "new_releases": 0}
    initial_release_count = len(releases)
    known_release_keys = {(r.get("company"), r.get("url")) for r in releases}
    succeeded, failed = [], []

    for source in sources:
        company = str(source.get("company") or "unknown")
        source_type = str(source.get("type") or "rss").lower()
        url = str(source.get("url") or "")
        if not url:
            log.error("[%s] 缺少 url，跳过", company)
            stats["failed"] += 1
            failed.append((company, source_type, "配置缺少 url"))
            continue

        log.info("== %s (%s) %s", company, source_type, url)
        try:
            items = fetch_source(source_type, url, settings)
        except Exception as exc:  # noqa: BLE001 单源失败不影响其他源
            reason = f"{type(exc).__name__}: {exc}"
            log.error("[%s] 抓取失败: %s", company, reason)
            stats["failed"] += 1
            failed.append((company, url, reason))
            continue

        if not items:
            log.warning("[%s] 未解析到任何条目，按失败处理", company)
            stats["failed"] += 1
            failed.append((company, url, "未解析到任何条目"))
            continue

        stats["ok"] += 1
        key = f"{company}::{source_type}::{url}"
        known = state["sources"].get(key, {}).get("items", {})

        stored = dict(known)
        new_items = []
        for item in items:
            iid = item_id(company, item["url"], item["title"])
            if iid not in stored:
                new_items.append((iid, item))
            stored[iid] = {
                "title": item["title"],
                "url": item["url"],
                "date": item["date"],
                "published_at": item.get("published_at") or "",
            }

        detected_at = now_iso()
        added = 0
        if baseline:
            log.info("  抓取 %d 条，写入基线（不产生发布记录）", len(items))
        else:
            for _iid, item in new_items:
                if not matches_keywords(f"{item['title']} {item['summary']}", keywords):
                    continue
                dedupe_key = (company, item["url"])
                if dedupe_key in known_release_keys:
                    log.info("  = [%s] releases.json 已有同公司同链接，跳过: %s", company, item["title"])
                    continue
                known_release_keys.add(dedupe_key)
                releases.append(new_release(company, item, detected_at))
                added += 1
                log.info("  + [%s] %s", company, item["title"])
            log.info("  抓取 %d 条，新增 %d 条，写入发布记录 %d 条", len(items), len(new_items), added)

        stats["new_items"] += len(new_items)
        stats["new_releases"] += added
        state["sources"][key] = {
            "company": company,
            "type": source_type,
            "url": url,
            "checked_at": detected_at,
            "items": stored,
        }
        succeeded.append((company, url, len(items), added))

        # 每个源处理完立即落盘，中途中断也不丢进度（首次运行不碰 releases.json）
        save_json(STATE_PATH, state)
        if not baseline:
            save_json(RELEASES_PATH, releases)

    state["updated_at"] = now_iso()
    save_json(STATE_PATH, state)

    # 抓取完成后给缺日期的记录补日期（web 源常解析不到列表页日期）
    if not baseline:
        filled = backfill_dates(releases, settings)
        if filled:
            stats["dates_filled"] = filled

    if not baseline:
        save_json(RELEASES_PATH, releases)

    log.info("---- 本次运行汇总 ----")
    log.info("成功源 %d 个：", len(succeeded))
    for company, url, fetched, added in succeeded:
        log.info("  [OK]   %s  %s  抓取 %d 条，新增发布 %d 条", company, url, fetched, added)
    log.info("失败源 %d 个：", len(failed))
    for company, url, reason in failed:
        log.info("  [FAIL] %s  %s  原因: %s", company, url, reason)
    log.info(
        "完成：源成功 %d / 失败 %d，新增条目 %d，新增发布记录 %d（releases.json: %d -> %d）%s",
        stats["ok"],
        stats["failed"],
        stats["new_items"],
        stats["new_releases"],
        initial_release_count,
        len(releases),
        "，本次为首次运行，仅建立基线" if baseline else "",
    )
    return 0


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    setup_logging()
    try:
        return monitor()
    except Exception:  # noqa: BLE001 顶层兜底，保证错误进日志
        log.exception("运行异常中止")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
