import { getStats } from "../../lib/data";

export const dynamic = "force-dynamic";

const ENDPOINTS = [
  {
    path: "/models.json",
    desc: "全量结构化模型目录（flat 文件，直接 fetch）",
  },
  {
    path: "/llms.txt",
    desc: "AI 入口说明：有什么数据、怎么拿、字段含义",
  },
  {
    path: "/api/models",
    desc: "模型目录，支持 since / vendor / open / type / tag / modality / multimodal / q / limit / offset / format",
  },
];

export default function ApiPage() {
  const stats = getStats();

  return (
    <>
      <div className="page-head">
        <h1 className="page-title">开放数据 API</h1>
        <p className="page-sub">
          全部接口支持 CORS、无需鉴权、无需 API key。数据可自由引用，请注明来源。
        </p>
      </div>

      <div className="notice">
        <span>
          当前共 <b>{stats.totalModels}</b> 个模型、<b>{stats.vendors}</b> 家厂商。
          建议 AI agent 先读 <code>/llms.txt</code> 了解字段含义，再按需拉取。
        </span>
      </div>

      <div className="table-wrap">
        <table className="models">
          <thead>
            <tr>
              <th>端点</th>
              <th>说明</th>
            </tr>
          </thead>
          <tbody>
            {ENDPOINTS.map((e) => (
              <tr key={e.path}>
                <td>
                  <a href={e.path} className="mono">
                    {e.path}
                  </a>
                </td>
                <td style={{ color: "var(--fg-1)" }}>{e.desc}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="page-head">
        <h2 className="page-title">用法示例</h2>
      </div>

      <div className="kv" style={{ maxWidth: "100%" }}>
        <dt>增量拉取</dt>
        <dd>
          <code>curl &apos;{`/api/models?since=${new Date().toISOString().slice(0, 7)}-01`}&apos;</code>
        </dd>
        <dt>只看开源</dt>
        <dd>
          <code>curl &apos;/api/models?open=true&amp;modality=video&apos;</code>
        </dd>
        <dt>多家厂商</dt>
        <dd>
          <code>curl &apos;/api/models?vendor=openai,anthropic&apos;</code>
        </dd>
        <dt>NDJSON 流</dt>
        <dd>
          <code>curl &apos;/api/models?format=ndjson&amp;limit=500&apos;</code>
        </dd>
      </div>

      <div className="page-head">
        <h2 className="page-title">字段说明</h2>
      </div>

      <div className="kv" style={{ maxWidth: "100%" }}>
        <dt>context_length</dt>
        <dd>上下文窗口大小（token 数）</dd>
        <dt>max_output</dt>
        <dd>单次最大输出 token 数</dd>
        <dt>pricing.input_per_mtok</dt>
        <dd>输入价格，OpenRouter API 标价，美元 / 百万 token（不是厂商官网价）</dd>
        <dt>pricing.output_per_mtok</dt>
        <dd>输出价格，OpenRouter API 标价，美元 / 百万 token（不是厂商官网价）</dd>
        <dt>is_open_weight</dt>
        <dd>
          权重是否可公开下载。false 只代表「目前不可下载」，不等于厂商承诺闭源
        </dd>
        <dt>input_modalities</dt>
        <dd>支持的输入模态：text / image / video / audio / file</dd>
        <dt>types</dt>
        <dd>模型类型数组，一个模型可属多个类型</dd>
      </div>
    </>
  );
}
