import fs from "node:fs";
import path from "node:path";

// 打包内联一份模型目录快照。
// Cloudflare Workers（workerd）里没有可用的文件系统，运行时读不到 data/ 下的文件，
// 所以生产环境读不到磁盘时退回到这份快照 —— 数据每 4 小时由 Actions 提交，
// 提交后 Cloudflare 会重新构建，快照随之更新。
// 这个文件由 scripts/sync-data.mjs 从仓库根的 data/ 复制而来（predev / prebuild 都会跑）。
import modelsSnapshot from "../data/models.json";

/**
 * 数据目录解析。
 *
 * 本地开发读仓库根的 `../data`（唯一数据源，本地审核页直接写它）。
 * 生产构建前 `scripts/sync-data.mjs` 会把 `../data` 复制到 `web/data`，
 * 因为 Cloudflare / Vercel 的运行时没有仓库根目录的文件系统。
 * 也可以用 MODEL_TRACKER_DATA_DIR 显式指定。
 */
function resolveDataDir() {
  const candidates = [
    process.env.MODEL_TRACKER_DATA_DIR,
    path.join(process.cwd(), "..", "data"),
    path.join(process.cwd(), "data"),
  ].filter(Boolean);

  for (const dir of candidates) {
    try {
      if (fs.statSync(dir).isDirectory()) return dir;
    } catch {
      // 试下一个
    }
  }
  return candidates[0];
}

const DATA_DIR = resolveDataDir();

/** 某个数据文件的绝对路径（本地审核接口写文件时用）。 */
export function dataPath(name) {
  return path.join(DATA_DIR, name);
}

/**
 * JSON 读取缓存，按 mtime + size 失效。
 *
 * 一次首页请求要读 4 次 models.json（筛选 / 厂商 / 类型 / 统计各一次），
 * 465 KB 每次解析约 5.6 ms —— 不缓存就是白烧 20 ms 和 4 份内存。
 * 用文件指纹而不是定时失效：本地审核页写完 releases.json 立刻能读到新值。
 */
const jsonCache = new Map();

function readJson(name, fallback) {
  const file = dataPath(name);
  try {
    const stat = fs.statSync(file);
    const hit = jsonCache.get(name);
    if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) return hit.value;

    const value = JSON.parse(fs.readFileSync(file, "utf-8"));
    jsonCache.set(name, { mtimeMs: stat.mtimeMs, size: stat.size, value });
    return value;
  } catch {
    return fallback;
  }
}

/** 数据文件指纹，供 API 路由拼 ETag 用。 */
export function dataStat(name) {
  try {
    const stat = fs.statSync(dataPath(name));
    return { mtimeMs: stat.mtimeMs, size: stat.size };
  } catch {
    return null;
  }
}

export function dataFingerprint(name) {
  const stat = dataStat(name);
  if (stat) return `${Math.round(stat.mtimeMs)}-${stat.size}`;
  // 读不到磁盘（Cloudflare）时用快照内容的哈希，否则 ETag 永远不变、CDN 会一直回 304
  if (name === "models.json") return snapshotFingerprint();
  return "missing";
}

/** 快照指纹：FNV-1a，够用来区分两次构建的数据。 */
function snapshotFingerprint() {
  if (cachedSnapshotFp) return cachedSnapshotFp;
  const text = JSON.stringify(modelsSnapshot);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  cachedSnapshotFp = `snapshot-${hash.toString(16)}-${text.length}`;
  return cachedSnapshotFp;
}

let cachedSnapshotFp = null;


// ---------------------------------------------------------------- 分类

// 发布事件的内容分类（agent.py 的判定结果）。
// 只给本地审核页用 —— 站点对外只展示 OpenRouter 的结构化目录，
// 博客 / RSS 抓取的数据质量还在验证，暂不对外露出。
export const CATEGORIES = {
  model_release: { label: "模型发布", primary: true },
  api_change: { label: "API / 定价", primary: false },
  research: { label: "研究 / 评测", primary: false },
  company_news: { label: "公司新闻", primary: false },
  tool_release: { label: "工具发版", primary: false },
};

// 模型类型（taxonomy.py 的判定结果）。
// 顺序即展示顺序 —— 宽泛的在前，稀有的在后。
//
// 一个模型可以有多个类型：GPT-5-image 输出 text+image，
// 既是图像生成也是语言模型，在两个分类下都会出现。
export const MODEL_TYPES = [
  { key: "llm", label: "大语言模型", short: "LLM", desc: "输出文本。含代码、推理、翻译等专用变体。" },
  { key: "image_gen", label: "图像生成", short: "图像", desc: "输出图像。含图像编辑。" },
  { key: "video_gen", label: "视频生成", short: "视频", desc: "输出视频。" },
  { key: "speech", label: "语音与音频", short: "语音", desc: "TTS、ASR、音频对话、音乐生成。" },
  { key: "world_model", label: "世界模型", short: "世界", desc: "模拟环境与物理规律，用于生成式交互与仿真。" },
  { key: "robotics", label: "机器人模型", short: "机器人", desc: "具身智能、机械臂控制、灵巧操作。" },
  { key: "embedding", label: "向量与检索", short: "向量", desc: "Embedding、rerank、检索专用。" },
  { key: "other", label: "其他专用", short: "其他", desc: "定理证明、蛋白质设计、科学计算等。" },
];

export const MODEL_TYPE_MAP = Object.fromEntries(MODEL_TYPES.map((t) => [t.key, t]));

/** 模型标签（多选）。 */
export const MODEL_TAGS = {
  code: "代码",
  reasoning: "推理",
  math: "数学",
  translate: "翻译",
  safety: "安全护栏",
  long_context: "超长上下文",
  agentic: "Agent 工具调用",
  open_weight: "开源权重",
  realtime: "实时交互",
};

export function typeShort(key) {
  return MODEL_TYPE_MAP[key]?.short || key || "—";
}

export function tagLabel(key) {
  return MODEL_TAGS[key] || key;
}

/**
 * 模型的类型数组。兼容旧的单值 `type` 字段（taxonomy 改版前的数据）。
 * 始终返回数组，调用方不用判断。
 */
export function modelTypes(record) {
  if (Array.isArray(record?.types)) return record.types;
  if (Array.isArray(record?.model_types)) return record.model_types;
  const single = record?.type || record?.model_type;
  return single ? [single] : [];
}

/** 模型是否支持多模态输入（图/音/视频）。 */
export function isMultimodal(record) {
  return record?.multimodal === true;
}

// ---------------------------------------------------------------- 开源状态

/**
 * 权重开放状态。
 *
 * OpenRouter 只给一个布尔值 `is_open_weight`：`false` 只能说明
 * 「权重现在不可公开下载」，不等于厂商承诺闭源 —— MiniMax M4 就是
 * 还没开源而已。所以 false 一律显示「未开源」，不用「闭源」这个词。
 */
export const OPENNESS_LABEL = { open: "开源", notyet: "未开源" };

export function opennessOf(record) {
  return record?.is_open_weight === true ? "open" : "notyet";
}

// ---------------------------------------------------------------- 读数据

/** 结构化模型目录（OpenRouter）—— 站点唯一对外的数据。返回缓存数组，调用方不要原地改。 */
export function getModels() {
  // 磁盘读不到（Cloudflare）就退回打包内联的快照
  const data = readJson("models.json", null) ?? modelsSnapshot;
  return Array.isArray(data?.models) ? data.models : [];
}

/** 目录快照元数据：updated_at 是抓取/落盘时间，source 是上游 API 地址。 */
export function getCatalogMeta() {
  const data = readJson("models.json", null) ?? modelsSnapshot;
  return {
    updated_at: data?.updated_at || null,
    source: data?.source || null,
  };
}

/** 全部抓取记录（含 pending / rejected），仅供本地审核页使用。 */
export function getAllReleases() {
  const data = readJson("releases.json", []);
  return Array.isArray(data) ? data : data?.releases || [];
}

// ---------------------------------------------------------------- 时间

/**
 * 排序 / 时间范围用的毫秒时间戳，取不到返回 0。
 *
 * 注意：发布事件（releases）不该退化到 detected_at —— 那是「我们何时抓到」，
 * 不是「厂商何时发布」。否则缺日期的条目会被误判为最新、误标 NEW。
 */
function effectiveTime(record) {
  for (const value of [record.published_at, record.date, record.released]) {
    const ms = Date.parse(value || "");
    if (!Number.isNaN(ms)) return ms;
  }
  return 0;
}

export function isNew(time, days = 7) {
  // 没有有效时间戳的记录不算「新」——否则缺日期的条目会被误标 NEW
  return time > 0 && Date.now() - time <= days * 24 * 60 * 60 * 1000;
}

// ---------------------------------------------------------------- 厂商归一

function norm(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "");
}

const VENDOR_ALIASES = {
  alibabaqwen: "qwen",
  googledeepmind: "google",
  googleai: "google",
  zhipuai: "zhipu",
  moonshotai: "moonshot",
  mistralai: "mistral",
  metaai: "meta",
  baiduernie: "baidu",
  tencenthunyuan: "tencent",
  huggingfacetransformers: "huggingface",
};

export function vendorKey(name) {
  const key = norm(name);
  return VENDOR_ALIASES[key] || key;
}

// ---------------------------------------------------------------- 模型目录查询

/**
 * 结构化模型列表。
 * @param {object} opts
 * @param {string[]} opts.vendors    厂商 key 数组（多选），空 = 全部
 * @param {string}   opts.vendor     单个厂商 key（兼容旧调用）
 * @param {string}   opts.openness   all | open | notyet
 * @param {string}   opts.modality   text | image | video | audio
 * @param {string}   opts.type       模型类型（taxonomy），空 = 全部
 * @param {string}   opts.tag        模型标签（taxonomy），空 = 全部
 * @param {string}   opts.multimodal yes | no | ""（是否支持多模态输入）
 * @param {string}   opts.range      week | month | quarter | all
 * @param {string}   opts.q          搜索词
 * @param {string}   opts.sort       new | context | price
 */
export function getModelsFiltered({
  vendors = [],
  vendor = "",
  openness = "all",
  modality = "",
  type = "",
  tag = "",
  multimodal = "",
  range = "all",
  q = "",
  sort = "new",
} = {}) {
  const rangeDays = { week: 7, month: 30, quarter: 90 }[range];
  const now = Date.now();
  const needle = q.trim().toLowerCase();
  const wantedVendors = new Set(
    [...(Array.isArray(vendors) ? vendors : []), vendor].filter(Boolean).map(vendorKey)
  );

  let list = getModels()
    .filter((m) => {
      if (wantedVendors.size === 0) return true;
      return wantedVendors.has(vendorKey(m.vendor));
    })
    .filter((m) => {
      if (openness === "open") return opennessOf(m) === "open";
      if (openness === "notyet") return opennessOf(m) === "notyet";
      return true;
    })
    .filter((m) => {
      if (!modality) return true;
      return (m.input_modalities || []).includes(modality);
    })
    .filter((m) => {
      if (!type) return true;
      return modelTypes(m).includes(type);
    })
    .filter((m) => {
      if (!tag) return true;
      return (m.tags || []).includes(tag);
    })
    .filter((m) => {
      // 多模态是能力维度，不是品类 —— 独立筛选
      if (multimodal === "yes") return isMultimodal(m);
      if (multimodal === "no") return !isMultimodal(m);
      return true;
    })
    .filter((m) => {
      if (!needle) return true;
      const hay = `${m.name || ""} ${m.vendor || ""} ${m.id || ""} ${m.description || ""}`.toLowerCase();
      return hay.includes(needle);
    })
    .map((m) => ({ model: m, time: effectiveTime(m) }))
    .filter(({ time }) => {
      if (!rangeDays) return true;
      return time > 0 && now - time <= rangeDays * 24 * 60 * 60 * 1000;
    });

  if (sort === "context") {
    list.sort((a, b) => (b.model.context_length || 0) - (a.model.context_length || 0));
  } else if (sort === "price") {
    const price = (m) => m.pricing?.input_per_mtok ?? Number.POSITIVE_INFINITY;
    list.sort((a, b) => price(a.model) - price(b.model));
  } else {
    list.sort((a, b) => b.time - a.time);
  }

  return list;
}

// ---------------------------------------------------------------- 分页

/** 目录页每页条数。337 个模型全量渲染出来是 774 KB HTML，分页后约 110 KB。 */
export const PAGE_SIZE = 50;

/**
 * 切片 + 页码信息。
 * @returns {{items: any[], page: number, pages: number, total: number, from: number, to: number}}
 */
export function paginate(list, page = 1, pageSize = PAGE_SIZE) {
  const total = list.length;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(Math.max(1, Number(page) || 1), pages);
  const from = (current - 1) * pageSize;
  return {
    items: list.slice(from, from + pageSize),
    page: current,
    pages,
    total,
    from: total === 0 ? 0 : from + 1,
    to: Math.min(from + pageSize, total),
  };
}

// ---------------------------------------------------------------- 厂商聚合


/** 厂商列表 + 各自的模型数，供筛选器使用（只统计目录，不含抓取数据）。 */
export function getVendors() {
  const counts = new Map();

  for (const m of getModels()) {
    const key = vendorKey(m.vendor);
    const entry = counts.get(key) || { key, name: m.vendor, models: 0 };
    entry.models += 1;
    counts.set(key, entry);
  }

  return [...counts.values()].sort((a, b) => b.models - a.models);
}

// ---------------------------------------------------------------- 类型统计

/**
 * 模型类型分布（只统计目录）。
 *
 * 注意：一个模型可以有多个类型（GPT-5-image 既是图像生成也是语言模型），
 * 所以各类型计数之和会大于模型总数 —— 这是有意的，筛选时按包含关系匹配。
 * 目录里为 0 的品类（世界模型、机器人）直接不展示。
 */
export function getTypeStats() {
  const byType = new Map();
  for (const t of MODEL_TYPES) {
    byType.set(t.key, { ...t, models: 0, multimodal: 0, recent: 0 });
  }

  const now = Date.now();
  for (const m of getModels()) {
    const recent = isNew(effectiveTime(m), 30);
    for (const key of modelTypes(m)) {
      const entry = byType.get(key);
      if (!entry) continue;
      entry.models += 1;
      if (isMultimodal(m)) entry.multimodal += 1;
      if (recent) entry.recent += 1;
    }
  }

  return [...byType.values()].filter((e) => e.models > 0);
}

// ---------------------------------------------------------------- 统计

/** 站点对外统计：只有目录数据。 */
export function getStats() {
  const models = getModels();
  const now = Date.now();
  const days30 = 30 * 24 * 60 * 60 * 1000;

  return {
    totalModels: models.length,
    openModels: models.filter((m) => opennessOf(m) === "open").length,
    notYetModels: models.filter((m) => opennessOf(m) === "notyet").length,
    modelsLast30d: models.filter((m) => {
      const t = effectiveTime(m);
      return t > 0 && now - t <= days30;
    }).length,
    vendors: getVendors().length,
  };
}

/** 抓取记录的审核状态统计 —— 仅本地审核页使用。 */
export function getReviewStats() {
  const all = getAllReleases();
  const byStatus = { approved: 0, rejected: 0, pending: 0 };
  for (const r of all) {
    byStatus[r.status] = (byStatus[r.status] || 0) + 1;
  }
  return { total: all.length, byStatus };
}

// ---------------------------------------------------------------- 格式化

/** 上下文长度 -> 人类可读（1050000 -> "1.05M"）。 */
export function formatContext(n) {
  if (!n || typeof n !== "number") return "—";
  if (n >= 1_000_000) {
    const m = n / 1_000_000;
    return `${Number.isInteger(m) ? m : m.toFixed(2).replace(/0$/, "")}M`;
  }
  if (n >= 1000) return `${Math.round(n / 1000)}K`;
  return String(n);
}

/** 每百万 token 价格 -> 字符串。0 显示「免费」。 */
export function formatPrice(value) {
  if (value === null || value === undefined) return "—";
  if (value === 0) return "免费";
  if (value < 0.01) return `$${value.toFixed(4)}`;
  if (value < 1) return `$${value.toFixed(2)}`;
  return `$${value.toFixed(2)}`;
}

/** 模态缩写：text+image+video -> "T·I·V"。 */
export function formatModalities(model) {
  const map = { text: "T", image: "I", video: "V", audio: "A", file: "F" };
  const ins = (model.input_modalities || []).map((m) => map[m] || m[0]?.toUpperCase());
  const outs = (model.output_modalities || []).map((m) => map[m] || m[0]?.toUpperCase());
  if (!ins.length && !outs.length) return "—";
  return `${ins.join("")}${outs.length ? `→${outs.join("")}` : ""}`;
}
