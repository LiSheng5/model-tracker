#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""model-tracker: 本地审核脚本。

逐条审核 data/releases.json 中 status = "pending" 的记录：
  y = approved   n = rejected   s = 跳过（保持 pending）   q = 保存并退出

每处理一条立即原子写回文件，中途退出不丢进度。
已标记 backfill: true 的旧记录开头一次性询问是否批量 rejected。
不联网，不修改 monitor.py，不改 state.json。
"""

import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
RELEASES_PATH = ROOT / "data" / "releases.json"

STATUS_APPROVED = "approved"
STATUS_REJECTED = "rejected"
STATUS_PENDING = "pending"

BATCH_PROMPT = "检测到 {n} 条 backfill 旧记录，是否批量标记为 rejected？[y/N] > "
ITEM_PROMPT = "[y]approved  [n]rejected  [s]跳过  [q]保存并退出 > "


def setup_console():
    """Windows 控制台下统一按 UTF-8 输出，避免中文报错。"""
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, ValueError):
            pass


def load_releases():
    if not RELEASES_PATH.exists():
        print(f"找不到 {RELEASES_PATH}")
        sys.exit(1)
    try:
        with RELEASES_PATH.open("r", encoding="utf-8") as fh:
            data = json.load(fh)
    except (json.JSONDecodeError, OSError) as exc:
        print(f"读取 {RELEASES_PATH.name} 失败: {exc}")
        sys.exit(1)
    if not isinstance(data, list):
        print(f"{RELEASES_PATH.name} 格式异常：顶层应为列表")
        sys.exit(1)
    return data


def save_releases(data):
    """先写临时文件再替换，避免中途退出留下半截 JSON。"""
    tmp = RELEASES_PATH.with_suffix(RELEASES_PATH.suffix + ".tmp")
    with tmp.open("w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
    os.replace(tmp, RELEASES_PATH)


def sort_key(record):
    """published_at 从新到旧；缺失时退化到 date / detected_at，缺失多的排最后。"""
    return (
        record.get("published_at")
        or record.get("date")
        or record.get("detected_at")
        or ""
    )


def display_date(record):
    date = record.get("date") or (record.get("published_at") or "")[:10]
    return date or "（无日期）"


def show_item(record, index, total):
    summary = (record.get("summary") or "").strip() or "（无摘要）"
    print()
    print(f"─── [{index}/{total}] ──────────────────────────────")
    print(f"公司：{record.get('company') or '（未知）'}")
    print(f"标题：{record.get('title') or '（无标题）'}")
    print(f"日期：{display_date(record)}")
    print(f"摘要：{summary}")
    print(f"链接：{record.get('url') or '（无链接）'}")


def ask(prompt):
    try:
        return input(prompt).strip().lower()
    except (EOFError, KeyboardInterrupt):
        print()
        return "q"


def main():
    setup_console()
    data = load_releases()

    pending = [r for r in data if r.get("status") == STATUS_PENDING]
    pending.sort(key=sort_key, reverse=True)

    stats = {STATUS_APPROVED: 0, STATUS_REJECTED: 0, "skipped": 0}

    if not pending:
        print("没有待审核的记录（status = pending）。")
        return

    # backfill 旧记录：开头一次性确认批量 rejected，选 y 就不用逐条看
    backfill = [r for r in pending if r.get("backfill") is True]
    if backfill:
        answer = ask(BATCH_PROMPT.format(n=len(backfill)))
        if answer == "y":
            for record in backfill:
                record["status"] = STATUS_REJECTED
            save_releases(data)
            stats[STATUS_REJECTED] += len(backfill)
            print(f"已批量标记 {len(backfill)} 条 backfill 记录为 rejected。")
            pending = [r for r in pending if r.get("backfill") is not True]

    total = len(pending)
    for index, record in enumerate(pending, start=1):
        show_item(record, index, total)

        while True:
            answer = ask(ITEM_PROMPT)
            if answer == "y":
                record["status"] = STATUS_APPROVED
                stats[STATUS_APPROVED] += 1
                save_releases(data)
                print("→ 已标记 approved")
                break
            if answer == "n":
                record["status"] = STATUS_REJECTED
                stats[STATUS_REJECTED] += 1
                save_releases(data)
                print("→ 已标记 rejected")
                break
            if answer == "s":
                stats["skipped"] += 1
                print("→ 已跳过，保持 pending")
                break
            if answer == "q":
                show_stats(stats)
                return
            print("请输入 y / n / s / q")

    print("\n全部待审核记录已处理完。")
    show_stats(stats)


def show_stats(stats):
    print()
    print("─── 本次统计 ──────────────────────────────────")
    print(f"approved: {stats[STATUS_APPROVED]}")
    print(f"rejected: {stats[STATUS_REJECTED]}")
    print(f"跳过:     {stats['skipped']}")
    print("进度已保存到 data/releases.json")


if __name__ == "__main__":
    main()
