import Link from "next/link";
import { notFound } from "next/navigation";
import {
  MODEL_TYPE_MAP,
  OPENNESS_LABEL,
  formatContext,
  formatModalities,
  formatPrice,
  getModels,
  isMultimodal,
  modelTypes,
  opennessOf,
  tagLabel,
  vendorKey,
} from "../../../lib/data";
import { displayUrl, vendorLinksOf } from "../../../lib/vendorLinks";

export const dynamic = "force-dynamic";

export default async function ModelDetailPage({ params }) {
  const { id } = await params;
  const modelId = decodeURIComponent(id);
  const model = getModels().find((m) => m.id === modelId);

  if (!model) notFound();

  // 同厂商的其他模型
  const siblings = getModels()
    .filter((m) => vendorKey(m.vendor) === vendorKey(model.vendor) && m.id !== model.id)
    .slice(0, 8);

  const types = modelTypes(model);
  const vlinks = vendorLinksOf(vendorKey(model.vendor));
  const rows = [
    ["模型 ID", model.id],
    ["厂商", model.vendor],
    [
      "官网",
      vlinks ? (
        <a href={vlinks.site} target="_blank" rel="noreferrer">
          {displayUrl(vlinks.site)}
        </a>
      ) : (
        "—"
      ),
    ],
    ["类型", types.map((t) => MODEL_TYPE_MAP[t]?.label || t).join(" + ") || "未分类"],
    ["多模态输入", isMultimodal(model) ? "支持（图 / 音 / 视频）" : "否（纯文本）"],
    ["发布日期", model.released || "—"],
    ["上下文长度", formatContext(model.context_length)],
    ["最大输出", formatContext(model.max_output)],
    ["输入价格", `${formatPrice(model.pricing?.input_per_mtok)} / Mtok`],
    ["输出价格", `${formatPrice(model.pricing?.output_per_mtok)} / Mtok`],
    [
      "缓存读取",
      model.pricing?.cache_read_per_mtok != null
        ? `${formatPrice(model.pricing.cache_read_per_mtok)} / Mtok`
        : "—",
    ],
    ...(vlinks?.pricing
      ? [
          [
            "官方定价",
            <a href={vlinks.pricing} target="_blank" rel="noreferrer">
              {displayUrl(vlinks.pricing)}
            </a>,
          ],
        ]
      : []),
    ["模态", `${model.modality || "—"}（${formatModalities(model)}）`],
    [
      "权重",
      model.is_open_weight
        ? "开源（可公开下载）"
        : "未开源（目前不可公开下载，不代表承诺闭源）",
    ],
    ["Hugging Face", model.hugging_face_id || "—"],
    ["规范标识", model.canonical_slug || "—"],
  ];

  return (
    <div className="detail">
      <div className="detail-head">
        <h1 className="detail-title">{model.name}</h1>
        <div className="detail-id">
          {model.id} ·{" "}
          <Link href={`/?vendors=${encodeURIComponent(vendorKey(model.vendor))}`}>
            {model.vendor}
          </Link>
        </div>
        <div className="tag-row" style={{ marginTop: 10 }}>
          {types.map((t) => (
            <span key={t} className={`tag type-${t}`}>
              {MODEL_TYPE_MAP[t]?.label || t}
            </span>
          ))}
          {isMultimodal(model) && (
            <span className="tag mm" title="支持图像 / 音频 / 视频输入">
              多模态输入
            </span>
          )}
          <span className={`tag ${opennessOf(model)}`}>
            {OPENNESS_LABEL[opennessOf(model)]}
          </span>
          {(model.tags || [])
            .filter((t) => t !== "open_weight")
            .map((t) => (
              <span className="tag subtle" key={t}>
                {tagLabel(t)}
              </span>
            ))}
          {model.input_modalities?.map((m) => (
            <span className="tag" key={m}>
              {m}
            </span>
          ))}
        </div>
      </div>

      {model.description && <p className="detail-desc">{model.description}</p>}

      {/* 分类依据：规则层的优势就是可解释，出错能立刻定位是哪条规则 */}
      {model.type_reasons?.length > 0 && (
        <details className="reasons">
          <summary>分类依据（{model.type_reasons.length} 条）</summary>
          <ul>
            {model.type_reasons.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        </details>
      )}

      <dl className="kv">
        {rows.map(([key, value]) => (
          <div key={key} style={{ display: "contents" }}>
            <dt>{key}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>

      <p className="detail-note">
        价格为 OpenRouter API 标价（美元 / 百万 token），不是厂商官网价 ——
        官网的人民币价、促销价、阶梯计价可能不同，实际计费以 OpenRouter 或{" "}
        {vlinks?.pricing ? (
          <a href={vlinks.pricing} target="_blank" rel="noreferrer">
            厂商官方定价页
          </a>
        ) : (
          "厂商官网"
        )}
        为准。
      </p>

      <p style={{ marginTop: 20, fontSize: 13 }}>
        <a href={model.source_url} target="_blank" rel="noreferrer">
          在 OpenRouter 查看 →
        </a>
        {model.hugging_face_id && (
          <>
            {" · "}
            <a
              href={`https://huggingface.co/${model.hugging_face_id}`}
              target="_blank"
              rel="noreferrer"
            >
              Hugging Face 权重 →
            </a>
          </>
        )}
      </p>

      {siblings.length > 0 && (
        <>
          <div className="page-head">
            <h2 className="page-title">{model.vendor} 的其他模型</h2>
          </div>
          <div className="grid">
            {siblings.map((m) => (
              <div className="card" key={m.id}>
                <h3 className="card-title">
                  <Link href={`/models/${encodeURIComponent(m.id)}`}>{m.name}</Link>
                </h3>
                <div className="card-sub">{m.released || "—"}</div>
                <div className="card-stats">
                  <span>
                    <b>{formatContext(m.context_length)}</b> 上下文
                  </span>
                  <span>
                    <b>{formatPrice(m.pricing?.input_per_mtok)}</b> 输入
                  </span>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
