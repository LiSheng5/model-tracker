#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""model-tracker: 结构化模型目录抓取器（OpenRouter）。

为什么需要这一层
----------------
releases.json 存的是「文章」：标题 + 链接 + 摘要。它能告诉你「谁发了东西」，
但回答不了「这个模型上下文多大、开不开源、多少钱、什么模态」。

OpenRouter 的 /api/v1/models 是公开 API，数百个模型条目，每个都带：
    created            上架时间戳（可当发布时间用）
    context_length     上下文长度
    is_open_weight     是否开源权重
    architecture       输入/输出模态
    pricing            输入输出单价
    description        模型简介
    hugging_face_id    HF 仓库（开源模型可直达）

所以结构化模型层不需要 LLM 去抽字段 —— 直接有权威数据源。

产出 data/models.json，供前端展示与 AI 读取。

用法
----
    python catalog.py                # 抓取并更新 models.json
    python catalog.py --dry-run      # 只统计不写文件
    python catalog.py --since 2026-11-01   # 只看某日期之后新增的
"""

import argparse
import json
import os
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent
DATA_DIR = ROOT / "data"
MODELS_PATH = DATA_DIR / "models.json"

API_URL = "https://openrouter.ai/api/v1/models"
USER_AGENT = "model-tracker/1.0 (+https://github.com/model-tracker)"
TIMEOUT = 30

# OpenRouter 的 provider 前缀 -> 规范厂商名
VENDOR_MAP = {
    "openai": "OpenAI",
    "anthropic": "Anthropic",
    "google": "Google",
    "deepmind": "Google DeepMind",
    "meta-llama": "Meta",
    "mistralai": "Mistral AI",
    "mistral": "Mistral AI",
    "deepseek": "DeepSeek",
    "qwen": "Alibaba Qwen",
    "alibaba": "Alibaba Qwen",
    "z-ai": "Zhipu AI",
    "zhipu": "Zhipu AI",
    "moonshotai": "Moonshot AI",
    "moonshot": "Moonshot AI",
    "minimax": "MiniMax",
    "x-ai": "xAI",
    "xai": "xAI",
    "cohere": "Cohere",
    "perplexity": "Perplexity",
    "amazon": "Amazon",
    "microsoft": "Microsoft",
    "nvidia": "NVIDIA",
    "01-ai": "01.AI",
    "stepfun": "StepFun",
    "baichuan": "Baichuan",
    "bytedance": "ByteDance",
    "bytedance-seed": "ByteDance Seed",
    "tencent": "Tencent",
    "baidu": "Baidu",
    "ibm-granite": "IBM",
    "allenai": "AllenAI",
    "openrouter": "OpenRouter",
    "inclusionai": "InclusionAI",
    "scaledown": "ScaleDown",
    "recursive": "Recursive",
    "aion-labs": "Aion Labs",
    "ai21": "AI21",
    "nousresearch": "Nous Research",
    "thedrummer": "TheDrummer",
    "sao10k": "Sao10K",
    "tngtech": "TNG Tech",
    "morph": "Morph",
    "essentialai": "Essential AI",
    "featherless": "Featherless",
    "mancer": "Mancer",
    "neversleep": "NeverSleep",
    "pygmalionai": "PygmalionAI",
    "undi95": "Undi95",
    "cognitivecomputations": "Cognitive Computations",
    "arcee-ai": "Arcee AI",
    "agentrouter": "AgentRouter",
    "alfredpros": "AlfredPros",
    "kwaivg": "KwaiVG",
    "openglm": "OpenGLM",
    "stepfun-ai": "StepFun",
    "thinkingmachines": "Thinking Machines",
    "ricursiveai": "Ricursive",
    "recursive": "Recursive",
    "upstage": "Upstage",
    "xiaomi": "Xiaomi",
    "radixark": "RadixArk",
    "liquid": "LiquidAI",
    "kt": "KT",
    "motif-technologies": "Motif Technologies",
    "inclusionai": "InclusionAI",
    "aion-labs": "Aion Labs",
    "deepcogito": "DeepCogito",
    "eleutherai": "EleutherAI",
    "m-a-p": "M-A-P",
    "solar": "Upstage",
    "rekaai": "Reka",
    "writer": "Writer",
    "databricks": "Databricks",
    "snowflake": "Snowflake",
    "amazon-bedrock": "Amazon",
    "azure": "Microsoft",
    "vertex": "Google",
}


def vendor_of(model_id):
    """从 'z-ai/glm-5.4' 推出 'Zhipu AI'。"""
    prefix = (model_id or "").split("/")[0].lower().lstrip("~")
    if prefix in VENDOR_MAP:
        return VENDOR_MAP[prefix]
    # 未收录的：首字母大写，比原始前缀好看
    return prefix.replace("-", " ").title() if prefix else "Unknown"


# 非模型条目：路由器、聚合器、测试探针
NON_MODEL_IDS = {
    "openrouter/auto",
    "openrouter/auto-code",
    "openrouter/bodybuilder",
}

# 同一模型的不同计价/接入方式，不应重复出现在模型列表里
VARIANT_SUFFIX_RE = re.compile(
    r"\s*\((?:batch|free|extended|thinking|reasoning|nitro|online|exacto|preview)\)\s*$",
    re.I,
)
# 浮动别名（id 带 ~ 前缀，或名字以 Latest 结尾）指向不固定的具体版本
FLOATING_ALIAS_RE = re.compile(r"(?:^~|/[^/]*-latest$|\blatest\b)", re.I)


def base_name(model):
    """去掉 (batch) / (free) 等后缀，得到模型的规范展示名。"""
    name = model.get("name") or model.get("id") or ""
    name = VARIANT_SUFFIX_RE.sub("", name).strip()
    # OpenRouter 的名字常带 "Vendor: " 前缀，去掉更干净
    if ": " in name:
        name = name.split(": ", 1)[1].strip()
    return name


def is_variant(model):
    """判断是否为重复变体（batch/free 等），这些不单独展示。"""
    return bool(VARIANT_SUFFIX_RE.search(model.get("name") or ""))


def is_floating_alias(model):
    """判断是否为浮动别名（~google/gemini-x-latest）。"""
    mid = model.get("id") or ""
    return mid.startswith("~") or bool(FLOATING_ALIAS_RE.search(mid))


def is_router(model):
    return (model.get("id") or "").lower() in NON_MODEL_IDS


def price_per_mtok(raw):
    """OpenRouter 的价格是「每 token 的美元」，转成「每百万 token」更好读。"""
    try:
        value = float(raw)
    except (TypeError, ValueError):
        return None
    if value <= 0:
        return 0.0
    return round(value * 1_000_000, 4)


def normalize(raw):
    """把 OpenRouter 原始条目转成我们的 models.json 结构。"""
    model_id = raw.get("id") or ""
    arch = raw.get("architecture") or {}
    pricing = raw.get("pricing") or {}
    created = raw.get("created")

    released = None
    if isinstance(created, (int, float)) and created > 0:
        released = datetime.fromtimestamp(created, tz=timezone.utc).strftime("%Y-%m-%d")

    return {
        "id": model_id,
        "name": base_name({"name": raw.get("name"), "id": model_id}),
        "vendor": vendor_of(model_id),
        "released": released,
        "created": created,
        "context_length": raw.get("context_length"),
        "max_output": (raw.get("top_provider") or {}).get("max_completion_tokens"),
        "is_open_weight": raw.get("is_open_weight"),
        "hugging_face_id": raw.get("hugging_face_id") or None,
        "modality": arch.get("modality"),
        "input_modalities": arch.get("input_modalities") or [],
        "output_modalities": arch.get("output_modalities") or [],
        "pricing": {
            "input_per_mtok": price_per_mtok(pricing.get("prompt")),
            "output_per_mtok": price_per_mtok(pricing.get("completion")),
            "cache_read_per_mtok": price_per_mtok(pricing.get("input_cache_read")),
        },
        "description": (raw.get("description") or "").strip()[:500],
        "canonical_slug": raw.get("canonical_slug"),
        # 标记位：前端据此决定是否展示
        "is_variant": is_variant({"name": raw.get("name")}),
        "is_floating_alias": is_floating_alias({"id": model_id}),
        "is_router": is_router({"id": model_id}),
        "source": "openrouter",
        "source_url": f"https://openrouter.ai/{model_id}",
    }


def fetch():
    resp = requests.get(
        API_URL,
        headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
        timeout=TIMEOUT,
    )
    resp.raise_for_status()
    payload = resp.json()
    data = payload.get("data")
    if not isinstance(data, list):
        raise ValueError("OpenRouter 返回结构异常：缺少 data 列表")
    return data


def load_existing():
    if not MODELS_PATH.exists():
        return {"version": 1, "updated_at": None, "models": []}
    try:
        with MODELS_PATH.open("r", encoding="utf-8") as fh:
            data = json.load(fh)
    except (json.JSONDecodeError, OSError):
        return {"version": 1, "updated_at": None, "models": []}
    if not isinstance(data, dict) or not isinstance(data.get("models"), list):
        return {"version": 1, "updated_at": None, "models": []}
    return data


def save(data):
    MODELS_PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp = MODELS_PATH.with_suffix(MODELS_PATH.suffix + ".tmp")
    with tmp.open("w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
    os.replace(tmp, MODELS_PATH)


def main():
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, ValueError):
            pass

    parser = argparse.ArgumentParser(description="抓取 OpenRouter 结构化模型目录")
    parser.add_argument("--dry-run", action="store_true", help="只统计，不写文件")
    parser.add_argument("--since", metavar="YYYY-MM-DD", help="只列出该日期之后新增的模型")
    args = parser.parse_args()

    print(f"抓取 {API_URL} ...")
    try:
        raw_models = fetch()
    except Exception as exc:  # noqa: BLE001
        print(f"抓取失败: {type(exc).__name__}: {exc}", file=sys.stderr)
        return 1

    models = [normalize(m) for m in raw_models]
    models = [m for m in models if m["id"]]
    models.sort(key=lambda m: m.get("created") or 0, reverse=True)

    # 统计清洗前后的数量
    total_raw = len(models)
    routers = [m for m in models if m["is_router"]]
    variants = [m for m in models if m["is_variant"] and not m["is_router"]]
    aliases = [m for m in models if m["is_floating_alias"] and not m["is_router"]]
    # 主列表：排除路由器、变体、浮动别名
    primary = [
        m
        for m in models
        if not m["is_router"] and not m["is_variant"] and not m["is_floating_alias"]
    ]

    existing = load_existing()
    known = {m.get("id") for m in existing.get("models", [])}
    new_ids = [m["id"] for m in primary if m["id"] not in known]

    print(f"共 {total_raw} 个条目")
    print(
        f"  排除路由器 {len(routers)} / 重复变体 {len(variants)} / 浮动别名 {len(aliases)}"
    )
    print(f"  主列表 {len(primary)} 个模型，新增 {len(new_ids)} 个")

    if args.since:
        print(f"\n=== {args.since} 之后新增（已清洗）===")
        for m in primary:
            if (m.get("released") or "") >= args.since:
                open_tag = "开源" if m.get("is_open_weight") else "未开源"
                ctx = m.get("context_length")
                ctx_tag = f"{ctx // 1000}K" if isinstance(ctx, int) and ctx else "?"
                print(
                    f"  {m['released']}  {m['vendor'][:16]:17} {m['name'][:32]:33} "
                    f"{ctx_tag:>6}  {open_tag}"
                )

    from collections import Counter

    vendors = Counter(m["vendor"] for m in primary)
    print(f"\n厂商分布（前 20）：")
    for vendor, count in vendors.most_common(20):
        print(f"  {vendor[:24]:25} {count}")

    open_count = sum(1 for m in primary if m.get("is_open_weight"))
    print(f"\n开源权重 {open_count} / 未开源 {len(primary) - open_count}")

    if args.dry_run:
        print("\n（dry-run，未写入 models.json）")
        return 0

    existing["models"] = primary
    existing["excluded"] = {
        "routers": [m["id"] for m in routers],
        "variants": [m["id"] for m in variants],
        "floating_aliases": [m["id"] for m in aliases],
    }
    existing["updated_at"] = datetime.now().astimezone().isoformat(timespec="seconds")
    existing["source"] = API_URL
    save(existing)
    print(f"\n已写入 {MODELS_PATH}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
