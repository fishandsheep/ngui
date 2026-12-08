# Nginx UI Topology

> 粘贴一份 nginx 配置和一个请求，看 nginx 会如何一步步路由它——全程在浏览器中完成，数据不出本机。

[English](README-en.md)

[在线体验](https://fishandsheep.github.io/ngui/) · [GitHub Issues](https://github.com/fishandsheep/ngui/issues)

![React](https://img.shields.io/badge/React-18-61dafb?logo=react&logoColor=111)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178c6?logo=typescript&logoColor=fff)
![Vite](https://img.shields.io/badge/Vite-8-646cff?logo=vite&logoColor=fff)
![Local First](https://img.shields.io/badge/Privacy-local--first-22c55e)
![License](https://img.shields.io/badge/License-Apache--2.0-blue)

Nginx UI Topology 是一个本地优先的 Web 工具，用于理解 nginx 的路由行为。粘贴或上传 `nginx -T` 输出，它会构建一张交互式拓扑：入口、server、location、upstream、变量和后端目标。再粘贴任意请求——完整的 `https://example.com/api/users?id=7`，或者只是 `/health`——它会逐阶段追踪这个请求：哪个 `server` 命中、为什么命中，哪个 `location` 胜出，rewrite 做了什么，后端最终收到的是什么。

## Beta 状态

当前版本线为 `v0.2.0-beta.1`，面向桌面端最新版 Chrome、Firefox 和 Safari。输出是针对已文档化 nginx 子集的可解释静态推断——关键语义（server_name 优先级、location 匹配、`proxy_pass` URI 规则、`try_files`、error_page、`limit_except`）均对照 nginx 1.27 源码核实——但它不是 nginx 运行时模拟器。

## 截图

### 深色模式

![Nginx UI 深色模式：反向代理配置中的请求追踪](src/image/black.png)

### 浅色模式

![Nginx UI 浅色模式：反向代理配置中的请求追踪](src/image/white.png)

## 它能做什么

- **请求追踪，而不是填表单。** 一个输入框接受任何形式的请求：完整 URL、`host:port/path` 或裸路径。工作区会预填第一条配置路由，并在你编辑时实时追踪——不需要再填 host、path、协议、端口表单。
- **带证据的逐步追踪。** 每一步都标注来源配置行，说明 server 或 location *为什么*命中，并展示后端实际收到的请求。每次追踪都标注置信度（`high` / `medium` / `low`），给出 `if` 分支和文件系统假设下的其他可能结果，并以明确的局限性说明代替猜测。
- **真正的匹配引擎。** location 优先级（精确 → 最长前缀（`^~` 语义）→ 逐级首个正则）、server_name 顺序（精确 → 前缀通配 → 后缀通配 → 正则）、前缀与带 URI 的 `proxy_pass` 替换规则、URI 改写次数上限、`error_page` 与 `return` 的交互——这些决定请求真实去向的规则都已实现。
- **对 PCRE 诚实。** 可以安全转换的 PCRE 正则会翻译为 JavaScript 语义；引擎无法求值的模式会被报告为*未知*，绝不会静默当作"不匹配"。存在灾难性回溯风险的模式会被标记。
- **约 40 项配置检查。** 解析错误与语义检查（空 upstream、TLS 缺失、重复监听、无处理器的 location、有风险的 `proxy_pass` URI 形式、内嵌凭据……）汇总在一个列表中，可按严重程度筛选。点击问题即跳转到对应行、在画布上高亮相关路由，并解释与追踪的关联。
- **值得细读的拓扑。** React Flow 画布：泳道布局、缩放、小地图、拖拽重排、布局旋转、带命中高亮的搜索，以及追踪路径之外的自动淡化。
- **可控的导出。** 画布 PNG；JSON（`schemaVersion: 2`）中源指令与当前追踪均为可选内容。写入前会扫描内嵌凭据并给出警告。
- **引导教程与双语界面。** 教程在首次访问时自动开始，可从顶栏随时重播。界面提供中英文。

## 快捷键

| 按键      | 动作                |
| --------- | ------------------- |
| `/`       | 聚焦拓扑搜索        |
| `r`       | 聚焦请求栏          |
| `f`       | 拓扑适配视图        |
| `[` / `]` | 在配置问题之间循环  |
| `?`       | 显示快捷键列表      |
| `Esc`     | 清除选中 / 关闭教程 |

## 快速开始

```bash
npm install
npm run dev
```

打开 Vite 打印的本地地址，通常是 <http://localhost:5173/>。

## 使用方法

1. 在运行 nginx 的机器上执行 `nginx -T`。
2. 上传输出，或粘贴到左侧编辑器。四个内置示例（反向代理、SPA + PHP、微服务、故意写错的配置）完整演示工具的端到端能力。
3. 在画布上方的请求栏中追踪请求——实时追踪会跟随你的编辑。
4. 点击问题跳转到源码行；点击节点、边线或追踪步骤查看证据。
5. 用搜索查找 server、upstream、后端或指令；拖动节点重排；需要时旋转布局。
6. 需要分享或归档时导出 PNG 或 JSON。

## 支持的 nginx 概念

解析器从 nginx 风格的块和指令构建轻量级 AST，引擎从常见路由原语推导路由：

- `http`、`server`、`location`、`upstream`、`stream` 和 `map`
- `listen`、`server_name` 和 upstream `server`
- `proxy_pass`、`fastcgi_pass`、`grpc_pass`、`uwsgi_pass`、`scgi_pass` 和 `memcached_pass`
- `rewrite`、`return` 和 `try_files`
- 动态目标，例如 `proxy_pass http://$backend`

Lua、njs、第三方模块和深度动态行为不会被模拟；当它们使结论不可知时，追踪会明确说明，而不是猜测。

## 与同类工具的对比

- **`curl` + `grep`：** 只能告诉你*一个*请求在*一台*运行中的机器上发生了什么。ngui 在离线状态下展示整个路由空间——包括你还没发出的请求——并逐行给出证据。
- **[Gixy](https://github.com/yzh2104/gixy)：** 优秀的静态错误配置分析。ngui 在此之上增加了请求阶段追踪、拓扑和浏览器本地工作流，两者互补；ngui 的检查列表有意覆盖了部分重叠领域。
- **[nginxconfig.io](https://www.nginxconfig.io/)：** 从答案生成配置。ngui 方向相反：解释你已经在跑的配置。

## 脚本命令

```bash
npm run dev      # Vite 开发服务器
npm run build    # 类型检查 + 生产构建（内置禁网 CSP）
npm test         # Vitest 单元测试（引擎、工作区、i18n 一致性）
npm run test:e2e # Playwright 覆盖 Chromium、Firefox、WebKit
npm run check    # 类型检查 + lint + 格式检查 + 单元测试
```

## 技术栈

React + TypeScript、Vite、React Flow、driver.js、html-to-image、Lucide 图标、Vitest、Playwright、ESLint + Prettier。

## 隐私与安全

所有解析、分析与渲染均在浏览器中完成。没有后端服务，没有遥测，配置内容不会被存储——只有主题和语言偏好会写入浏览器存储。生产构建内置严格的 Content-Security-Policy（`default-src 'none'`、`connect-src 'none'`、脚本与 worker 限 `'self'`），即使某个依赖被投毒，也无法把你的配置发往任何地方。请求追踪运行在带硬超时的 Web Worker 中，病态正则最多拖延一次追踪，不会冻结界面。

JSON 导出包含 `schemaVersion: 2`，可能包含主机名、路径和后端地址——源指令仅在显式选择后才会包含。分享前请先检查内容。

## 发布与反馈

- [变更记录](CHANGELOG.md)
- [安全报告](SECURITY.md)
- [贡献指南](CONTRIBUTING.md)
- 请通过 [GitHub Issues](https://github.com/fishandsheep/ngui/issues) 反馈问题；不要提交未脱敏的生产配置。

## 许可证

Apache-2.0。详见 [LICENSE](LICENSE)。
