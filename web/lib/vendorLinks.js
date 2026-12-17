/**
 * 厂商官网 / 官方定价页链接。
 *
 * 数据源（OpenRouter）只给模型页链接，没有官网入口；这里按厂商维护一份官方站点，
 * 让目录里能直接跳去核对官网定价。key 是 data.js 的 vendorKey(vendor) 归一化后的值。
 *
 * pricing 只收确认能打开的官方 API 定价页；没有就留空（列表里的「官网」退回到 site）。
 * 社区上传者（TheDrummer / Sao10K / Gryphe / Cognitive Computations…）本来没有官网，
 * 不收录，调用方拿到 null 就不渲染链接。
 */
const VENDOR_LINKS = {
  openai: {
    site: "https://openai.com/",
    pricing: "https://openai.com/api/pricing/",
  },
  anthropic: {
    site: "https://www.anthropic.com/",
    pricing: "https://www.anthropic.com/pricing",
  },
  google: {
    site: "https://ai.google.dev/",
    pricing: "https://ai.google.dev/gemini-api/docs/pricing",
  },
  qwen: {
    site: "https://qwen.ai/",
    pricing: "https://help.aliyun.com/zh/model-studio/models",
  },
  zhipu: {
    site: "https://www.zhipuai.cn/",
    pricing: "https://open.bigmodel.cn/pricing",
  },
  deepseek: {
    site: "https://www.deepseek.com/",
    pricing: "https://api-docs.deepseek.com/quick_start/pricing",
  },
  meta: {
    site: "https://ai.meta.com/",
  },
  mistral: {
    site: "https://mistral.ai/",
    pricing: "https://docs.mistral.ai/inference/pricing",
  },
  xai: {
    site: "https://x.ai/",
    pricing: "https://docs.x.ai/docs/models",
  },
  minimax: {
    site: "https://www.minimax.cn/",
    pricing: "https://platform.minimax.cn/docs/pricing/overview",
  },
  moonshot: {
    site: "https://www.moonshot.cn/",
    pricing: "https://platform.kimi.com/docs/pricing/chat",
  },
  tencent: {
    site: "https://cloud.tencent.com/product/tokenhub",
    pricing: "https://cloud.tencent.com/document/product/1823/130054",
  },
  baidu: {
    site: "https://wenxin.baidu.com/",
    pricing: "https://cloud.baidu.com/doc/qianfan/index.html",
  },
  stepfun: {
    site: "https://www.stepfun.com/",
    pricing: "https://platform.stepfun.com/docs/zh/guides/pricing/intro",
  },
  bytedance: {
    site: "https://seed.bytedance.com/zh/",
    pricing: "https://docs.volcengine.com/docs/ark/model-pricing",
  },
  bytedanceseed: {
    site: "https://seed.bytedance.com/zh/",
    pricing: "https://docs.volcengine.com/docs/ark/model-pricing",
  },
  amazon: {
    site: "https://aws.amazon.com/bedrock/",
    pricing: "https://aws.amazon.com/bedrock/pricing/",
  },
  microsoft: {
    site: "https://azure.microsoft.com/en-us/products/ai-foundry",
    pricing: "https://azure.microsoft.com/en-us/pricing/details/azure-openai/",
  },
  nvidia: {
    site: "https://build.nvidia.com/",
  },
  cohere: {
    site: "https://cohere.com/",
    pricing: "https://cohere.com/pricing",
  },
  perplexity: {
    site: "https://www.perplexity.ai/",
    pricing: "https://docs.perplexity.ai/getting-started/pricing",
  },
  xiaomi: {
    site: "https://mimo.xiaomi.com/zh/",
  },
  openrouter: {
    site: "https://openrouter.ai/",
    pricing: "https://openrouter.ai/models",
  },
  inclusionai: {
    site: "https://www.inclusionai.org/",
  },
  thinkingmachines: {
    site: "https://thinkingmachines.ai/",
  },
  sakana: {
    site: "https://sakana.ai/",
  },
  upstage: {
    site: "https://www.upstage.ai/",
  },
  liquidai: {
    site: "https://www.liquid.ai/",
  },
  reka: {
    site: "https://reka.ai/",
  },
  nousresearch: {
    site: "https://nousresearch.com/",
  },
  ibm: {
    site: "https://www.ibm.com/granite",
  },
  writer: {
    site: "https://writer.com/",
  },
  fireworks: {
    site: "https://fireworks.ai/",
  },
  // 以下是目前目录里还没有、以后可能出现的大厂，先备着
  allenai: {
    site: "https://allenai.org/",
  },
  "01ai": {
    site: "https://www.01.ai/",
  },
  ai21: {
    site: "https://www.ai21.com/",
  },
  databricks: {
    site: "https://www.databricks.com/",
  },
  snowflake: {
    site: "https://www.snowflake.com/",
  },
  baichuan: {
    site: "https://www.baichuan-ai.com/",
  },
  arceeai: {
    site: "https://www.arcee.ai/",
  },
};

/** 厂商官方链接；key 需先经 data.js 的 vendorKey() 归一化。未收录返回 null。 */
export function vendorLinksOf(key) {
  return VENDOR_LINKS[key] || null;
}

/** 列表里「官网」的跳转地址：优先官方定价页（本站就是拿来比价的），没有再回官网首页。 */
export function officialHref(key) {
  const links = vendorLinksOf(key);
  if (!links) return null;
  return links.pricing || links.site;
}

/** 链接展示成短域名：去掉协议和末尾斜杠。 */
export function displayUrl(url) {
  return String(url || "")
    .replace(/^https?:\/\//, "")
    .replace(/\/$/, "");
}
