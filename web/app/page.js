import Link from "next/link";
import {
  OPENNESS_LABEL,
  formatContext,
  formatPrice,
  getModelsFiltered,
  getStats,
  getTypeStats,
  getVendors,
  isMultimodal,
  isNew,
  modelTypes,
  opennessOf,
  paginate,
  tagLabel,
  typeShort,
  vendorKey,
} from "../lib/data";
import { buildHref, parseQuery } from "../lib/query";
import { officialHref, vendorLinksOf } from "../lib/vendorLinks";
import VendorPicker from "../components/VendorPicker";
import SavedVendorTags from "../components/SavedVendorTags";
import FilterDisclosure from "../components/FilterDisclosure";

export const dynamic = "force-dynamic";

const RANGES = [
  { key: "week", label: "7 天" },
  { key: "month", label: "30 天" },
  { key: "quarter", label: "90 天" },
  { key: "all", label: "全部" },
];

const SORTS = [
  { key: "new", label: "最新" },
  { key: "context", label: "上下文" },
  { key: "price", label: "价格" },
];

const OPENNESS = [
  { key: "all", label: "全部" },
  { key: "open", label: "开源" },
  { key: "notyet", label: "未开源" },
];

const MODALITIES = [
  { key: "", label: "全部" },
  { key: "text", label: "文本" },
  { key: "image", label: "图像" },
  { key: "video", label: "视频" },
  { key: "audio", label: "音频" },
];

// 多模态是能力维度而非品类 —— 一个模型看了图它还是语言模型，
// 所以单独筛，不和类型混在一起。
const MULTIMODAL = [
  { key: "", label: "全部" },
  { key: "yes", label: "多模态" },
  { key: "no", label: "纯文本" },
];

/** 表单提交时要带上的当前条件（搜索框只负责 q）。 */
function hiddenInputs(current) {
  const fields = [
    ["vendors", (current.vendors || []).join(",")],
    ["type", current.type],
    ["tag", current.tag],
    ["openness", current.openness !== "all" ? current.openness : ""],
    ["modality", current.modality],
    ["multimodal", current.multimodal],
    ["range", current.range !== "all" ? current.range : ""],
    ["sort", current.sort !== "new" ? current.sort : ""],
  ];
  return fields
    .filter(([, value]) => value)
    .map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />);
}

/**
 * 筛选面板里非默认条件的数量 —— 手机端折叠时显示「已选 N 项」，>0 时默认展开。
 * 只数面板内的条件：类型 / 标签用的是面板外的类型条，点了不该把面板顶开。
 */
function activeFilterCount(current) {
  const flags = [
    current.vendors.length > 0,
    current.openness !== "all",
    Boolean(current.modality),
    Boolean(current.multimodal),
    current.range !== "all",
    current.sort !== "new",
    Boolean(current.q),
  ];
  return flags.filter(Boolean).length;
}

/** 页码条：页数少时全列，多时只留当前页附近的窗口。 */
function pageWindow(page, pages) {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  const wanted = [1, pages, page - 1, page, page + 1].filter((n) => n >= 1 && n <= pages);
  const sorted = [...new Set(wanted)].sort((a, b) => a - b);
  const out = [];
  let prev = 0;
  for (const n of sorted) {
    if (prev && n - prev > 1) out.push("gap");
    out.push(n);
    prev = n;
  }
  return out;
}

function Pager({ current, page, pages, from, to, total }) {
  if (pages <= 1) return null;
  return (
    <nav className="pager">
      <span className="pager-info">
        第 {from}–{to} 个 / 共 {total} 个
      </span>
      <div className="pager-links">
        {page > 1 && (
          <Link href={buildHref(current, { page: page - 1 })} className="pager-link">
            上一页
          </Link>
        )}
        {pageWindow(page, pages).map((n, i) =>
          n === "gap" ? (
            <span className="pager-gap" key={`gap-${i}`}>
              …
            </span>
          ) : (
            <Link
              key={n}
              href={buildHref(current, { page: n })}
              className={`pager-link ${n === page ? "active" : ""}`}
            >
              {n}
            </Link>
          )
        )}
        {page < pages && (
          <Link href={buildHref(current, { page: page + 1 })} className="pager-link">
            下一页
          </Link>
        )}
      </div>
    </nav>
  );
}


export default async function HomePage({ searchParams }) {
  const sp = await searchParams;
  const current = parseQuery(sp);

  const vendors = getVendors();
  const typeStats = getTypeStats();
  const stats = getStats();
  const { items, page, pages, total, from, to } = paginate(
    getModelsFiltered(current),
    current.page
  );
  const activeType = typeStats.find((t) => t.key === current.type);
  const counts = Object.fromEntries(vendors.map((v) => [v.key, v.models]));
  // 已选厂商保留 key，移除单个厂商时要按 key 过滤
  const selectedVendors = vendors.filter((v) => current.vendors.includes(v.key));
  const activeFilters = activeFilterCount(current);

  return (
    <>
      <div className="page-head">
        <h1 className="page-title">模型目录</h1>
        <p className="page-sub">
          {total} 个模型 · {stats.vendors} 家厂商 · 元数据与价格来自 OpenRouter API
          （美元 / 百万 token 标价），不是各厂商官网价。
        </p>
      </div>

      {/* 类型是主维度：按类型筛比按厂商筛更贴近「最近有什么新东西」的意图。
          末尾是用户自己存的厂商组合标签。 */}
      <div className="typebar">
        <Link
          href={buildHref(current, { type: "", tag: "" })}
          className={`type-chip ${!current.type ? "active" : ""}`}
        >
          <span className="type-name">全部类型</span>
          <span className="type-count">{stats.totalModels}</span>
        </Link>
        {typeStats.map((t) => (
          <Link
            key={t.key}
            href={buildHref(current, { type: t.key, tag: "" })}
            className={`type-chip ${current.type === t.key ? "active" : ""}`}
            title={t.desc}
          >
            <span className="type-name">{t.label}</span>
            <span className="type-count">{t.models}</span>
          </Link>
        ))}
        <SavedVendorTags current={current} counts={counts} />
      </div>

      {activeType && (
        <p className="type-desc">
          <strong>{activeType.label}</strong>：{activeType.desc}
          {activeType.multimodal > 0 && (
            <span className="type-desc-extra">
              其中 {activeType.multimodal} 个支持多模态输入（图 / 音 / 视频）
            </span>
          )}
          {activeType.recent > 0 && (
            <span className="type-desc-extra">近 30 天新增 {activeType.recent} 个</span>
          )}
        </p>
      )}

      {/* 手机上面板默认折叠：否则筛选区占满首屏，模型数据要滑很久才看得到。
          有筛选条件时默认展开（服务端算好传进来，避免水合闪烁）。 */}
      <FilterDisclosure defaultOpen={activeFilters > 0} activeCount={activeFilters}>
      <form className="filters" action="/" method="get">
        {hiddenInputs(current)}

        <div className="filter-group">
          <span className="filter-label">时间</span>
          <div className="seg">
            {RANGES.map((r) => (
              <Link
                key={r.key}
                href={buildHref(current, { range: r.key })}
                className={current.range === r.key ? "active" : ""}
              >
                {r.label}
              </Link>
            ))}
          </div>
        </div>

        <div className="filter-group">
          <span className="filter-label">权重</span>
          <div className="seg">
            {OPENNESS.map((o) => (
              <Link
                key={o.key}
                href={buildHref(current, { openness: o.key })}
                className={current.openness === o.key ? "active" : ""}
              >
                {o.label}
              </Link>
            ))}
          </div>
        </div>

        <div className="filter-group">
          <span className="filter-label">输入模态</span>
          <div className="seg">
            {MODALITIES.map((m) => (
              <Link
                key={m.key || "all"}
                href={buildHref(current, { modality: m.key })}
                className={current.modality === m.key ? "active" : ""}
              >
                {m.label}
              </Link>
            ))}
          </div>
        </div>

        {/* 多模态是能力维度而非品类 —— 和「输入模态」有重叠但不等同：
            输入模态筛的是「具体支持哪种」，这里筛的是「有没有多模态能力」。 */}
        <div className="filter-group">
          <span className="filter-label">能力</span>
          <div className="seg">
            {MULTIMODAL.map((m) => (
              <Link
                key={m.key || "all"}
                href={buildHref(current, { multimodal: m.key })}
                className={current.multimodal === m.key ? "active" : ""}
              >
                {m.label}
              </Link>
            ))}
          </div>
        </div>

        <div className="filter-group">
          <span className="filter-label">排序</span>
          <div className="seg">
            {SORTS.map((s) => (
              <Link
                key={s.key}
                href={buildHref(current, { sort: s.key })}
                className={current.sort === s.key ? "active" : ""}
              >
                {s.label}
              </Link>
            ))}
          </div>
        </div>

        <div className="filter-row">
          <input
            type="search"
            name="q"
            className="search"
            placeholder="搜索模型名 / 厂商 / 描述…"
            defaultValue={current.q}
          />
          <VendorPicker vendors={vendors} selected={current.vendors} current={current} />
          <button type="submit" className="btn">
            搜索
          </button>
        </div>
      </form>
      </FilterDisclosure>

      {selectedVendors.length > 0 && (
        <p className="active-vendors">
          <span className="active-vendors-label">厂商筛选：</span>
          {selectedVendors.map((v) => (
            <span key={v.key} className="vendor-chip">
              {v.name}
              <Link
                href={buildHref(current, {
                  vendors: current.vendors.filter((k) => k !== v.key),
                })}
                className="vendor-x"
                title={`移除 ${v.name}`}
                aria-label={`移除 ${v.name}`}
              >
                ×
              </Link>
            </span>
          ))}
        </p>
      )}

      {items.length === 0 ? (
        <div className="empty">
          <p>没有符合条件的模型，试试放宽筛选条件。</p>
          <p>
            <Link href="/">重置全部筛选</Link>
          </p>
        </div>
      ) : (
        <>
          <div className="table-wrap">
            <table className="models models-cards">
            <thead>
              <tr>
                <th>发布</th>
                <th>模型</th>
                <th>厂商</th>
                <th>类型</th>
                <th className="num">上下文</th>
                <th
                  className="num"
                  title="OpenRouter API 标价：美元 / 百万输入 token，不是厂商官网价"
                >
                  输入 $/Mtok
                </th>
                <th
                  className="num"
                  title="OpenRouter API 标价：美元 / 百万输出 token，不是厂商官网价"
                >
                  输出 $/Mtok
                </th>
                <th title="「未开源」= 权重目前不可公开下载，不代表厂商承诺闭源">权重</th>
                <th>链接</th>
              </tr>
            </thead>
            <tbody>
              {items.map(({ model, time }) => {
                const vlinks = vendorLinksOf(vendorKey(model.vendor));
                return (
                <tr key={model.id}>
                  <td className="col-date mono">
                    {model.released || "—"}
                    {isNew(time) && (
                      <>
                        {" "}
                        <span className="tag new">NEW</span>
                      </>
                    )}
                  </td>
                  <td className="col-model">
                    <Link
                      href={`/models/${encodeURIComponent(model.id)}`}
                      className="model-name"
                    >
                      {model.name}
                    </Link>
                    <div className="model-id">{model.id}</div>
                  </td>
                  <td className="col-vendor vendor-cell">{model.vendor}</td>
                  <td className="col-tags">
                    <div className="type-cell">
                      {modelTypes(model).map((t) => (
                        <span key={t} className={`tag type-${t}`}>
                          {typeShort(t)}
                        </span>
                      ))}
                      {isMultimodal(model) && (
                        <span
                          className="tag mm"
                          title={`输入模态：${(model.input_modalities || []).join(" / ")}`}
                        >
                          多模态
                        </span>
                      )}
                    </div>
                    {/* 能力标签最多 2 个，放第二行 —— 表格里堆太多标签会把行撑高 */}
                    {(model.tags || []).filter((t) => t !== "open_weight").length > 0 && (
                      <div className="type-cell type-cell-sub">
                        {(model.tags || [])
                          .filter((t) => t !== "open_weight")
                          .slice(0, 2)
                          .map((t) => (
                            <span key={t} className="tag subtle">
                              {tagLabel(t)}
                            </span>
                          ))}
                      </div>
                    )}
                  </td>
                  <td className="col-ctx num" data-label="上下文">
                    {formatContext(model.context_length)}
                  </td>
                  <td className="col-pin num" data-label="输入 $/Mtok">
                    {formatPrice(model.pricing?.input_per_mtok)}
                  </td>
                  <td className="col-pout num" data-label="输出 $/Mtok">
                    {formatPrice(model.pricing?.output_per_mtok)}
                  </td>
                  <td className="col-open" data-label="权重">
                    <span className={`tag ${opennessOf(model)}`}>
                      {OPENNESS_LABEL[opennessOf(model)]}
                    </span>
                  </td>
                  {/* 外链直接放在目录里，不用进详情页再找。
                      第一行 OpenRouter + 官网并排，Hugging Face 放第二行 ——
                      官网放到右边而不是另起一行，行高和原来两个链接时一样。
                      「官网」有官方定价页时直达定价页，方便核对官网价 */}
                  <td className="col-links ext-cell">
                    <div className="ext-links">
                      <div className="ext-links-row">
                        {model.source_url && (
                          <a
                            href={model.source_url}
                            className="ext-link"
                            target="_blank"
                            rel="noreferrer"
                            title={`在 OpenRouter 查看 ${model.name}`}
                          >
                            OpenRouter ↗
                          </a>
                        )}
                        {vlinks && (
                          <a
                            href={officialHref(vendorKey(model.vendor))}
                            className="ext-link"
                            target="_blank"
                            rel="noreferrer"
                            title={
                              vlinks.pricing
                                ? `${model.vendor} 官方定价页（可核对官网价格）`
                                : `${model.vendor} 官网`
                            }
                          >
                            官网 ↗
                          </a>
                        )}
                      </div>
                      {model.hugging_face_id && (
                        <a
                          href={`https://huggingface.co/${model.hugging_face_id}`}
                          className="ext-link"
                          target="_blank"
                          rel="noreferrer"
                          title={`Hugging Face 权重：${model.hugging_face_id}`}
                        >
                          Hugging Face ↗
                        </a>
                      )}
                    </div>
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
          </div>
          <Pager current={current} page={page} pages={pages} from={from} to={to} total={total} />
        </>
      )}

      <div className="notice">
        <span>
          「未开源」表示权重目前不可公开下载，不代表厂商承诺闭源 —— 有些模型只是还没放出权重。
          价格是 OpenRouter API 的美元标价（每百万 token），不是厂商官网价：官网的人民币价、促销价、阶梯计价可能不同，实际计费以 OpenRouter 或厂商官网为准。数据每 4 小时同步一次。
        </span>
      </div>
    </>
  );
}
