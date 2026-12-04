#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""校验 data/*.json 的结构，防止坏数据被提交上线。

为什么需要
----------
站点直接读这些 JSON 渲染页面；monitor / catalog / agent / taxonomy 每次跑都可能
写出结构不对的文件（字段名改了、status 拼错、id 重复）。在 CI 里先拦住，
比线上渲染出空白页或 500 强得多。

用法
----
    python scripts/validate_data.py          # 有错误时退出码 1
    python scripts/validate_data.py --strict # 把警告也当错误

只做结构校验，不判断内容对错 —— 「这条发布事件是不是模型发布」是 agent 的活。
"""

import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"

VALID_STATUS = {"approved", "rejected", "pending"}
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

errors: list[str] = []
warnings: list[str] = []


def fail(msg: str) -> None:
    errors.append(msg)


def warn(msg: str) -> None:
    warnings.append(msg)


def load(name: str):
    path = DATA / name
    if not path.exists():
        fail(f"{name} 不存在")
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        fail(f"{name} 不是合法 JSON：{exc}")
        return None


def check_models() -> int:
    data = load("models.json")
    if data is None:
        return 0
    models = data.get("models") if isinstance(data, dict) else None
    if not isinstance(models, list):
        fail("models.json 缺少 models 数组（顶层应为 {models: [...]}）")
        return 0
    if not models:
        fail("models.json 的 models 数组是空的")
        return 0

    seen: set[str] = set()
    for i, model in enumerate(models):
        if not isinstance(model, dict):
            fail(f"models[{i}] 不是对象")
            continue

        mid = model.get("id")
        if not isinstance(mid, str) or not mid:
            fail(f"models[{i}] 缺少 id")
        elif mid in seen:
            fail(f"models[{i}] id 重复：{mid}")
        else:
            seen.add(mid)

        label = mid or f"#{i}"

        if not isinstance(model.get("vendor"), str) or not model.get("vendor"):
            fail(f"models[{label}] 缺少 vendor")

        for key in ("is_open_weight",):
            if key in model and not isinstance(model[key], (bool, type(None))):
                fail(f"models[{label}].{key} 应为布尔值或 null，实际是 {type(model[key]).__name__}")

        for key in ("types", "tags", "input_modalities", "output_modalities"):
            if key in model and not isinstance(model[key], list):
                fail(f"models[{label}].{key} 应为数组")

        released = model.get("released")
        if released is not None and not DATE_RE.match(str(released)):
            warn(f"models[{label}].released 不是 YYYY-MM-DD：{released!r}")

        pricing = model.get("pricing")
        if pricing is not None and not isinstance(pricing, dict):
            fail(f"models[{label}].pricing 应为对象")

    return len(models)


def check_releases() -> int:
    data = load("releases.json")
    if data is None:
        return 0
    if not isinstance(data, list):
        fail("releases.json 顶层应为数组")
        return 0

    seen: set[tuple[str, str]] = set()
    for i, record in enumerate(data):
        if not isinstance(record, dict):
            fail(f"releases[{i}] 不是对象")
            continue

        title = record.get("title")
        if not title:
            fail(f"releases[{i}] 缺少 title")

        status = record.get("status")
        if status not in VALID_STATUS:
            fail(f"releases[{i}] status 非法：{status!r}（应为 {sorted(VALID_STATUS)}）")

        key = (record.get("url") or "", title or "")
        if key in seen:
            fail(f"releases[{i}] 与前面某条重复：{key[1][:40]}")
        else:
            seen.add(key)

        agent = record.get("agent")
        if isinstance(agent, dict) and "confidence" in agent:
            conf = agent["confidence"]
            if not isinstance(conf, (int, float)) or not 0 <= conf <= 1:
                fail(f"releases[{i}].agent.confidence 应为 0-1 的数字：{conf!r}")

        date = record.get("date")
        if date is not None and not DATE_RE.match(str(date)):
            warn(f"releases[{i}].date 不是 YYYY-MM-DD：{date!r}")

    return len(data)


def check_state() -> None:
    data = load("state.json")
    if data is None:
        return
    if not isinstance(data, dict):
        fail("state.json 顶层应为对象")
        return
    if not isinstance(data.get("sources"), dict):
        warn("state.json 缺少 sources 对象（首次运行前可能正常）")


def main() -> int:
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, ValueError):
            pass

    parser = argparse.ArgumentParser(description="校验 data/*.json 结构")
    parser.add_argument("--strict", action="store_true", help="把警告也当作错误")
    args = parser.parse_args()

    models = check_models()
    releases = check_releases()
    check_state()

    print(f"models.json   : {models} 个模型")
    print(f"releases.json : {releases} 条记录")

    for msg in warnings:
        print(f"  警告  {msg}")
    for msg in errors:
        print(f"  错误  {msg}")

    if errors:
        print(f"\n✗ {len(errors)} 个错误")
        return 1
    if warnings and args.strict:
        print(f"\n✗ strict 模式下 {len(warnings)} 个警告算错误")
        return 1
    print(f"\n✓ 数据结构正常（{len(warnings)} 个警告）")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
