import { describe, expect, it } from "vitest";
import { analyze, traceRequest } from "../engine";
import { translate } from "../i18n/translate";
import type { MessageKey } from "../i18n/types";
import { buildCurlCommand, buildMarkdownReport, buildMermaidDiagram, buildTopologyExport } from "./export";

const renderEn = (message: { key: string; params?: Record<string, string | number> }) =>
  translate("en", { key: message.key as MessageKey, params: message.params });

const renderZh = (message: { key: string; params?: Record<string, string | number> }) =>
  translate("zh", { key: message.key as MessageKey, params: message.params });

describe("export redaction and reporting", () => {
  const SECRET_CONFIG = `
http {
  upstream internal_api {
    server 10.24.0.8:8080;
    server [2001:db8:abcd::9]:8080;
  }

  server {
    listen 80;
    listen [::]:80;
    server_name api.corp.internal;

    location /v1/ {
      set $api_secret "super-secret-value";
      proxy_set_header Authorization "Bearer eyJhbGciOiJIUzI1NiJ9";
      proxy_set_header X-Api-Key sk_live_987654321;
      proxy_set_header Cookie $http_cookie;
      proxy_set_header Cookie "a=one; b=second-cookie";
      proxy_pass http://internal_api/backend/;
    }

    location /bounce {
      return 302 https://admin:topsecret@sso.corp.internal/login?token=abc999xyz;
    }

    location /leak {
      return 200 "host=db.corp.internal ip=10.24.0.8 api_key=my_key_777";
    }
  }
}
`;

  it("masks JSON credentials in exported traces", () => {
    const { graph, model } = analyze(
      `http { server { listen 80; location / { return 200 '{"password":"fictional-secret","ok":true}'; } } }`
    );
    const trace = traceRequest(model, {
      scheme: "http",
      host: "example.test",
      port: 80,
      path: "/",
      query: "",
      method: "GET",
      headers: {}
    });
    const options = {
      includeTrace: true,
      includeDirectives: true,
      redact: true,
      language: "en" as const,
      render: renderEn
    };
    const json = buildTopologyExport(graph, trace, options);
    expect(json.route?.outcome.body).toContain('"password":"[REDACTED]"');
    expect(JSON.stringify(json)).not.toContain("fictional-secret");
    expect(buildMarkdownReport(graph, trace, options)).not.toContain("fictional-secret");
  });

  it("redacts IPv4 (without mangling to host-N), IPv6, FQDNs, URL creds, headers, set secrets, and query tokens", () => {
    const { graph, model } = analyze(SECRET_CONFIG);
    const trace = traceRequest(model, {
      scheme: "http",
      host: "api.corp.internal",
      port: 80,
      path: "/v1/orders",
      query: "token=live_tok_123&page=2",
      method: "GET",
      headers: {}
    });

    const exported = buildTopologyExport(graph, trace, {
      includeDirectives: true,
      includeTrace: true,
      redact: true,
      language: "en",
      render: renderEn
    });

    const serialized = JSON.stringify(exported);

    expect(exported.redacted).toBe(true);
    // Original sensitive values must not appear anywhere in the JSON export.
    expect(serialized).not.toContain("second-cookie");
    expect(serialized).not.toContain("10.24.0.8");
    expect(serialized).not.toContain("2001:db8:abcd::9");
    expect(serialized).not.toContain("api.corp.internal");
    expect(serialized).not.toContain("sso.corp.internal");
    expect(serialized).not.toContain("super-secret-value");
    expect(serialized).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(serialized).not.toContain("sk_live_987654321");
    expect(serialized).not.toContain("topsecret");
    expect(serialized).not.toContain("abc999xyz");
    expect(serialized).not.toContain("live_tok_123");

    // IPv4 must be mapped to RFC 5737 192.0.2.x (not overwritten as host-N.redacted).
    expect(serialized).toContain("192.0.2.1");
    expect(serialized).toContain("2001:db8::1");
    expect(serialized).toContain("host-1.redacted");
    expect(serialized).toContain("[REDACTED]");
    // Dynamic nginx variables should remain readable.
    expect(serialized).toContain("$http_cookie");
    // Non-secret query parameter stays intact while token is scrubbed.
    expect(exported.route?.request.args).toBe("token=[REDACTED]&page=2");
    expect(exported.route?.outcome.proxy?.uri).toContain("token=[REDACTED]&page=2");
  });

  it("redacts response bodies and redirect locations on return outcomes", () => {
    const { graph, model } = analyze(SECRET_CONFIG);
    const bodyTrace = traceRequest(model, {
      scheme: "http",
      host: "api.corp.internal",
      port: 80,
      path: "/leak",
      query: "",
      method: "GET",
      headers: {}
    });

    const exported = buildTopologyExport(graph, bodyTrace, {
      includeDirectives: false,
      includeTrace: true,
      redact: true,
      language: "en",
      render: renderEn
    });

    expect(exported.route?.outcome.body).not.toContain("db.corp.internal");
    expect(exported.route?.outcome.body).not.toContain("10.24.0.8");
    expect(exported.route?.outcome.body).not.toContain("my_key_777");
    expect(exported.route?.outcome.body).toContain("192.0.2.");
    expect(exported.route?.outcome.body).toContain("[REDACTED]");
  });

  it("localizes Markdown reports for Chinese and English", () => {
    const { graph, model } = analyze(SECRET_CONFIG);
    const trace = traceRequest(model, {
      scheme: "http",
      host: "api.corp.internal",
      port: 80,
      path: "/v1/items",
      query: "",
      method: "GET",
      headers: {}
    });

    const zhReport = buildMarkdownReport(graph, trace, {
      includeDirectives: false,
      includeTrace: true,
      redact: true,
      language: "zh",
      render: renderZh
    });
    expect(zhReport).toContain("# Nginx 拓扑与分析报告");
    expect(zhReport).toContain("## 路由追踪");
    expect(zhReport).toContain("## 配置问题");
    expect(zhReport).toContain("已脱敏主机名、IP 与凭据");
    expect(zhReport).not.toContain("api.corp.internal");

    const enReport = buildMarkdownReport(graph, trace, {
      includeDirectives: false,
      includeTrace: true,
      redact: false,
      language: "en",
      render: renderEn
    });
    expect(enReport).toContain("# Nginx Topology & Analysis Report");
    expect(enReport).toContain("## Route Trace");
    expect(enReport).toContain("## Issues");
    expect(enReport).toContain("api.corp.internal");
  });

  it("redacts Mermaid topology diagrams and builds valid curl commands", () => {
    const { graph } = analyze(SECRET_CONFIG);
    const diagram = buildMermaidDiagram(graph, { redact: true });
    expect(diagram).toContain("flowchart LR");
    expect(diagram).not.toContain("api.corp.internal");
    expect(diagram).not.toContain("10.24.0.8");
    expect(diagram).toContain("192.0.2.1");

    const curl = buildCurlCommand({
      scheme: "https",
      host: "example.com",
      port: 8443,
      path: "/api/test",
      query: "a=1",
      method: "POST",
      headers: { x_api_key: "demo", upgrade: "websocket" }
    });
    expect(curl).toBe(
      "curl -i -X POST -H 'X-Api-Key: demo' -H 'Upgrade: websocket' 'https://example.com:8443/api/test?a=1'"
    );
  });

  it("exports effective response headers in JSON/Markdown and redacts sensitive response headers", () => {
    const config = `
http {
  server {
    listen 80;
    server_name app.corp.internal;
    add_header Strict-Transport-Security "max-age=31536000" always;
    location /api {
      add_header X-Api-Key "resp-secret-42" always;
      add_header X-Debug-Host "node1.corp.internal";
      return 403;
    }
  }
}`;
    const { graph, model } = analyze(config);
    const trace = traceRequest(model, {
      scheme: "http",
      host: "app.corp.internal",
      port: 80,
      path: "/api",
      query: "",
      method: "GET",
      headers: {}
    });

    const json = buildTopologyExport(graph, trace, {
      includeDirectives: false,
      includeTrace: true,
      redact: true,
      language: "en",
      render: renderEn
    });
    expect(json.route?.outcome.responseHeaders?.effective[0]).toMatchObject({
      name: "X-Api-Key",
      value: "[REDACTED]",
      always: true,
      omittedForStatus: false
    });
    expect(json.route?.outcome.responseHeaders?.effective[1]).toMatchObject({
      name: "X-Debug-Host",
      always: false,
      omittedForStatus: true
    });
    expect(json.route?.outcome.responseHeaders?.effective[1].value).not.toContain("corp.internal");
    expect(json.route?.outcome.responseHeaders?.droppedInherited).toEqual(["Strict-Transport-Security"]);

    const mdZh = buildMarkdownReport(graph, trace, {
      includeDirectives: false,
      includeTrace: true,
      redact: true,
      language: "zh",
      render: renderZh
    });
    expect(mdZh).toContain("### 生效响应头（add_header）");
    expect(mdZh).toContain("X-Api-Key: [REDACTED]");
    expect(mdZh).toContain("403 时省略");
    expect(mdZh).toContain("Strict-Transport-Security");
    expect(mdZh).not.toContain("resp-secret-42");
  });

  it("redacts multi-word set secrets, add_header directives, and FQDN upstreams without mangling version numbers", () => {
    const config = `
http {
  upstream svc.corp.internal {
    server 10.1.2.3:8080;
  }
  server {
    listen 443 ssl http2;
    server_name edge.corp.internal;
    ssl_certificate /etc/ssl/c.crt;
    ssl_certificate_key /etc/ssl/c.key;
    location /proxy {
      set $api_secret "multi word secret token";
      add_header X-Api-Key "header-secret-999" always;
      add_header X-Frame-Options DENY;
      add_header X-Token "\${request_id}-literal42" always;
      proxy_pass http://svc.corp.internal;
    }
  }
}`;
    const { graph, model } = analyze(config);
    const trace = traceRequest(model, {
      scheme: "https",
      host: "edge.corp.internal",
      port: 443,
      path: "/proxy",
      query: "",
      method: "GET",
      headers: {}
    });

    const exported = buildTopologyExport(graph, trace, {
      includeDirectives: true,
      includeTrace: true,
      redact: true,
      language: "en",
      render: renderEn
    });
    const serialized = JSON.stringify(exported);

    expect(serialized).not.toContain("multi word secret token");
    expect(serialized).not.toContain("header-secret-999");
    expect(serialized).not.toContain("svc.corp.internal");
    expect(exported.route?.outcome.proxy?.upstream?.name).not.toContain("corp.internal");
    // nginx version `1.25.1` in server.deprecatedListenHttp2 message must not be mangled into host-N.redacted.
    expect(serialized).toContain("1.25.1");

    const mdEn = buildMarkdownReport(graph, trace, {
      includeDirectives: false,
      includeTrace: true,
      redact: true,
      language: "en",
      render: renderEn
    });
    expect(mdEn).not.toContain("literal42");
    expect(serialized).not.toContain("literal42");
    expect(mdEn).toContain("selected 2xx/3xx statuses only");
    expect(mdEn).toContain("1.25.1");
  });
});
