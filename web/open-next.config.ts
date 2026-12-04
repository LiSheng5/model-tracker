import { defineCloudflareConfig } from "@opennextjs/cloudflare";

// 默认配置即可：站点全是动态渲染（force-dynamic），没有 ISR / 图片优化，
// 所以不需要 R2 增量缓存和 Images 绑定。
export default defineCloudflareConfig({});
