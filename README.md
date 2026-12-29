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

- **请求追踪，而不是填表单。** 一个输入框接受任何形式的请求：完整 URL、`host:port/path` 或裸路径，并支持 HTTP 方法选择、自定义请求头抽屉（含 WebSocket、`X-Forwarded-Proto`、`Authorization` 一键预设）以及文件系统存在性假设切换（自动双分支 / 假设存在 / 假设不存在）。编辑配置时实时追踪保持开启，且不会覆盖你手动输入的请求。
- **带证据的逐步追踪。** 每一步都标注来源配置行，说明 server 或 location *为什么*命中，并展示后端实际收到的请求（含协议、负载均衡算法、WebSocket 升级标识、生效的 `proxy_set_header` 列表、按状态码预测的 `add_header` 响应头及继承丢失情况（支持 Nginx 1.29.3 起的 `add_header_inherit on|off|merge`），以及一键复制 `curl` 命令）。每次追踪都标注置信度（`high` / `medium` / `low`），支持点击预览 `if` 与文件系统备选分支。
- **真正的匹配引擎。** 多文件 `nginx -T` `include` 上下文解析、双栈 IPv4/IPv6 监听、location 优先级（精确 → 最长前缀（`^~` 语义）→ 逐级首个正则，含正则捕获 `$1` / `(?<name>...)`）、server_name 顺序、`try_files` 预内容阶段优先于 `fastcgi_pass`/`proxy_pass`、`${var}` 花括号变量插值、`error_page` 裸 `=` 状态码继承、独立 `allow`/`deny` 与 `limit_except`（`GET` 自动允许 `HEAD`）。
- **对 PCRE 诚实。** 仅翻译语义等价的 PCRE 语法；占有量词、原子分组、局部内联标志等浏览器无法忠实还原的构造会被报告为*未知*，绝不静默近似或当作"不匹配"。存在灾难性回溯风险的模式会被标记；Worker 超时直接返回超时追踪结果，绝不阻塞主线程。
- **60+ 配置与 Gixy 级安全检查。** 解析错误、nginx 自检报告、语义检查与安全检查（CRLF / HTTP 响应拆分、客户端可控 `proxy_pass` SSRF、`$http_host` 主机头伪造、`alias` 目录穿越、`add_header`/`proxy_set_header` 继承覆盖、不安全 CORS Origin 正则与凭据组合、`valid_referers none`、`autoindex on`、弃用 `listen ... http2`、缺少 `deny all` 的 `allow`、location 级 `if` 陷阱、`merge_slashes off`、`keepalive` 缺少 HTTP/1.1、内嵌凭据……）汇总在一个支持双语文案与建议全文搜索的列表中，并联动编辑器行号标记与画布高亮。
- **值得细读的拓扑。** React Flow 画布：L7 HTTP / L4 Stream / 未关联定义泳道、平行边自动弯曲防重叠、缩放、按节点类型着色的缩略小地图、拖拽重排、布局旋转、命中高亮搜索，以及按追踪 server 隔离的路径高亮。
- **可控的多格式导出。** 支持导出 JSON（`schemaVersion: 2`）、全画布 1:1 PNG、中英双语 Markdown 诊断报告与 Mermaid 拓扑图；提供一键脱敏主机名、IPv4/IPv6、敏感请求/响应头、`set` 密钥与 URL/Query 凭据选项，并在发现内嵌凭据时提前警告。
- **编辑器体验与无障碍。** 防 XSS 语法高亮、错误/警告行号标记、内置 `Ctrl+F` 查找栏、`nginx -T` 多文件跳转选择器、深浅双主题 WCAG 2.1 AA 对比度、快捷键弹窗（`?`）、可见状态 Toast 提示、引导教程与完整中英文双语界面。

## 快捷键

| 按键       | 动作                  |
| ---------- | --------------------- |
| `/`        | 聚焦拓扑搜索          |
| `r`        | 聚焦请求栏            |
| `f`        | 拓扑适配视图          |
| `[` / `]`  | 在配置问题之间循环    |
| `Ctrl`+`F` | 在配置编辑器中查找    |
| `?`        | 打开键盘快捷键弹窗    |
| `Esc`      | 清除选中 / 关闭弹窗等 |

## 快速开始

使用 Node 24（见 `.nvmrc`）：

```bash
npm ci
npm run dev
```

打开 Vite 打印的本地地址，通常是 <http://localhost:5173/>。

## 使用方法

1. 在运行 nginx 的机器上执行 `nginx -T`。
2. 上传输出，或粘贴到左侧编辑器。四个内置示例（反向代理、SPA + PHP、微服务、故意写错的配置）完整演示工具的端到端能力。
3. 在画布上方的请求栏中追踪请求——实时追踪会跟随你的编辑。
4. 点击问题跳转到源码行；点击节点、边线或追踪步骤查看证据。
5. 用搜索查找 server、upstream、后端或指令；拖动节点重排；需要时旋转布局。
6. 需要分享或归档时导出 JSON、PNG、双语 Markdown 报告或 Mermaid 图。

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
