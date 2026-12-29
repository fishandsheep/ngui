import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppRoot } from "./app/App";

vi.mock("reactflow", () => ({
  default: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  ReactFlowProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  Background: () => null,
  Controls: () => <div />,
  ControlButton: ({ children, ...props }: { children: ReactNode; title?: string; onClick?: () => void }) => (
    <button {...props}>{children}</button>
  ),
  MiniMap: () => null,
  Panel: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  useReactFlow: () => ({ fitView: vi.fn() }),
  applyNodeChanges: (_changes: unknown, nodes: unknown) => nodes
}));

vi.mock("html-to-image", () => ({ toPng: vi.fn() }));

/**
 * The workspace settles asynchronously on purpose: edits are debounced (180 ms)
 * and tracing runs through the worker client. Every assertion below therefore
 * waits for the specific settled text, never for "something changed" — a
 * mid-flight render could otherwise satisfy the check and capture a stale view.
 */
const settledIssues = (substring: string, timeout = 5000) =>
  waitFor(() => expect(document.querySelector(".issues")).toHaveTextContent(substring), { timeout });

const PROXY_CONFIG =
  "http { server { listen 80; location /api/ { proxy_pass http://payments/v1/; } } upstream payments { server 10.0.0.5:8080; } }";
const NO_HANDLER_CONFIG = "http { server { listen 80; location /x { add_header A b; } } upstream u {} }";
const CREDENTIAL_CONFIG =
  'http { server { listen 80; location / { proxy_pass http://up; proxy_set_header Authorization "Bearer eyJhbGciOiJub25lIjoxfQ"; } } upstream up { server 127.0.0.1:80; } }';

describe("workspace", () => {
  beforeEach(() => {
    // Deterministic session: skip the tour, pin the interface language.
    window.localStorage.setItem("ngui-tour-done", "1");
    window.localStorage.setItem("ngui-language", "en");
  });

  afterEach(() => {
    cleanup();
    window.localStorage.clear();
  });

  it("traces the first configured route without being asked", async () => {
    render(<AppRoot />);

    const input = await screen.findByRole("combobox", { name: "Request" }, { timeout: 8000 });
    await waitFor(() => expect(input).toHaveValue("https://example.com/api/"), { timeout: 4000 });

    // Wait for the settled trace, not just any non-idle one: the debounced
    // request needs a beat to catch up with the prefilled suggestion.
    const result = await screen.findByRole("region", { name: "Route result" }, { timeout: 6000 });
    await waitFor(() => expect(result).toHaveTextContent(/api_pool/), { timeout: 4000 });
    expect(result).toHaveTextContent("Confidence:");
    expect(result).toHaveTextContent("location /api/");
  }, 15000);

  it("keeps the host when only a path is typed and rejects nonsense", async () => {
    const { container } = render(<AppRoot />);
    const input = await screen.findByRole("combobox", { name: "Request" }, { timeout: 8000 });
    await waitFor(() => expect(input).toHaveValue("https://example.com/api/"), { timeout: 4000 });

    fireEvent.change(input, { target: { value: "/api/users" } });
    expect(input).toHaveValue("/api/users");
    expect(container.querySelector(".request-bar__preview")).toHaveTextContent("host example.com");
    expect(container.querySelector(".request-bar__preview")).toHaveTextContent("port 443");

    fireEvent.change(input, { target: { value: "not a host!" } });
    const hint = await screen.findByRole("alert", {}, { timeout: 3000 });
    expect(hint).toHaveTextContent("Not a valid request");
    expect(input).toHaveAttribute("aria-invalid", "true");
  });

  it("shows issues with severity counts and jumps to the editor line", async () => {
    render(<AppRoot />);
    const editor = await screen.findByRole("textbox", { name: "Nginx configuration" }, { timeout: 8000 });

    fireEvent.change(editor, { target: { value: PROXY_CONFIG } });
    await settledIssues("proxies to http://payments/v1/");

    // Route scope only shows what the trace touches; switch to everything.
    fireEvent.click(screen.getByRole("button", { name: "Every issue in the configuration" }));
    await settledIssues("has no server_name");

    fireEvent.click(document.querySelector("button.issue-item__main") as HTMLElement);

    expect(editor).toHaveFocus();
    expect(document.querySelector(".code-line-active")).not.toBeNull();
  }, 15000);

  it("filters issues by severity", async () => {
    render(<AppRoot />);
    const editor = await screen.findByRole("textbox", { name: "Nginx configuration" }, { timeout: 8000 });

    fireEvent.change(editor, { target: { value: NO_HANDLER_CONFIG } });
    await settledIssues("has no handler");

    // Switching scope only sticks once the config has settled: the live-trace
    // re-arm resets it to route scope while a new suggestion is still coming.
    fireEvent.click(screen.getByRole("button", { name: "Every issue in the configuration" }));
    await settledIssues("has no server entries");

    // No errors in this configuration: the error filter empties the list.
    fireEvent.click(screen.getByRole("button", { name: "Errors: 0" }));
    await waitFor(() => expect(document.querySelector(".issues")).toHaveTextContent("No issues found"), {
      timeout: 4000
    });
    expect(document.querySelector(".issues")).not.toHaveTextContent("has no handler");

    // Warnings survive the warning filter; hints do not.
    fireEvent.click(screen.getByRole("button", { name: "Warnings: 1" }));
    await settledIssues("has no server entries");
    expect(document.querySelector(".issues")).not.toHaveTextContent("has no handler");
  }, 15000);

  it("switches interface language", async () => {
    render(<AppRoot />);
    await screen.findByRole("combobox", { name: "Request" }, { timeout: 8000 });
    expect(document.documentElement.lang).toBe("en");

    fireEvent.click(screen.getByRole("button", { name: "切换到中文" }));
    expect(document.documentElement.lang).toBe("zh-CN");

    // Each toolbar offers the reverse action in the current language, as the
    // en toolbar itself offers 切换到中文.
    fireEvent.click(screen.getByRole("button", { name: "Switch to English" }));
    expect(document.documentElement.lang).toBe("en");
  });

  it("toggles the theme through data-theme", async () => {
    window.localStorage.setItem("ngui-theme", "dark");
    render(<AppRoot />);
    await screen.findByRole("combobox", { name: "Request" }, { timeout: 8000 });
    const before = document.documentElement.dataset.theme;

    fireEvent.click(screen.getByRole("button", { name: "Switch to light theme" }));
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.dataset.theme).not.toBe(before);

    fireEvent.click(screen.getByRole("button", { name: "Switch to dark theme" }));
    expect(document.documentElement.dataset.theme).toBe(before);
  });

  it("exports JSON without directives unless they are opted in", async () => {
    const createObjectURL = vi.fn(() => "blob:mock");
    const revokeObjectURL = vi.fn();
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    URL.createObjectURL = createObjectURL as unknown as typeof URL.createObjectURL;
    URL.revokeObjectURL = revokeObjectURL as unknown as typeof URL.revokeObjectURL;

    try {
      render(<AppRoot />);
      await screen.findByRole("combobox", { name: "Request" }, { timeout: 8000 });

      fireEvent.click(screen.getByRole("button", { name: "Export topology as JSON" }));
      const dialog = await screen.findByRole("dialog", { name: "Export" }, { timeout: 3000 });

      expect(screen.getByRole("checkbox", { name: /Include source directives/ })).not.toBeChecked();
      expect(screen.getByRole("checkbox", { name: /Include the current route trace/ })).toBeChecked();

      fireEvent.click(screen.getByRole("button", { name: "Download" }));
      await waitFor(() => expect(createObjectURL).toHaveBeenCalledTimes(1), { timeout: 3000 });
      await waitFor(() => expect(dialog).not.toHaveAttribute("open"), { timeout: 3000 });
    } finally {
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
    }
  });

  it("warns before exporting a configuration with an embedded credential", async () => {
    render(<AppRoot />);
    const editor = await screen.findByRole("textbox", { name: "Nginx configuration" }, { timeout: 8000 });

    fireEvent.click(screen.getByRole("button", { name: "Export topology as JSON" }));
    fireEvent.change(editor, { target: { value: CREDENTIAL_CONFIG } });

    // The warning appears as soon as the debounced analysis lands.
    const dialog = screen.getByRole("dialog", { name: "Export" });
    await waitFor(() => expect(dialog).toHaveTextContent(/credential/i), { timeout: 5000 });
  }, 15000);

  it("focuses search and request with keyboard shortcuts", async () => {
    render(<AppRoot />);
    await screen.findByRole("combobox", { name: "Request" }, { timeout: 8000 });

    fireEvent.keyDown(document.body, { key: "/" });
    expect(screen.getByRole("searchbox", { name: "Search topology" })).toHaveFocus();

    fireEvent.keyDown(document.body, { key: "r" });
    expect(screen.getByRole("combobox", { name: "Request" })).toHaveFocus();
  });

  it("loads an example from the menu", async () => {
    render(<AppRoot />);
    await screen.findByRole("combobox", { name: "Request" }, { timeout: 8000 });

    fireEvent.click(screen.getByRole("button", { name: "Examples" }));
    fireEvent.click(screen.getByRole("option", { name: /Broken config/ }));

    const editor = screen.getByRole("textbox", { name: "Nginx configuration" }) as HTMLTextAreaElement;
    await waitFor(() => expect(editor.value).toContain("upstream payments"), { timeout: 4000 });
    await settledIssues("No server declares default_server");
  });

  it("recovers from a crash with the reset screen", async () => {
    const Bomber = () => {
      throw new Error("boom");
    };
    const { ErrorBoundary } = await import("./components/ErrorBoundary");
    const { container } = render(
      <ErrorBoundary language="en" onReset={() => undefined}>
        <Bomber />
      </ErrorBoundary>
    );
    expect(container).toHaveTextContent("Something went wrong");
    expect(container).toHaveTextContent("Reset the workspace");
  });

  it("keeps live tracing active and preserves user-typed requests while editing the config", async () => {
    render(<AppRoot />);
    const input = await screen.findByRole("combobox", { name: "Request" }, { timeout: 8000 });
    await waitFor(() => expect(input).toHaveValue("https://example.com/api/"), { timeout: 4000 });

    fireEvent.change(input, { target: { value: "https://example.com/ws" } });
    const result = await screen.findByRole("region", { name: "Route result" }, { timeout: 6000 });
    await waitFor(() => expect(result).toHaveTextContent(/app_pool/), { timeout: 4000 });

    // Edit the config without touching the request bar: the custom URL and live trace stay active.
    const editor = screen.getByRole("textbox", { name: "Nginx configuration" }) as HTMLTextAreaElement;
    fireEvent.change(editor, { target: { value: `${editor.value}\n# user comment` } });

    await waitFor(() => expect(input).toHaveValue("https://example.com/ws"), { timeout: 2000 });
    await waitFor(() => expect(result).toHaveTextContent(/app_pool/), { timeout: 4000 });
  }, 15000);

  it("supports HTTP method, headers/assumptions drawer, and keyboard shortcuts dialog", async () => {
    render(<AppRoot />);
    await screen.findByRole("combobox", { name: "Request" }, { timeout: 8000 });

    // Method selector
    const methodSelect = screen.getByRole("combobox", { name: "HTTP method" });
    fireEvent.change(methodSelect, { target: { value: "POST" } });
    expect(methodSelect).toHaveValue("POST");

    // Options drawer: headers + filesystem toggle
    fireEvent.click(screen.getByRole("button", { name: "Headers & assumptions" }));
    fireEvent.click(screen.getByRole("button", { name: "+ WebSocket" }));
    expect(screen.getByText(/Upgrade: websocket/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "File missing" }));
    expect(screen.getByRole("radio", { name: "File missing" })).toHaveAttribute("aria-checked", "true");

    // Keyboard shortcuts modal via `?`
    fireEvent.keyDown(document.body, { key: "?" });
    expect(await screen.findByRole("dialog", { name: "Keyboard shortcuts" })).toBeInTheDocument();
  });

  it("searches issues using translated Chinese message and suggestion text", async () => {
    window.localStorage.setItem("ngui-language", "zh");
    render(<AppRoot />);
    await screen.findByRole("combobox", { name: "请求" }, { timeout: 8000 });

    fireEvent.click(screen.getByRole("button", { name: "示例" }));
    fireEvent.click(screen.getByRole("option", { name: /损坏的配置/ }));

    // Wait for the broken config to load and settle, then switch to all issues.
    const editor = screen.getByRole("textbox", { name: "Nginx 配置" }) as HTMLTextAreaElement;
    await waitFor(() => expect(editor.value).toContain("upstream payments"), { timeout: 4000 });
    fireEvent.click(screen.getByRole("button", { name: "配置中的全部问题" }));
    const search = await screen.findByRole("searchbox", { name: "筛选问题…" }, { timeout: 5000 });

    // Search using Chinese words from the rendered message text (not the English messageKey).
    fireEvent.change(search, { target: { value: "未知主机" } });
    await waitFor(() => {
      const items = document.querySelectorAll(".issue-item");
      expect(items.length).toBeGreaterThan(0);
      expect(document.querySelector(".issues")).toHaveTextContent("default_server");
    });

    // Search using Chinese words from the suggestion text.
    fireEvent.change(search, { target: { value: "尾部斜杠" } });
    await waitFor(() => {
      const items = document.querySelectorAll(".issue-item");
      expect(items.length).toBeGreaterThan(0);
      expect(document.querySelector(".issues")).toHaveTextContent("alias");
    });

    // Unmatched query empties the list cleanly.
    fireEvent.change(search, { target: { value: "完全不存在的关键词" } });
    await waitFor(() => expect(document.querySelector(".issues")).toHaveTextContent("未发现问题"));
  }, 15000);

  it("displays effective response headers, status omission, and dropped inherited headers in route results", async () => {
    const HEADER_CONFIG = `
http {
  server {
    listen 80;
    server_name app.example.com;
    add_header Strict-Transport-Security "max-age=31536000" always;
    location /override {
      add_header Cache-Control "no-store";
      return 403;
    }
  }
}`;
    render(<AppRoot />);
    const editor = await screen.findByRole("textbox", { name: "Nginx configuration" }, { timeout: 8000 });
    fireEvent.change(editor, { target: { value: HEADER_CONFIG } });

    const result = await screen.findByRole("region", { name: "Route result" }, { timeout: 6000 });
    await waitFor(() => expect(result).toHaveTextContent("Response headers (add_header)"), { timeout: 5000 });
    expect(result).toHaveTextContent("Cache-Control: no-store");
    expect(result).toHaveTextContent("omitted on 403");
    expect(result).toHaveTextContent("Dropped inherited headers: Strict-Transport-Security");
  }, 15000);

  it("marks non-always add_header entries as selected 2xx/3xx statuses only when upstream status is unknown", async () => {
    const PROXY_HEADER_CONFIG = `
http {
  upstream api { server 10.0.0.1:8080; }
  server {
    listen 80;
    server_name app.example.com;
    location /api {
      add_header X-Frame-Options DENY;
      proxy_pass http://api;
    }
  }
}`;
    render(<AppRoot />);
    const editor = await screen.findByRole("textbox", { name: "Nginx configuration" }, { timeout: 8000 });
    fireEvent.change(editor, { target: { value: PROXY_HEADER_CONFIG } });

    const result = await screen.findByRole("region", { name: "Route result" }, { timeout: 6000 });
    await waitFor(() => expect(result).toHaveTextContent("X-Frame-Options: DENY"), { timeout: 5000 });
    expect(result).toHaveTextContent("selected 2xx/3xx statuses only");
  }, 15000);
});
