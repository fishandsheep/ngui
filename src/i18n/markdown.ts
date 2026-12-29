export const MARKDOWN_LABELS = {
  en: {
    title: "# Nginx Topology & Analysis Report",
    generated: (iso: string) => `- **Generated:** ${iso}`,
    scale: (nodes: number, edges: number, servers: number) =>
      `- **Nodes:** ${nodes} · **Edges:** ${edges} · **Servers:** ${servers}`,
    issuesSummary: (e: number, w: number, i: number) => `- **Issues:** ${e} errors, ${w} warnings, ${i} hints`,
    redacted: "- **Redacted:** hostnames, IP addresses, and credentials scrubbed",
    routeHeading: "## Route Trace",
    summary: "**Summary:**",
    confidence: "**Confidence:**",
    status: "**Status:**",
    responseHeadersHeading: "### Effective Response Headers (`add_header`)",
    droppedHeaders: "**Dropped inherited headers:**",
    limitationsHeading: "### Limitations",
    issuesHeading: "## Issues",
    noIssues: "_No issues found._",
    lineRef: (line: number) => `line ${line}`,
    fixPrefix: "_Fix:_"
  },
  zh: {
    title: "# Nginx 拓扑与分析报告",
    generated: (iso: string) => `- **生成时间：** ${iso}`,
    scale: (nodes: number, edges: number, servers: number) =>
      `- **拓扑规模：** ${nodes} 节点 · ${edges} 边 · ${servers} server`,
    issuesSummary: (e: number, w: number, i: number) => `- **配置问题：** ${e} 错误 · ${w} 警告 · ${i} 提示`,
    redacted: "- **脱敏状态：** 已脱敏主机名、IP 与凭据",
    routeHeading: "## 路由追踪",
    summary: "**摘要：**",
    confidence: "**置信度：**",
    status: "**状态码：**",
    responseHeadersHeading: "### 生效响应头（add_header）",
    droppedHeaders: "**被覆盖丢失的继承响应头：**",
    limitationsHeading: "### 静态分析局限",
    issuesHeading: "## 配置问题",
    noIssues: "_未发现问题。_",
    lineRef: (line: number) => `第 ${line} 行`,
    fixPrefix: "_建议：_"
  }
} as const;
