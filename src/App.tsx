import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import ReactFlow, { Background, ControlButton, Controls, MiniMap, Panel, ReactFlowProvider, useReactFlow, applyNodeChanges, type Edge, type Node, type OnNodesChange } from "reactflow";
import "reactflow/dist/style.css";
import { Compass, Copy, Download, FileJson, Github, Languages, Maximize, Maximize2, Minimize, Moon, PanelLeftClose, PanelLeftOpen, Pause, Play, RefreshCcw, RefreshCw, Route, Search, Sun, Upload } from "lucide-react";
import { driver, type DriveStep, type Driver } from "driver.js";
import "driver.js/dist/driver.css";
import { toPng } from "html-to-image";
import { buildTopology, simulateRequest, suggestRequestInputs, type ConfigIssue, type IssueSeverity, type RequestSimulationInput, type RequestSimulationResult, type RequestRouteStep, type TopologyEdge, type TopologyGraph, type TopologyNode } from "./parser";
import { sampleConfig } from "./sampleConfig";
import { NginxNode } from "./components/NginxNode";
import { LaneGroup } from "./components/LaneGroup";
import { CodeEditor, type CodeEditorHandle } from "./components/CodeEditor";
import { FlowEdge } from "./components/FlowEdge";
import { toFlowElements } from "./graphLayout";
import "./styles.css";

const nodeTypes = { nginxNode: NginxNode, laneGroup: LaneGroup };
const edgeTypes = { flowEdge: FlowEdge };

type Language = "en" | "zh";
type Layout = "horizontal" | "vertical";

const severityRank: Record<IssueSeverity, number> = {
  error: 0,
  warning: 1,
  info: 2
};

const copy = {
  en: {
    switchLanguage: "Switch to Chinese",
    languageButton: "中文",
    lightTheme: "Switch to light theme",
    darkTheme: "Switch to dark theme",
    exportJson: "Export topology as JSON",
    exportPng: "Export topology as PNG",
    exportJsonShort: "JSON",
    exportPngShort: "PNG",
    copyTrace: "Copy route trace",
    copyTraceShort: "Copy",
    traceCopied: "Copied route trace",
    traceCopyFailed: "Could not copy route trace.",
    lightThemeShort: "Light",
    darkThemeShort: "Dark",
    enterFullscreen: "Enter fullscreen",
    exitFullscreen: "Exit fullscreen",
    configuration: "Nginx configuration",
    expandConfig: "Expand config panel",
    collapseConfig: "Collapse config panel",
    uploadOutput: "Upload nginx -T output",
    uploadConfig: "Upload nginx configuration",
    uploadShort: "Upload",
    loadSample: "Load sample configuration",
    sampleShort: "Sample",
    search: "Search topology",
    searchPlaceholder: "Search server, upstream, backend...",
    nodes: "nodes",
    edges: "edges",
    issues: "issues",
    issueCount: (count: number) => `${count} configuration issues`,
    topology: "Nginx routing topology",
    rotateLayout: "Rotate layout",
    showPanels: "Show side panels",
    focusWorkspace: "Fullscreen topology workspace",
    clearSelection: "Clear topology selection",
    updating: "Updating topology...",
    simulator: "Request route simulation",
    routeTrace: "Route trace",
    showAllIssues: "Show all issues",
    showRouteIssues: "Show route issues",
    routeIssues: "Route issues",
    allIssues: "All issues",
    clickTraceStep: "Inspect this route step",
    requestSuggestion: "Try a request from config",
    requestSuggestionPlaceholder: "Choose a configured route",
    host: "Host",
    hostPlaceholder: "server_name, e.g. example.com",
    path: "Path",
    scheme: "Scheme",
    port: "Port",
    simulate: "Live simulation",
    simulationOn: "Live simulation on",
    simulationOff: "Live simulation off",
    simulationResult: "Route result",
    simulationConfidence: "Static confidence",
    simulationEmpty: "Turn on live simulation to preview the likely Nginx route.",
    simulationUnavailable: "Static analysis can miss Lua, njs, and runtime variable behavior.",
    pathWillNormalize: "Paths without a leading slash are simulated as absolute paths.",
    details: "Topology details",
    detailsEmpty: "Select a node or edge to inspect source directives, line numbers, and connected flow.",
    line: "Line",
    inFile: "in",
    confidence: "Confidence",
    confidenceValue: { high: "high", medium: "medium", low: "low" },
    directives: "Directives",
    connectedFlow: "Connected flow",
    noConnections: "No connected edges.",
    flowEdge: "flow edge",
    dragEdge: "Drag the lower edge",
    resizeIssues: "Resize issues panel",
    issuePanelHint: "Review parser errors and advisory checks together.",
    jumpToLine: "Click an issue to jump to its configuration line.",
    sampleLabel: "Sample configuration",
    sampleDescription: "Built-in sample only; configuration stays in this browser session.",
    sessionLabel: "Session configuration",
    sessionDescription: "Configuration is processed locally and is not uploaded.",
    candidateRoutes: "Candidate routes",
    candidateCount: (count: number) => `${count} candidates`,
    incompleteResult: "Result is incomplete because the configuration contains parse errors.",
    source: "Source",
    tourButton: "Tour",
    siteTour: "Start the guided tour",
    tourNext: "Next",
    tourPrev: "Back",
    tourClose: "Skip tour",
    tourDone: "Done",
    tourWelcomeTitle: "Welcome to Nginx UI",
    tourWelcomeDesc: "A quick walk through the workspace: edit the configuration on the left, read the topology in the middle, and inspect details on the right.",
    tourConfigTitle: "Configuration editor",
    tourConfigDesc: "Paste or upload your nginx.conf. The topology, stats, and checks update as you type.",
    tourIssuesTitle: "Route issues",
    tourIssuesDesc: "Parser errors and advisory checks stay linked to their config lines — click one to jump straight there.",
    tourSimulatorTitle: "Request route simulation",
    tourSimulatorDesc: "Collapsed into a small pill at the top-left of the canvas. Click it to open the form, then enter a host, path, scheme, and port to simulate a request.",
    tourCanvasTitle: "Topology canvas",
    tourCanvasDesc: "Drag nodes, zoom, and navigate with the minimap. The matched route is highlighted while live simulation is on.",
    tourDetailsTitle: "Topology details",
    tourDetailsDesc: "Select a node or edge to inspect its directives, source line numbers, and connected flow.",
    tourToolbarTitle: "Toolbar",
    tourToolbarDesc: "Switch language or theme, export JSON or PNG, and copy the route trace from here.",
    shortcutsHelp: "Shortcuts: / search · R request · F fit · Esc clear · [ ] issues · ? help"
  },
  zh: {
    switchLanguage: "Switch to English",
    languageButton: "EN",
    lightTheme: "切换到浅色主题",
    darkTheme: "切换到深色主题",
    exportJson: "导出拓扑 JSON",
    exportPng: "导出拓扑 PNG",
    exportJsonShort: "JSON",
    exportPngShort: "PNG",
    copyTrace: "复制路由追踪",
    copyTraceShort: "复制",
    traceCopied: "已复制路由追踪",
    traceCopyFailed: "无法复制路由追踪。",
    lightThemeShort: "浅色",
    darkThemeShort: "深色",
    enterFullscreen: "进入全屏",
    exitFullscreen: "退出全屏",
    configuration: "Nginx 配置",
    expandConfig: "展开配置面板",
    collapseConfig: "收起配置面板",
    uploadOutput: "上传 nginx -T 输出",
    uploadConfig: "上传 Nginx 配置",
    uploadShort: "上传",
    loadSample: "载入示例配置",
    sampleShort: "示例",
    search: "搜索拓扑",
    searchPlaceholder: "搜索 server、upstream、backend...",
    nodes: "节点",
    edges: "连线",
    issues: "问题",
    issueCount: (count: number) => `${count} 个配置问题`,
    topology: "Nginx 路由拓扑",
    rotateLayout: "切换布局方向",
    showPanels: "显示两侧面板",
    focusWorkspace: "拓扑工作区全屏",
    clearSelection: "清除拓扑选择",
    updating: "正在更新拓扑...",
    simulator: "请求路由模拟",
    routeTrace: "路由追踪",
    showAllIssues: "查看全部问题",
    showRouteIssues: "只看当前路径问题",
    routeIssues: "当前路径问题",
    allIssues: "全部问题",
    clickTraceStep: "查看此路由步骤",
    requestSuggestion: "从配置选择请求",
    requestSuggestionPlaceholder: "选择可尝试的路由",
    host: "主机",
    hostPlaceholder: "server_name，例如 example.com",
    path: "路径",
    scheme: "协议",
    port: "端口",
    simulate: "实时模拟",
    simulationOn: "实时模拟已开启",
    simulationOff: "实时模拟已关闭",
    simulationResult: "路由结果",
    simulationConfidence: "静态置信度",
    simulationEmpty: "开启实时模拟后，预览可能命中的 Nginx 路由。",
    simulationUnavailable: "静态分析可能无法覆盖 Lua、njs 和运行时变量行为。",
    pathWillNormalize: "未以 / 开头的路径会按绝对路径模拟。",
    details: "拓扑详情",
    detailsEmpty: "选择节点或连线，查看来源指令、行号和关联流向。",
    line: "第",
    inFile: "文件",
    confidence: "置信度",
    confidenceValue: { high: "高", medium: "中", low: "低" },
    directives: "相关指令",
    connectedFlow: "关联流向",
    noConnections: "无关联连线。",
    flowEdge: "拓扑连线",
    dragEdge: "拖动下边界调整高度",
    resizeIssues: "调整问题面板高度",
    issuePanelHint: "统一查看解析错误与配置建议。",
    jumpToLine: "点击问题可快速跳转到对应配置行。",
    sampleLabel: "示例配置",
    sampleDescription: "仅为内置示例；配置只保存在当前浏览器会话中。",
    sessionLabel: "当前会话配置",
    sessionDescription: "配置仅在浏览器本地处理，不会上传。",
    candidateRoutes: "候选路径",
    candidateCount: (count: number) => `${count} 个候选`,
    incompleteResult: "配置存在解析错误，当前结果不完整。",
    source: "来源",
    tourButton: "导览",
    siteTour: "开始功能导览",
    tourNext: "下一步",
    tourPrev: "上一步",
    tourClose: "跳过导览",
    tourDone: "完成",
    tourWelcomeTitle: "欢迎使用 Nginx UI",
    tourWelcomeDesc: "快速了解一下工作区：左侧编辑配置，中间查看拓扑，右侧检查详情。",
    tourConfigTitle: "配置编辑器",
    tourConfigDesc: "在这里粘贴或上传 nginx.conf，拓扑、统计和检查会随输入实时更新。",
    tourIssuesTitle: "路由问题",
    tourIssuesDesc: "解析错误与配置建议都关联到对应配置行，点击问题即可跳转。",
    tourSimulatorTitle: "请求路由模拟",
    tourSimulatorDesc: "默认收起为画布左上角的小按钮，点击展开后输入主机、路径、协议和端口即可模拟一次请求。",
    tourCanvasTitle: "拓扑画布",
    tourCanvasDesc: "拖拽节点、缩放画布，用小地图快速定位；开启模拟后命中链路会点亮。",
    tourDetailsTitle: "拓扑详情",
    tourDetailsDesc: "选择节点或连线，查看对应指令、来源行号和关联流向。",
    tourToolbarTitle: "工具栏",
    tourToolbarDesc: "在这里切换语言与主题、导出 JSON / PNG、复制路由追踪。",
    shortcutsHelp: "快捷键：/ 搜索 · R 请求 · F 适配 · Esc 清除 · [ ] 问题 · ? 帮助"
  }
} as const;

type LocaleKeyMismatch = Exclude<keyof typeof copy.en, keyof typeof copy.zh> | Exclude<keyof typeof copy.zh, keyof typeof copy.en>;
const localeKeysAreComplete: LocaleKeyMismatch extends never ? true : never = true;

const issueMessages = {
  en: {
    "server.missingListen": "Server block has no explicit listen directive.",
    "server.missingServerName": "HTTP server block has no server_name directive.",
    "server.duplicateListen": "Duplicate listen directive: {value}.",
    "upstream.empty": "Upstream \"{name}\" has no backend server entries.",
    "upstream.duplicateName": "Upstream \"{name}\" is defined more than once.",
    "pass.undefinedUpstream": "{directive} references undefined upstream \"{name}\".",
    "server.containsIf": "Server block contains an if block.",
    "location.containsIf": "Location block contains an if block.",
    "location.missingTerminalRoute": "Location \"{path}\" has no recognized terminal routing directive.",
    "server.listen443WithoutSsl": "Listen directive uses port 443 without the ssl flag: {value}.",
    "server.sslMissingCertificate": "SSL-enabled server has no ssl_certificate directive.",
    "server.duplicateServerName": "Duplicate server_name on the same listen scope: {name}.",
    "upstream.duplicateBackend": "Upstream \"{name}\" repeats backend \"{target}\".",
    "location.proxyPassUriWithPrefix": "Prefix location \"{path}\" proxies to a URI target \"{target}\".",
    "location.duplicate": "Duplicate location declaration: {path}."
  },
  zh: {
    "server.missingListen": "server 块缺少显式 listen 指令。",
    "server.missingServerName": "HTTP server 块没有 server_name 指令。",
    "server.duplicateListen": "存在重复的 listen 指令：{value}。",
    "upstream.empty": "upstream “{name}” 没有任何后端 server 项。",
    "upstream.duplicateName": "upstream “{name}” 被重复定义。",
    "pass.undefinedUpstream": "{directive} 指向未定义的 upstream “{name}”。",
    "server.containsIf": "server 块中包含 if 块。",
    "location.containsIf": "location 块中包含 if 块。",
    "location.missingTerminalRoute": "location “{path}” 没有识别到终结路由指令。",
    "server.listen443WithoutSsl": "listen 指令使用 443 端口但缺少 ssl 标记：{value}。",
    "server.sslMissingCertificate": "启用 SSL 的 server 缺少 ssl_certificate 指令。",
    "server.duplicateServerName": "同一 listen 范围内重复 server_name：{name}。",
    "upstream.duplicateBackend": "upstream “{name}” 重复后端 “{target}”。",
    "location.proxyPassUriWithPrefix": "前缀 location “{path}” 转发到带 URI 的目标 “{target}”。",
    "location.duplicate": "重复的 location 声明：{path}。"
  }
} as const;

const issueSuggestions = {
  en: {
    "server.addListen": "Add an explicit listen directive to make the entry point unambiguous.",
    "server.addServerName": "Add server_name if this server should answer named hosts.",
    "server.deduplicateListen": "Keep one listen variant per socket unless duplication is intentional.",
    "upstream.addServer": "Add at least one server entry or remove the unused upstream block.",
    "upstream.renameOrMerge": "Merge duplicate upstream blocks or rename them to avoid ambiguity.",
    "pass.defineUpstream": "Define the upstream first, or point the pass directive to a direct host.",
    "server.reviewIf": "Review whether the if block can be replaced with return, map, or location routing.",
    "location.reviewIf": "Review whether the if block can be replaced with return, map, or location routing.",
    "location.addTerminalRoute": "Add proxy_pass, return, try_files, or another terminal pass directive.",
    "server.addSslFlag": "Add ssl to the listen directive, or move this server to a non-443 port.",
    "server.addSslCertificate": "Add ssl_certificate and ssl_certificate_key for this TLS server.",
    "server.deduplicateServerName": "Keep one server block per server_name and listen combination.",
    "upstream.deduplicateBackend": "Remove the duplicate backend or make the balancing intent explicit.",
    "location.reviewProxyPassUri": "Review Nginx URI replacement behavior for prefix locations.",
    "location.mergeDuplicate": "Merge the duplicated location blocks or make their match rules distinct."
  },
  zh: {
    "server.addListen": "补充显式 listen 指令，避免入口语义不明确。",
    "server.addServerName": "如果该 server 需要响应命名主机，请补充 server_name。",
    "server.deduplicateListen": "同一套接字通常保留一条 listen 即可，除非重复是刻意设计。",
    "upstream.addServer": "至少添加一个 server 子项，或移除未使用的 upstream 块。",
    "upstream.renameOrMerge": "合并重复 upstream，或改名以避免歧义。",
    "pass.defineUpstream": "先定义 upstream，或把 pass 目标改成直接主机地址。",
    "server.reviewIf": "评估是否能用 return、map 或 location 路由替代 if。",
    "location.reviewIf": "评估是否能用 return、map 或 location 路由替代 if。",
    "location.addTerminalRoute": "补充 proxy_pass、return、try_files 或其他终结路由指令。",
    "server.addSslFlag": "补充 listen ssl 标记，或把该 server 移到非 443 端口。",
    "server.addSslCertificate": "为该 TLS server 补充 ssl_certificate 和 ssl_certificate_key。",
    "server.deduplicateServerName": "同一 server_name 和 listen 组合通常只保留一个 server 块。",
    "upstream.deduplicateBackend": "移除重复后端，或显式说明负载均衡意图。",
    "location.reviewProxyPassUri": "检查前缀 location 下 Nginx URI 替换行为是否符合预期。",
    "location.mergeDuplicate": "合并重复 location，或让匹配规则明确不同。"
  }
} as const;

function Workspace() {
  const [config, setConfig] = useState(sampleConfig);
  const [query, setQuery] = useState("");
  const [theme, setTheme] = useState<"dark" | "light">(readThemePreference);
  const [language, setLanguage] = useState<Language>(readLanguagePreference);
  const [selected, setSelected] = useState<TopologyNode | TopologyEdge | null>(null);
  const [selectedId, setSelectedId] = useState<string | undefined>();
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | undefined>();
  const [configOrigin, setConfigOrigin] = useState<"sample" | "session">("sample");
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [layout, setLayout] = useState<Layout>("horizontal");
  const [statusMessage, setStatusMessage] = useState("");
  const [exportingPng, setExportingPng] = useState(false);
  const [leftPanelWidth, setLeftPanelWidth] = useState(340);
  const [canvasFocused, setCanvasFocused] = useState(false);
  const [simulationInput, setSimulationInput] = useState<RequestSimulationInput>({
    host: "",
    path: "/",
    scheme: "http",
    port: 80
  });
  const [simulationPort, setSimulationPort] = useState("80");
  const [simulationEnabled, setSimulationEnabled] = useState(false);
  const [simulatorOpen, setSimulatorOpen] = useState(false);
  const [issueScope, setIssueScope] = useState<"route" | "all">("route");
  const requestInputTouchedRef = useRef(false);
  const flowRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<CodeEditorHandle>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const requestHostRef = useRef<HTMLInputElement>(null);
  const simulatorOpenBeforeTourRef = useRef(false);
  const simulatorOpenRef = useRef(false);
  const tourRef = useRef<Driver | null>(null);
  const issueIndexRef = useRef(0);
  const resizeStartRef = useRef<{ x: number; width: number } | null>(null);
  const { fitView } = useReactFlow();
  const text = copy[language];

  const parsedConfig = useDebouncedValue(config, 180);
  const topologyQuery = useDebouncedValue(query, 120);
  const topologyUpdating = parsedConfig !== config || topologyQuery !== query;
  const graph = useMemo<TopologyGraph>(() => buildTopology(parsedConfig), [parsedConfig]);
  const simulation = useMemo<RequestSimulationResult>(
    () => simulationEnabled
      ? simulateRequest(graph.routing, graph.edges, simulationInput, graph.nodes)
      : inactiveSimulation(text.simulationEmpty),
    [graph, simulationEnabled, simulationInput, text.simulationEmpty]
  );
  const elements = useMemo(
    () => toFlowElements(graph, topologyQuery, selectedId, layout, { nodeIds: simulation.nodeIds, edgeIds: [...simulation.edgeIds, ...(selectedEdgeId ? [selectedEdgeId] : [])], active: simulationEnabled || Boolean(selectedEdgeId) }),
    [graph, topologyQuery, selectedId, selectedEdgeId, layout, simulation, simulationEnabled]
  );
  const [flowNodes, setFlowNodes] = useState<Node[]>([]);
  const onNodesChange: OnNodesChange = useCallback((changes) => {
    setFlowNodes(nds => applyNodeChanges(changes, nds));
  }, []);
  const structureKeyRef = useRef("");

  useEffect(() => {
    const key = graph.nodes.map(n => n.id).join(",") + layout;
    if (key !== structureKeyRef.current) {
      structureKeyRef.current = key;
      setFlowNodes(elements.nodes);
    } else {
      setFlowNodes(prev => {
        const prevById = new Map(prev.map(n => [n.id, n]));
        return elements.nodes.map(computed => {
          const existing = prevById.get(computed.id);
          return existing ? { ...computed, position: existing.position } : computed;
        });
      });
    }
  }, [elements.nodes, graph, layout]);

  const visibleIssues = useMemo(() => {
    const focusedIds = simulationEnabled
      ? new Set(simulation.nodeIds)
      : new Set(graph.nodes.map((node) => node.id));
    if (selectedId) focusedIds.add(selectedId);
    if (selectedEdgeId) {
      const edge = graph.edges.find((candidate) => candidate.id === selectedEdgeId);
      if (edge) {
        focusedIds.add(edge.source);
        focusedIds.add(edge.target);
      }
    }
    const scoped = issueScope === "all"
      ? graph.issues
      : graph.issues.filter((issue) => issue.source === "parse" || issue.relatedNodeIds?.some((id) => focusedIds.has(id)));
    return [...scoped].sort(compareIssues).slice(0, 5);
  }, [graph.edges, graph.issues, graph.nodes, issueScope, selectedEdgeId, selectedId, simulation.nodeIds, simulationEnabled]);
  const simulationPathHelp = simulationInput.path.trim().startsWith("/") ? "" : text.pathWillNormalize;

  const requestSuggestions = useMemo(() => suggestRequestInputs(graph.routing), [graph.routing]);

  useEffect(() => {
    const suggestion = requestSuggestions[0];
    if (!suggestion || requestInputTouchedRef.current) return;
    setSimulationInput(suggestion);
    setSimulationPort(suggestion.port ? String(suggestion.port) : "");
  }, [requestSuggestions]);

  useEffect(() => {
    const syncFullscreen = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", syncFullscreen);
    return () => document.removeEventListener("fullscreenchange", syncFullscreen);
  }, []);

  useEffect(() => {
    document.documentElement.lang = language === "zh" ? "zh-CN" : "en";
    writeLocalPreference("ngui-language", language);
  }, [language]);

  useEffect(() => () => tourRef.current?.destroy(), []);

  useEffect(() => {
    simulatorOpenRef.current = simulatorOpen;
  }, [simulatorOpen]);

  const startTour = useCallback(() => {
    if (tourRef.current?.isActive()) tourRef.current.destroy();

    const issuesSelector = document.querySelector(".left-panel .issues") ? ".left-panel .issues" : null;
    const steps: DriveStep[] = [
      {
        popover: { title: text.tourWelcomeTitle, description: text.tourWelcomeDesc }
      },
      {
        element: ".left-panel",
        popover: { side: "right", title: text.tourConfigTitle, description: text.tourConfigDesc }
      },
      ...(issuesSelector
        ? [{
            element: issuesSelector,
            popover: { side: "right" as const, title: text.tourIssuesTitle, description: text.tourIssuesDesc }
          }]
        : []),
      {
        element: ".request-simulator",
        popover: { side: "right", title: text.tourSimulatorTitle, description: text.tourSimulatorDesc },
        onHighlightStarted: () => {
          simulatorOpenBeforeTourRef.current = simulatorOpenRef.current;
          setSimulatorOpen(true);
        },
        onDeselected: () => {
          setSimulatorOpen(simulatorOpenBeforeTourRef.current);
        }
      },
      {
        element: ".react-flow",
        popover: { title: text.tourCanvasTitle, description: text.tourCanvasDesc }
      },
      {
        element: ".right-panel",
        popover: { side: "left", title: text.tourDetailsTitle, description: text.tourDetailsDesc }
      },
      {
        element: ".topbar .menu",
        popover: { title: text.tourToolbarTitle, description: text.tourToolbarDesc }
      }
    ];

    tourRef.current = driver({
      steps,
      popoverClass: theme === "light" ? "ngui-tour-popover ngui-tour-light" : "ngui-tour-popover",
      overlayColor: "#04060c",
      overlayOpacity: 0.6,
      stagePadding: 6,
      stageRadius: 8,
      showProgress: true,
      progressText: "{{current}} / {{total}}",
      nextBtnText: text.tourNext,
      prevBtnText: text.tourPrev,
      doneBtnText: text.tourDone,
      closeBtnLabel: text.tourClose,
      allowClose: true,
      disableActiveInteraction: true,
      onDestroyStarted: () => {
        writeLocalPreference("ngui-tour-done", "1");
        tourRef.current?.destroy();
      }
    });
    tourRef.current.drive();
  }, [text, theme]);

  useEffect(() => {
    if (tourRef.current?.isActive()) return;
    if (readLocalPreference("ngui-tour-done") === "1") return;
    startTour();
  }, [startTour]);

  useEffect(() => {
    writeLocalPreference("ngui-theme", theme);
  }, [theme]);

  const onFile = async (file?: File) => {
    if (!file) return;
    try {
      requestInputTouchedRef.current = false;
      setConfig(await file.text());
      setConfigOrigin("session");
      setSelected(null);
      setSelectedId(undefined);
      setSelectedEdgeId(undefined);
      setStatusMessage(language === "zh" ? `已载入 ${file.name}` : `Loaded ${file.name}`);
    } catch {
      setStatusMessage(language === "zh" ? `无法读取 ${file.name}，请选择可读取的文本文件。` : `Could not read ${file.name}. Choose a readable text file.`);
    }
  };

  const loadSample = useCallback(() => {
    requestInputTouchedRef.current = false;
    setConfig(sampleConfig);
    setConfigOrigin("sample");
    setSelected(null);
    setSelectedId(undefined);
    setSelectedEdgeId(undefined);
  }, []);

  const onNodeClick = (_: unknown, node: Node) => {
    if (node.type !== "nginxNode") return;
    setSelected(node.data as TopologyNode);
    setSelectedId((node.data as TopologyNode & { nodeId?: string }).nodeId || node.id);
    setSelectedEdgeId(undefined);
  };

  const onEdgeClick = (_: unknown, edge: Edge) => {
    setSelected(edge.data as TopologyEdge);
    setSelectedId(undefined);
    setSelectedEdgeId(edge.id);
  };

  const exportJson = () => {
    downloadBlob("nginx-topology.json", JSON.stringify({ schemaVersion: 1, ...graph }, null, 2), "application/json");
    setStatusMessage(language === "zh" ? "已导出拓扑 JSON" : "Exported topology as JSON");
  };

  const copyRouteTrace = useCallback(async () => {
    const trace = formatRouteTrace(simulation, language);
    try {
      if (!navigator.clipboard) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(trace);
      setStatusMessage(text.traceCopied);
    } catch {
      setStatusMessage(text.traceCopyFailed);
    }
  }, [language, simulation, text.traceCopied, text.traceCopyFailed]);

  const exportPng = useCallback(async () => {
    const viewport = flowRef.current?.querySelector(".react-flow__viewport") as HTMLElement | null;
    if (!viewport) {
      setStatusMessage(language === "zh" ? "拓扑画布不可用，无法导出 PNG。" : "Could not export PNG because the topology canvas is unavailable.");
      return;
    }

    setExportingPng(true);
    const restoreSvgEdges = freezeSvgEdgeStyles(viewport);
    try {
      const url = await toPng(viewport, {
        backgroundColor: theme === "dark" ? "#0b1020" : "#f7f8fb",
        pixelRatio: 2
      });
      const link = document.createElement("a");
      link.download = "nginx-topology.png";
      link.href = url;
      link.click();
      setStatusMessage(language === "zh" ? "已导出拓扑 PNG" : "Exported topology as PNG");
    } catch {
      setStatusMessage(language === "zh" ? "PNG 导出失败，请调整拓扑视图后重试。" : "PNG export failed. Try fitting the topology and export again.");
    } finally {
      restoreSvgEdges();
      setExportingPng(false);
    }
  }, [language, theme]);

  const toggleFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
        return;
      }
      await document.exitFullscreen();
    } catch {
      setStatusMessage(language === "zh" ? "当前浏览器环境不支持全屏。" : "Fullscreen is unavailable in this browser context.");
    }
  }, [language]);

  const rotateLayout = useCallback(() => {
    setLayout((value) => value === "horizontal" ? "vertical" : "horizontal");
    window.setTimeout(() => fitView({ padding: 0.16, duration: 300 }), 0);
  }, [fitView]);

  const toggleCanvasFocus = useCallback(() => {
    setCanvasFocused((focused) => !focused);
    window.setTimeout(() => fitView({ padding: 0.12, duration: 260 }), 0);
  }, [fitView]);

  const startPanelResize = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (leftCollapsed || canvasFocused || window.matchMedia("(max-width: 760px)").matches) return;
    resizeStartRef.current = { x: event.clientX, width: leftPanelWidth };
    event.currentTarget.setPointerCapture(event.pointerId);
  }, [canvasFocused, leftCollapsed, leftPanelWidth]);

  const movePanelResize = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (!resizeStartRef.current) return;
    const nextWidth = resizeStartRef.current.width + event.clientX - resizeStartRef.current.x;
    setLeftPanelWidth(Math.min(560, Math.max(260, nextWidth)));
  }, []);

  const finishPanelResize = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (!resizeStartRef.current) return;
    resizeStartRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setStatusMessage(language === "zh" ? "配置面板宽度已更新" : "Configuration panel width updated");
  }, [language]);

  const focusIssueLine = useCallback((line: number) => {
    editorRef.current?.focusLine(line);
    setStatusMessage(language === "zh" ? `已定位到第 ${line} 行` : `Jumped to line ${line}`);
  }, [language]);

  const focusIssue = useCallback((issue: ConfigIssue) => {
    const relatedId = issue.relatedNodeIds?.[0];
    const node = relatedId ? graph.nodes.find((candidate) => candidate.id === relatedId) : undefined;
    const edgeId = issue.relatedEdgeIds?.[0];
    const edge = edgeId ? graph.edges.find((candidate) => candidate.id === edgeId) : undefined;
    if (edge) {
      setSelected(edge);
      setSelectedEdgeId(edge.id);
      setSelectedId(undefined);
    } else if (node) {
      setSelected(node);
      setSelectedId(node.id);
      setSelectedEdgeId(undefined);
    }
    focusIssueLine(issue.loc.line);
  }, [focusIssueLine, graph.edges, graph.nodes]);

  const focusRouteStep = useCallback((step: RequestRouteStep) => {
    const node = step.nodeId ? graph.nodes.find((candidate) => candidate.id === step.nodeId) : undefined;
    const edge = step.edgeId ? graph.edges.find((candidate) => candidate.id === step.edgeId) : undefined;
    if (edge) {
      setSelected(edge);
      setSelectedEdgeId(edge.id);
      setSelectedId(undefined);
    } else if (node) {
      setSelected(node);
      setSelectedId(node.id);
      setSelectedEdgeId(undefined);
    }
    if (step.source) focusIssueLine(step.source.line);
  }, [focusIssueLine, graph.edges, graph.nodes]);

  useEffect(() => {
    const onShortcut = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target?.matches("input, textarea, select, [contenteditable='true']");
      if (event.key === "Escape") {
        setSelected(null);
        setSelectedId(undefined);
        setSelectedEdgeId(undefined);
        return;
      }
      if (typing) return;
      if (event.key === "/") {
        event.preventDefault();
        searchRef.current?.focus();
      } else if (event.key.toLowerCase() === "r") {
        event.preventDefault();
        requestHostRef.current?.focus();
      } else if (event.key.toLowerCase() === "f") {
        event.preventDefault();
        fitView({ padding: 0.16, duration: 260 });
      } else if (event.key === "[" || event.key === "]") {
        if (visibleIssues.length === 0) return;
        const direction = event.key === "]" ? 1 : -1;
        issueIndexRef.current = (issueIndexRef.current + direction + visibleIssues.length) % visibleIssues.length;
        focusIssue(visibleIssues[issueIndexRef.current]);
      } else if (event.key === "?") {
        setStatusMessage(text.shortcutsHelp);
      }
    };
    document.addEventListener("keydown", onShortcut);
    return () => document.removeEventListener("keydown", onShortcut);
  }, [fitView, focusIssue, text.shortcutsHelp, visibleIssues]);

  const onIssueKeyDown = useCallback((event: React.KeyboardEvent<HTMLButtonElement>, issue: ConfigIssue) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    focusIssue(issue);
  }, [focusIssue]);

  return (
    <div
      className={`app-shell ${theme} ${leftCollapsed ? "panel-collapsed" : ""} ${canvasFocused ? "canvas-focused" : ""}`}
      style={{ "--left-panel-width": `${leftPanelWidth}px` } as CSSProperties}
    >
      <header className="topbar">
        <div className="brand">
          <span>Nginx UI</span>
        </div>
        <nav className="menu" aria-label={language === "zh" ? "工具栏" : "Toolbar"}>
          <button
            className="language-button"
            aria-label={text.switchLanguage}
            title={text.switchLanguage}
            onClick={() => setLanguage((value) => value === "en" ? "zh" : "en")}
          >
            <Languages size={16} />
            <span>{text.languageButton}</span>
          </button>
          <button
            aria-label={theme === "dark" ? text.lightTheme : text.darkTheme}
            aria-pressed={theme === "light"}
            title={theme === "dark" ? text.lightTheme : text.darkTheme}
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
          >
            {theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
            <span className="menu-action-label">{theme === "dark" ? text.lightThemeShort : text.darkThemeShort}</span>
          </button>
          <button aria-label={text.exportJson} title={text.exportJson} onClick={exportJson}>
            <FileJson size={16} />
            <span className="menu-action-label">{text.exportJsonShort}</span>
          </button>
          <button aria-label={text.copyTrace} title={text.copyTrace} onClick={copyRouteTrace}>
            <Copy size={16} />
            <span className="menu-action-label">{text.copyTraceShort}</span>
          </button>
          <button aria-label={text.exportPng} title={text.exportPng} disabled={exportingPng} onClick={exportPng}>
            <Download size={16} />
            <span className="menu-action-label">{text.exportPngShort}</span>
          </button>
          <button
            className="tour-button"
            aria-label={text.siteTour}
            title={text.siteTour}
            onClick={startTour}
          >
            <Compass size={16} />
            <span className="menu-action-label">{text.tourButton}</span>
          </button>
          <button
            aria-label={fullscreen ? text.exitFullscreen : text.enterFullscreen}
            aria-pressed={fullscreen}
            title={fullscreen ? text.exitFullscreen : text.enterFullscreen}
            onClick={toggleFullscreen}
          >
            {fullscreen ? <Minimize size={16} /> : <Maximize size={16} />}
          </button>
          <a
            href="https://github.com/fishandsheep/ngui"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="GitHub"
            title="GitHub"
          >
            <Github size={16} />
          </a>
        </nav>
      </header>

      <aside className="left-panel" aria-label={text.configuration}>
        <button
          className="collapse-button"
          aria-label={leftCollapsed ? text.expandConfig : text.collapseConfig}
          aria-expanded={!leftCollapsed}
          aria-controls="config-panel-content"
          title={leftCollapsed ? text.expandConfig : text.collapseConfig}
          onClick={() => setLeftCollapsed((value) => !value)}
        >
          {leftCollapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
        </button>

        <div className="panel-content" id="config-panel-content">
          <div className="panel-tools">
            <label className="icon-upload" title={text.uploadOutput}>
              <Upload size={17} />
              <span className="tool-label">{text.uploadShort}</span>
              <span className="sr-only">{text.uploadConfig}</span>
              <input aria-label={text.uploadConfig} type="file" accept=".conf,.txt,text/plain" onChange={(event) => onFile(event.target.files?.[0])} />
            </label>
            <button className="panel-tool-button" aria-label={text.loadSample} title={text.loadSample} onClick={loadSample}>
              <RefreshCcw size={16} />
              <span className="tool-label">{text.sampleShort}</span>
            </button>
            <div className="search-box">
              <Search size={16} />
              <label className="sr-only" htmlFor="topology-search">{text.search}</label>
              <input
                id="topology-search"
                ref={searchRef}
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={text.searchPlaceholder}
              />
            </div>
          </div>

          <div className="panel-meta">
            <div className="status-grid">
              <div><strong>{graph.nodes.length}</strong><span>{text.nodes}</span></div>
              <div><strong>{graph.edges.length}</strong><span>{text.edges}</span></div>
              <div><strong>{graph.issues.length}</strong><span>{text.issues}</span></div>
            </div>

            {graph.issues.length > 0 && (
              <IssuePanelShell
                ariaLabel={text.issueCount(graph.issues.length)}
                initialHeight={304}
                minHeight={132}
                maxHeight={460}
                header={(
                  <div className="issues-header">
                    <strong>{issueScope === "route" ? text.routeIssues : text.allIssues}</strong>
                    <button type="button" className="issues-scope-toggle" onClick={() => setIssueScope((scope) => scope === "route" ? "all" : "route")}>
                      {issueScope === "route" ? text.showAllIssues : text.showRouteIssues}
                    </button>
                    <span>{visibleIssues.length}/{graph.issues.length}</span>
                  </div>
                )}
                helperText={text.dragEdge}
                resizeLabel={text.resizeIssues}
              >
                <div className="issues-list">
                  <div className="issues-hint">{text.issuePanelHint} {text.jumpToLine}</div>
                  {visibleIssues.map((issue) => (
                    <button
                      key={issue.id}
                      type="button"
                      className={`issue-item issue-item--${issue.severity}`}
                      onClick={() => focusIssue(issue)}
                      onKeyDown={(event) => onIssueKeyDown(event, issue)}
                      title={language === "zh" ? `定位到第 ${issue.loc.line} 行` : `Jump to line ${issue.loc.line}`}
                    >
                      <span className="issue-item__message">
                        <strong>[{translateSeverity(issue.severity, language)}]</strong> L{issue.loc.line}: {translateIssue(issue, language)}
                      </span>
                      {issue.suggestionKey ? (
                        <span className="issue-item__suggestion">
                          {translateIssueSuggestion(issue, language)}
                        </span>
                      ) : null}
                    </button>
                  ))}
                </div>
              </IssuePanelShell>
            )}
          </div>

          <div className="config-textarea-area">
            <div className="config-origin" role="status">
              <strong>{configOrigin === "sample" ? text.sampleLabel : text.sessionLabel}</strong>
              <span>{configOrigin === "sample" ? text.sampleDescription : text.sessionDescription}</span>
            </div>
            <CodeEditor ref={editorRef} value={config} onChange={(value) => { setConfig(value); setConfigOrigin("session"); }} label={text.configuration} />
          </div>
        </div>

        <div
          className="panel-resize-handle"
          onPointerDown={startPanelResize}
          onPointerMove={movePanelResize}
          onPointerUp={finishPanelResize}
          onPointerCancel={finishPanelResize}
        >
          <span />
        </div>
      </aside>

      <main className="canvas" ref={flowRef} aria-label={text.topology} aria-busy={topologyUpdating}>
        <ReactFlow
          nodes={flowNodes}
          edges={elements.edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          fitView
          minZoom={0.15}
          maxZoom={1.8}
          onNodesChange={onNodesChange}
          onNodeClick={onNodeClick}
          onEdgeClick={onEdgeClick}
          onPaneClick={() => {
            setSelected(null);
            setSelectedId(undefined);
            setSelectedEdgeId(undefined);
          }}
        >
          <Background gap={28} size={1} />
          <MiniMap pannable zoomable />
          <Controls>
            <ControlButton title={text.rotateLayout} onClick={rotateLayout}>
              <RefreshCw size={16} />
            </ControlButton>
          </Controls>
          <Panel position="top-left" className={`request-simulator${simulatorOpen ? " simulator-open" : ""}`} aria-label={text.simulator}>
            {!simulatorOpen ? (
              <button
                type="button"
                className={`simulator-pill${simulationEnabled ? " is-live" : ""}`}
                aria-label={text.simulator}
                title={text.simulator}
                onClick={() => setSimulatorOpen(true)}
              >
                <Route size={14} />
                <span>{text.simulator}</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="simulator-title"
                  aria-expanded="true"
                  onClick={() => setSimulatorOpen(false)}
                >
                  <span>{text.simulator}</span>
                </button>
                <div className="simulator-fields">
                  <label className="request-suggestion">
                    <span>{text.requestSuggestion}</span>
                    <select
                      aria-label={text.requestSuggestion}
                      value=""
                      onChange={(event) => {
                        const suggestion = requestSuggestions.find((candidate) => JSON.stringify(candidate) === event.target.value);
                        if (!suggestion) return;
                        requestInputTouchedRef.current = true;
                        setSimulationInput(suggestion);
                        setSimulationPort(suggestion.port ? String(suggestion.port) : "");
                      }}
                    >
                      <option value="">{text.requestSuggestionPlaceholder}</option>
                      {requestSuggestions.map((suggestion) => (
                        <option key={JSON.stringify(suggestion)} value={JSON.stringify(suggestion)}>
                          {suggestion.host || "(any host)"}{suggestion.path} · {suggestion.scheme}:{suggestion.port}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span>{text.host}</span>
                    <input
                      value={simulationInput.host}
                      ref={requestHostRef}
                      aria-label={text.host}
                      placeholder={text.hostPlaceholder}
                      title={text.hostPlaceholder}
                      onChange={(event) => {
                        requestInputTouchedRef.current = true;
                        setSimulationInput((value) => ({ ...value, host: event.target.value.trim() }));
                      }}
                    />
                  </label>
                  <label>
                    <span>{text.path}</span>
                    <input
                      value={simulationInput.path}
                      aria-label={text.path}
                      aria-describedby={simulationPathHelp ? "simulation-path-help" : undefined}
                      onChange={(event) => {
                        requestInputTouchedRef.current = true;
                        setSimulationInput((value) => ({ ...value, path: event.target.value }));
                      }}
                    />
                  </label>
                  <label>
                    <span>{text.scheme}</span>
                    <select
                      value={simulationInput.scheme}
                      aria-label={text.scheme}
                      onChange={(event) => {
                        requestInputTouchedRef.current = true;
                        const scheme = event.target.value as RequestSimulationInput["scheme"];
                        setSimulationPort((port) => {
                          if (scheme === "https" && port === "80") return "443";
                          if (scheme === "http" && port === "443") return "80";
                          return port;
                        });
                        setSimulationInput((value) => ({
                          ...value,
                          scheme,
                          port: scheme === "https" && value.port === 80 ? 443 : scheme === "http" && value.port === 443 ? 80 : value.port
                        }));
                      }}
                    >
                      <option value="http">http</option>
                      <option value="https">https</option>
                    </select>
                  </label>
                  <label className="simulator-port">
                    <span>{text.port}</span>
                    <input
                      inputMode="numeric"
                      pattern="[0-9]*"
                      value={simulationPort}
                      aria-label={text.port}
                      onChange={(event) => {
                        requestInputTouchedRef.current = true;
                        const { displayValue, port } = parsePortInput(event.target.value);
                        setSimulationPort(displayValue);
                        setSimulationInput((value) => ({ ...value, port }));
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    aria-label={text.simulate}
                    title={text.simulate}
                    aria-pressed={simulationEnabled}
                    className="simulator-live-toggle"
                    onClick={() => {
                      setSimulationEnabled((enabled) => {
                        const next = !enabled;
                        setStatusMessage(next ? text.simulationOn : text.simulationOff);
                        return next;
                      });
                    }}
                  >
                    {simulationEnabled ? <Pause size={14} /> : <Play size={14} />}
                    <span className="sr-only">{simulationEnabled ? text.simulationOn : text.simulationOff}</span>
                  </button>
                </div>
              </>
            )}
          </Panel>
          <Panel position="top-right" className="canvas-actions">
            <button
              aria-label={canvasFocused ? text.showPanels : text.focusWorkspace}
              aria-pressed={canvasFocused}
              title={canvasFocused ? text.showPanels : text.focusWorkspace}
              onClick={toggleCanvasFocus}
            >
              {canvasFocused ? <Minimize size={16} /> : <Maximize2 size={16} />}
            </button>
            <button aria-label={text.clearSelection} title={text.clearSelection} onClick={() => { setSelected(null); setSelectedId(undefined); setSelectedEdgeId(undefined); structureKeyRef.current = ""; setFlowNodes(elements.nodes); }}>
              <RefreshCcw size={16} />
            </button>
          </Panel>
        </ReactFlow>
        {topologyUpdating && <div className="topology-progress" role="status">{text.updating}</div>}
      </main>

      <aside className="right-panel" aria-label={text.details} aria-live="polite">
        <DetailPanel selected={selected} graph={graph} language={language} simulation={simulation} simulationEnabled={simulationEnabled} pathHelp={simulationPathHelp} onStepClick={focusRouteStep} />
      </aside>

      <div className="sr-only" role="status" aria-live="polite">{statusMessage}</div>
    </div>
  );
}

function freezeSvgEdgeStyles(root: HTMLElement) {
  const paths = [...root.querySelectorAll<SVGPathElement>(".react-flow__edge-path")];
  const snapshots = paths.map((path) => ({
    path,
    style: path.getAttribute("style"),
    fill: path.getAttribute("fill"),
    stroke: path.getAttribute("stroke"),
    strokeWidth: path.getAttribute("stroke-width"),
    strokeDasharray: path.getAttribute("stroke-dasharray"),
    strokeLinecap: path.getAttribute("stroke-linecap"),
    strokeLinejoin: path.getAttribute("stroke-linejoin")
  }));

  paths.forEach((path) => {
    const computed = window.getComputedStyle(path);
    path.style.stroke = computed.stroke;
    path.style.strokeWidth = computed.strokeWidth;
    path.style.strokeDasharray = computed.strokeDasharray;
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", computed.stroke);
    path.setAttribute("stroke-width", computed.strokeWidth);
    path.setAttribute("stroke-dasharray", computed.strokeDasharray);
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");
  });

  return () => {
    snapshots.forEach((snapshot) => {
      restoreAttribute(snapshot.path, "style", snapshot.style);
      restoreAttribute(snapshot.path, "fill", snapshot.fill);
      restoreAttribute(snapshot.path, "stroke", snapshot.stroke);
      restoreAttribute(snapshot.path, "stroke-width", snapshot.strokeWidth);
      restoreAttribute(snapshot.path, "stroke-dasharray", snapshot.strokeDasharray);
      restoreAttribute(snapshot.path, "stroke-linecap", snapshot.strokeLinecap);
      restoreAttribute(snapshot.path, "stroke-linejoin", snapshot.strokeLinejoin);
    });
  };
}

function restoreAttribute(element: Element, name: string, value: string | null) {
  if (value === null) {
    element.removeAttribute(name);
    return;
  }
  element.setAttribute(name, value);
}

function IssuePanelShell({
  ariaLabel,
  initialHeight = 304,
  minHeight = 132,
  maxHeight = 460,
  header,
  helperText,
  resizeLabel,
  children
}: {
  ariaLabel: string;
  initialHeight?: number;
  minHeight?: number;
  maxHeight?: number;
  header?: ReactNode;
  helperText?: ReactNode;
  resizeLabel: string;
  children: ReactNode;
}) {
  const [height, setHeight] = useState(initialHeight);
  const dragRef = useRef<{ startY: number; startHeight: number } | null>(null);

  const onPointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    dragRef.current = { startY: event.clientY, startHeight: height };
    event.currentTarget.setPointerCapture(event.pointerId);
  }, [height]);

  const onPointerMove = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    const nextHeight = dragRef.current.startHeight + event.clientY - dragRef.current.startY;
    setHeight(Math.max(minHeight, Math.min(maxHeight, nextHeight)));
  }, [maxHeight, minHeight]);

  const onPointerUp = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }, []);
  const resizeBy = useCallback((delta: number) => {
    setHeight((current) => Math.max(minHeight, Math.min(maxHeight, current + delta)));
  }, [maxHeight, minHeight]);

  const onKeyDown = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowUp") {
      event.preventDefault();
      resizeBy(-24);
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      resizeBy(24);
      return;
    }
    if (event.key === "Home") {
      event.preventDefault();
      setHeight(minHeight);
      return;
    }
    if (event.key === "End") {
      event.preventDefault();
      setHeight(maxHeight);
    }
  }, [maxHeight, minHeight, resizeBy]);

  return (
    <div
      className="issues"
      role="status"
      aria-live="polite"
      aria-label={ariaLabel}
      style={{
        height,
        minHeight,
        maxHeight
      }}
    >
      {header}
      <div className="issues-scroll">
        {children}
      </div>
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label={resizeLabel}
        aria-valuemin={minHeight}
        aria-valuemax={maxHeight}
        aria-valuenow={height}
        tabIndex={0}
        title={resizeLabel}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onKeyDown={onKeyDown}
        className="issues-resize-handle"
      >
        <span
          aria-hidden="true"
          className="issues-resize-bar"
        />
        {helperText ? (
          <span
            className="issues-resize-helper"
          >
            {helperText}
          </span>
        ) : null}
      </div>
    </div>
  );
}

function DetailPanel({ selected, graph, language, simulation, simulationEnabled, pathHelp, onStepClick }: { selected: TopologyNode | TopologyEdge | null; graph: TopologyGraph; language: Language; simulation: RequestSimulationResult; simulationEnabled: boolean; pathHelp: string; onStepClick: (step: RequestRouteStep) => void }) {
  const text = copy[language];
  const incomplete = graph.issues.some((issue) => issue.source === "parse");
  if (!selected) {
    return (
      <div className="empty-detail">
        <h2>{text.details}</h2>
        <p>{text.detailsEmpty}</p>
        <SimulationOutcome
          simulation={simulation}
          enabled={simulationEnabled}
          language={language}
          pathHelp={pathHelp}
          incomplete={incomplete}
          onStepClick={onStepClick}
        />
      </div>
    );
  }

  const isNode = "details" in selected;
  const related = isNode ? graph.edges.filter((edge) => edge.source === selected.id || edge.target === selected.id) : [];

  return (
    <div className="detail-content">
      <span className="detail-kind">{selected.type}</span>
      <h2>{isNode ? selected.label : selected.label || text.flowEdge}</h2>
      {isNode && selected.subtitle ? <p className="subtitle">{translateExplanation(selected.subtitle, language)}</p> : null}
      {isNode && selected.source ? <p className="line">{formatLocation(selected.source.line, selected.source.file, language)}</p> : null}
      {!isNode && selected.sourceLocation ? <p className="line">{text.source}: {formatLocation(selected.sourceLocation.line, selected.sourceLocation.file, language)}</p> : null}
      {isNode && selected.confidence ? (
        <p className={`confidence-note confidence-note--${selected.confidence}`}>
          {text.confidence}: {text.confidenceValue[selected.confidence]}. {confidenceHelp(selected.confidence, language)}
        </p>
      ) : null}
      <pre>{isNode ? selected.raw : selected.sourceRaw || selected.label}</pre>
      {isNode ? (
        <>
          <h3>{text.directives}</h3>
          <ul>
            {selected.details.map((item) => (
              <li className={isLocalizedExplanation(item) ? "localized-explanation" : undefined} key={item}>
                {translateExplanation(item, language)}
              </li>
            ))}
          </ul>
          <h3>{text.connectedFlow}</h3>
          <ul>
            {related.length
              ? related.map((edge) => <li key={edge.id}>{edge.source} {"->"} {edge.target}</li>)
              : <li>{text.noConnections}</li>}
          </ul>
        </>
      ) : null}
      <SimulationOutcome
        simulation={simulation}
        enabled={simulationEnabled}
        language={language}
        pathHelp={pathHelp}
        incomplete={incomplete}
        onStepClick={onStepClick}
      />
    </div>
  );
}

function SimulationOutcome({ simulation, enabled, language, pathHelp, incomplete, onStepClick }: { simulation: RequestSimulationResult; enabled: boolean; language: Language; pathHelp: string; incomplete: boolean; onStepClick: (step: RequestRouteStep) => void }) {
  const text = copy[language];
  const confidence = text.confidenceValue[simulation.confidence];
  const reason = simulation.reasons.find((item) => item !== simulation.summary) || simulation.reasons[0] || "";
  return (
    <section className={`simulation-outcome simulation-outcome--${simulation.status} confidence-${simulation.confidence}`} aria-label={text.simulationResult}>
      <div className="simulation-outcome__label">
        <span>{enabled ? text.simulationResult : text.simulate}</span>
        <strong>{text.simulationConfidence}: {confidence}</strong>
      </div>
      <p>{translateSimulation(simulation.summary, language)}</p>
      <div className="simulation-outcome__meta">
        <span>{translateSimulation(reason, language)}</span>
        {(simulation.confidence !== "high" || pathHelp) ? (
          <span id={pathHelp ? "simulation-path-help" : undefined}>{pathHelp || text.simulationUnavailable}</span>
        ) : null}
      </div>
      {incomplete ? <p className="simulation-incomplete" role="alert">{text.incompleteResult}</p> : null}
      {simulation.candidates.length > 1 ? (
        <div className="route-candidates">
          <strong>{text.candidateRoutes} · {text.candidateCount(simulation.candidates.length)}</strong>
          <ol>
            {simulation.candidates.map((candidate) => (
              <li key={candidate.id} className={`route-candidate route-candidate--${candidate.status}`}>
                <span>{translateSimulation(candidate.summary, language)}</span>
                <span className="route-candidate__confidence">{text.simulationConfidence}: {text.confidenceValue[candidate.confidence]}</span>
                <small>{candidate.reasons.map((candidateReason) => translateSimulation(candidateReason, language)).join(" · ")}</small>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
      {simulation.steps.length > 0 ? (
        <div className="route-trace" aria-label={text.routeTrace}>
          <strong>{text.routeTrace}</strong>
          <ol>
            {simulation.steps.map((step) => (
              <li key={step.id} className={`route-trace__step route-trace__step--${step.status}`}>
                <button type="button" onClick={() => onStepClick(step)} title={text.clickTraceStep}>
                  <span className="route-trace__kind">{translateRouteStepKind(step.kind, language)}</span>
                  <span>{step.label}</span>
                </button>
                <small>
                  {translateSimulation(step.reason, language)}
                  {step.source ? ` · ${formatLocation(step.source.line, step.source.file, language)}` : ""}
                </small>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
    </section>
  );
}

function compareIssues(left: ConfigIssue, right: ConfigIssue) {
  return severityRank[left.severity] - severityRank[right.severity] || left.loc.line - right.loc.line || left.loc.column - right.loc.column;
}

function translateSeverity(severity: IssueSeverity, language: Language) {
  if (language === "zh") {
    if (severity === "error") return "错误";
    if (severity === "warning") return "警告";
    return "提示";
  }
  return severity.toUpperCase();
}

function translateIssue(issue: ConfigIssue, language: Language) {
  if (issue.messageKey === "parse.raw") {
    const message = String(issue.params?.message || "");
    return language === "en" ? message : translateParseMessage(message);
  }
  const template = issueMessages[language][issue.messageKey as keyof typeof issueMessages.en] || issue.messageKey;
  return formatTemplate(template, issue.params || {});
}

function translateIssueSuggestion(issue: ConfigIssue, language: Language) {
  if (!issue.suggestionKey) return "";
  const template = issueSuggestions[language][issue.suggestionKey as keyof typeof issueSuggestions.en] || issue.suggestionKey;
  return formatTemplate(template, issue.params || {});
}

function translateExplanation(value: string, language: Language) {
  if (language === "en") return value;
  if (value === "No explicit listen directive found.") return "未发现显式 listen 指令。";
  if (value === "upstream group") return "upstream 组";
  if (value === "dynamic target") return "动态目标";
  if (value === "route") return "路由";
  if (value.startsWith("Location match: ")) return `匹配规则：${translateLocationKind(value.slice(16))}`;
  if (value.startsWith("Entry point declared by ")) return `入口由 ${value.slice(24)} 声明`;
  if (value.startsWith("Dynamic expression: ")) return `动态表达式：${value.slice(20)}`;
  if (value.startsWith("Target declared by ")) return `目标由 ${value.slice(19)} 声明`;
  if (value.startsWith("map from ")) return `映射来源 ${value.slice(9)}`;
  return value;
}

function isLocalizedExplanation(value: string) {
  return value === "No explicit listen directive found."
    || value === "upstream group"
    || value === "dynamic target"
    || value === "route"
    || value.startsWith("Location match: ")
    || value.startsWith("Entry point declared by ")
    || value.startsWith("Dynamic expression: ")
    || value.startsWith("Target declared by ")
    || value.startsWith("map from ");
}

function translateSimulation(value: string, language: Language) {
  if (language === "en") return value;
  return value
    .replace(/^Turn on live simulation to preview the likely Nginx route\.$/, "开启实时模拟后，预览可能命中的 Nginx 路由。")
    .replace(/^Enter a port to simulate the request route\.$/, "输入端口后才能模拟请求路由。")
    .replace(/^No HTTP server matched (.+)\.$/, "没有 HTTP server 匹配 $1。")
    .replace(/^Matched server (.+), but no location matched (.+)\.$/, "已匹配 server $1，但没有 location 匹配 $2。")
    .replace(/^(.+) matched location (.+) in (.+)\.$/, "$1 命中 $3 中的 location $2。")
    .replace(/^Listen matched port (\d+)\.$/, "listen 匹配端口 $1。")
    .replace(/^Server name matched (.+)\.$/, "server_name 匹配 $1。")
    .replace(/^Server has no explicit server_name\.$/, "server 没有显式 server_name。")
    .replace(/^No matching location block found\.$/, "没有找到匹配的 location 块。")
    .replace(/^Fallback\/default server matched\.$/, "命中 fallback/default server。")
    .replace(/^Location matched by (.+): (.+)\.$/, (_, kind, pattern) => `location 通过 ${translateLocationKind(kind)} 匹配：${pattern}。`)
    .replace(/^Dynamic variable target lowers confidence\.$/, "动态变量目标降低置信度。")
    .replace(/^Static route target resolved\.$/, "静态路由目标已解析。")
    .replace(/^Routing model unavailable\.$/, "路由模型不可用。");
}

function confidenceHelp(confidence: "high" | "medium" | "low", language: Language) {
  if (language === "zh") {
    if (confidence === "high") return "静态模型已命中明确的 server 和 location。";
    if (confidence === "medium") return "存在 fallback 或缺少明确 server_name，请复核匹配范围。";
    return "结果可能受动态变量或运行时逻辑影响，请复核相关指令。";
  }
  if (confidence === "high") return "Static model matched an explicit server and location.";
  if (confidence === "medium") return "Fallback matching or missing server_name affects certainty.";
  return "Dynamic variables or runtime logic may affect this result.";
}

function translateLocationKind(value: string) {
  return value
    .replace("exact", "精确")
    .replace("prefix-priority", "优先前缀")
    .replace("regex-case-sensitive", "区分大小写正则")
    .replace("regex-case-insensitive", "不区分大小写正则")
    .replace("prefix", "普通前缀");
}

function translateRouteStepKind(value: RequestRouteStep["kind"], language: Language) {
  if (language === "en") return value;
  const labels: Record<RequestRouteStep["kind"], string> = {
    request: "请求",
    server: "server",
    location: "location",
    entry: "入口",
    route: "路由指令",
    upstream: "upstream",
    target: "后端",
    variable: "变量",
    unknown: "未知"
  };
  return labels[value];
}

function parsePortInput(value: string) {
  const digits = value.replace(/\D/g, "");
  if (!digits) return { displayValue: "", port: undefined };
  const port = Math.min(65535, Math.max(1, Number(digits)));
  return { displayValue: String(port), port };
}

function readThemePreference(): "dark" | "light" {
  const stored = readLocalPreference("ngui-theme");
  if (stored === "light" || stored === "dark") return stored;
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

function readLanguagePreference(): Language {
  const stored = readLocalPreference("ngui-language");
  if (stored === "en" || stored === "zh") return stored;
  return typeof navigator !== "undefined" && navigator.language.toLowerCase().startsWith("zh") ? "zh" : "en";
}

function readLocalPreference(key: string) {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeLocalPreference(key: string, value: string) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Preferences are optional; private browsing must not break the workspace.
  }
}

function inactiveSimulation(summary: string): RequestSimulationResult {
  return {
    status: "no-server",
    confidence: "low",
    nodeIds: [],
    edgeIds: [],
    summary,
    reasons: [summary],
    steps: [],
    candidates: []
  };
}

function formatRouteTrace(simulation: RequestSimulationResult, language: Language) {
  const lines = [translateSimulation(simulation.summary, language)];
  const candidates = simulation.candidates.length ? simulation.candidates : [{ steps: simulation.steps, summary: simulation.summary }];
  candidates.forEach((candidate, index) => {
    if (simulation.candidates.length > 1) lines.push(`${index + 1}. ${translateSimulation(candidate.summary, language)}`);
    candidate.steps.forEach((step) => {
      lines.push(`  ${translateRouteStepKind(step.kind, language)}: ${step.label} — ${translateSimulation(step.reason, language)}`);
    });
  });
  return lines.join("\n");
}

function translateParseMessage(message: string) {
  if (message === "Unexpected closing brace") return "出现多余的右花括号";
  const token = message.match(/^Unexpected token "(.+)"$/);
  if (token) return `出现意外标记“${token[1]}”`;
  const directive = message.match(/^Directive "(.+)" is missing ";" or "\{"$/);
  if (directive) return `指令“${directive[1]}”缺少“;”或“{”`;
  const block = message.match(/^Unclosed block "(.+)"$/);
  if (block) return `区块“${block[1]}”未闭合`;
  return message;
}

function formatLocation(line: number, file: string | undefined, language: Language) {
  if (language === "zh") {
    return file ? `第 ${line} 行，文件 ${file}` : `第 ${line} 行`;
  }
  return file ? `Line ${line} in ${file}` : `Line ${line}`;
}

function formatTemplate(template: string, params: Record<string, string | number>) {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => String(params[key] ?? ""));
}

function downloadBlob(filename: string, content: string, type: string) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function useDebouncedValue<T>(value: T, delay: number) {
  const [debouncedValue, setDebouncedValue] = useState(value);

  useEffect(() => {
    const timeoutId = window.setTimeout(() => setDebouncedValue(value), delay);
    return () => window.clearTimeout(timeoutId);
  }, [delay, value]);

  return debouncedValue;
}

export default function App() {
  return (
    <ReactFlowProvider>
      <Workspace />
    </ReactFlowProvider>
  );
}
