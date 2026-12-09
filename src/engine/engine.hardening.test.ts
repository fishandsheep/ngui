import { describe, expect, it, vi } from "vitest";
import { analyze, suggestRequests, traceRequest } from "./index";
import { traceRequestSafe, TRACE_TIMEOUT_MS, disposeTraceWorker } from "./traceClient";
import { buildCurlCommand, buildMarkdownReport, buildMermaidDiagram, buildTopologyExport } from "../lib/export";
import type { RouteRequest } from "./types";

const req = (path: string, overrides: Partial<RouteRequest> = {}): RouteRequest => ({
  scheme: "http",
  host: "app.example.com",
  port: 80,
  path,
  query: "",
  method: "GET",
  headers: {},
  ...overrides
});

describe("engine semantic & security hardening", () => {
  it("resolves included server blocks in real nginx -T dumps", () => {
    const dump = [
      "# configuration file /etc/nginx/nginx.conf:",
      "http {",
      "  include /etc/nginx/conf.d/*.conf;",
      "}",
      "# configuration file /etc/nginx/conf.d/app.conf:",
      "upstream backend_api {",
      "  server 10.0.0.10:8080;",
      "}",
      "server {",
      "  listen 80;",
      "  server_name app.example.com;",
      "  location /v1/ {",
      "    proxy_pass http://backend_api;",
      "  }",
      "}"
    ].join("\n");

    const { model, graph } = analyze(dump);
    expect(model.httpServers).toHaveLength(1);
    expect(graph.source.files).toHaveLength(2);
    expect(graph.source.files[1].startLine).toBe(6);
    const trace = traceRequest(model, req("/v1/users"));
    expect(trace.status).toBe("routed");
    expect(trace.outcome).toMatchObject({
      kind: "proxy",
      proxy: { target: "backend_api", uri: "/v1/users" }
    });
  });

  it("handles dual-stack IPv4+IPv6 default_server and unix socket listens accurately", () => {
    const config = `http {
      server {
        listen 80 default_server;
        listen [::]:80 default_server;
        listen unix:/run/nginx.sock;
        server_name app.example.com;
        location / { return 200 "ok"; }
      }
    }`;
    const { model, graph } = analyze(config);
    expect(graph.issues.map((i) => i.messageKey)).not.toContain("server.duplicateDefaultServer");
    const unixListen = model.httpServers[0].listens.find((l) => l.address.startsWith("unix:"));
    expect(unixListen?.port).toBeUndefined();
  });

  it("traces HTTP servers with an implicit listen 80", () => {
    const { model } = analyze(`http { server { server_name app.example.com; location / { return 200 "implicit"; } } }`);
    const trace = traceRequest(model, req("/"));
    expect(trace.outcome).toMatchObject({ kind: "return", status: 200, body: "implicit" });
  });

  it("evaluates single-argument if ($var) accurately for empty, zero, truthy, and unknown values", () => {
    const config = `http {
      server {
        listen 80;
        server_name app.example.com;
        location /empty { set $flag ""; if ($flag) { return 403; } return 200 "pass"; }
        location /zero { set $flag 0; if ($flag) { return 403; } return 200 "pass"; }
        location /one { set $flag 1; if ($flag) { return 403; } return 200 "pass"; }
        location /braced { set $flag 1; if (\${flag}) { return 418; } return 200 "pass"; }
        location /unknown { if ($remote_addr) { return 403; } return 200 "pass"; }
      }
    }`;
    const { model } = analyze(config);
    expect(traceRequest(model, req("/empty")).outcome.status).toBe(200);
    expect(traceRequest(model, req("/zero")).outcome.status).toBe(200);
    expect(traceRequest(model, req("/one")).outcome.status).toBe(403);
    expect(traceRequest(model, req("/braced")).outcome.status).toBe(418);
    const unknownTrace = traceRequest(model, req("/unknown"));
    expect(unknownTrace.confidence).toBe("low");
    expect(unknownTrace.alternatives.length).toBeGreaterThan(0);
  });

  it("supports braced ${var} interpolation and location regex captures", () => {
    const config = `http {
      upstream users_api { server 10.0.0.2:8080; }
      server {
        listen 80;
        server_name app.example.com;
        set $svc users_api;
        location ~ ^/users/(?<uid>\\d+)$ {
          proxy_pass http://\${svc}/profile/\${uid};
        }
      }
    }`;
    const { model } = analyze(config);
    const trace = traceRequest(model, req("/users/42"));
    expect(trace.outcome).toMatchObject({
      kind: "proxy",
      proxy: { target: "users_api", uri: "/profile/42" }
    });
  });

  it("auto-redirects trailing-slash proxy locations even when location / exists", () => {
    const config = `http {
      upstream api { server 10.0.0.1:8080; }
      server {
        listen 80;
        server_name app.example.com;
        location / { return 200 "root"; }
        location /api/ { proxy_pass http://api; }
      }
    }`;
    const { model } = analyze(config);
    const trace = traceRequest(model, req("/api"));
    expect(trace.outcome).toMatchObject({ kind: "redirect", status: 301, location: "http://app.example.com/api/" });
  });

  it("runs try_files before fastcgi_pass and honors interactive filesystem assumptions", () => {
    const config = `http {
      server {
        listen 80;
        server_name app.example.com;
        root /srv/www;
        location ~ \\.php$ {
          try_files $uri =404;
          fastcgi_pass unix:/run/php-fpm.sock;
        }
      }
    }`;
    const { model } = analyze(config);
    const exists = traceRequest(model, req("/index.php", { assumptions: { filesystem: "exists" } }));
    expect(exists.outcome).toMatchObject({
      kind: "proxy",
      proxy: { protocol: "fastcgi", target: "unix:/run/php-fpm.sock" }
    });
    expect(exists.alternatives).toHaveLength(0);

    const missing = traceRequest(model, req("/index.php", { assumptions: { filesystem: "missing" } }));
    expect(missing.outcome).toMatchObject({ kind: "not-found", status: 404 });
    expect(missing.alternatives).toHaveLength(0);
  });

  it("enforces standalone deny all and permits HEAD under limit_except GET", () => {
    const config = `http {
      upstream reader { server 10.0.0.1:80; }
      server {
        listen 80;
        server_name app.example.com;
        location ~ /\\.ht { deny all; }
        location /read {
          limit_except GET { deny all; }
          proxy_pass http://reader;
        }
      }
    }`;
    const { model } = analyze(config);
    expect(traceRequest(model, req("/.htaccess")).outcome).toMatchObject({ kind: "forbidden", status: 403 });
    expect(traceRequest(model, req("/read", { method: "HEAD" })).outcome).toMatchObject({ kind: "proxy" });
    expect(traceRequest(model, req("/read", { method: "POST" })).outcome).toMatchObject({
      kind: "forbidden",
      status: 403
    });
  });

  it("prevents phantom redirects after server rewrites, cyclic map overflows, and fork explosions", () => {
    const serverRewrite = `http {
      server {
        listen 80;
        server_name app.example.com;
        rewrite ^/old/(.*)$ /new/$1;
        location /new/ { return 200 "reached"; }
      }
    }`;
    const srTrace = traceRequest(analyze(serverRewrite).model, req("/old/1"));
    expect(srTrace.outcome).toMatchObject({ kind: "return", status: 200, body: "reached" });
    expect(srTrace.steps.filter((s) => s.phase === "location")).toHaveLength(1);

    const cyclicMap = `http {
      map $b $a { default $b; }
      map $a $b { default $a; }
      server { listen 80; server_name app.example.com; location / { return 200 $a; } }
    }`;
    expect(() => traceRequest(analyze(cyclicMap).model, req("/"))).not.toThrow();

    const manyIfs = `http { server { listen 80; server_name app.example.com; location / { ${Array.from({ length: 40 }, (_, i) => `if ($http_x_${i}) { set $v${i} 1; }`).join(" ")} return 200 "ok"; } } }`;
    const start = performance.now();
    const trace = traceRequest(analyze(manyIfs).model, req("/"));
    expect(performance.now() - start).toBeLessThan(200);
    expect(trace.alternatives.length).toBeLessThanOrEqual(16);
  });

  it("catches Gixy-class security checks and fixed static analysis rules", () => {
    const keys = (cfg: string) => analyze(cfg).graph.issues.map((i) => `${i.severity}:${i.messageKey}`);

    // CRLF injection via $uri in return / add_header
    expect(keys("http { server { listen 80; location / { return 302 https://a.example$uri; } } }")).toContain(
      "warning:security.crlfInjection"
    );
    expect(
      keys("http { server { listen 80; location / { return 302 https://a.example$request_uri; } } }")
    ).not.toContain("warning:security.crlfInjection");

    // SSRF via client-controlled proxy_pass host
    expect(
      keys("http { resolver 1.1.1.1; server { listen 80; location / { proxy_pass http://$arg_target; } } }")
    ).toContain("warning:security.ssrfProxyPass");

    // Host spoofing via $http_host
    expect(
      keys(
        "http { server { listen 80; location / { proxy_set_header Host $http_host; proxy_pass http://127.0.0.1:80; } } }"
      )
    ).toContain("warning:security.hostSpoofing");

    // allow without deny all
    expect(keys("http { server { listen 80; location /admin { allow 10.0.0.0/8; return 200; } } }")).toContain(
      "warning:security.allowWithoutDeny"
    );
    expect(
      keys("http { server { listen 80; location /admin { allow 10.0.0.0/8; deny all; return 200; } } }")
    ).not.toContain("warning:security.allowWithoutDeny");

    // if is evil inside location
    expect(
      keys("http { server { listen 80; location / { if ($http_x) { proxy_pass http://127.0.0.1:80; } } } }")
    ).toContain("warning:location.ifIsEvil");

    // proxy_set_header inheritance override
    expect(
      keys(`http {
        proxy_set_header Host $host;
        server { listen 80; location /api { proxy_set_header X-Custom 1; proxy_pass http://127.0.0.1:80; } }
      }`)
    ).toContain("warning:location.proxySetHeaderOverrides");

    // add_header missing always on security header
    expect(
      keys("http { server { listen 80; add_header X-Frame-Options DENY; location / { return 200; } } }")
    ).toContain("info:security.addHeaderMissingAlways");
    expect(
      keys("http { server { listen 80; add_header X-Frame-Options DENY always; location / { return 200; } } }")
    ).not.toContain("info:security.addHeaderMissingAlways");

    // merge_slashes off
    expect(keys("http { merge_slashes off; server { listen 80; location / { return 200; } } }")).toContain(
      "warning:security.mergeSlashesOff"
    );

    // ip_hash + backup and keepalive without http 1.1
    expect(keys("http { upstream u { ip_hash; server 10.0.0.1:80; server 10.0.0.2:80 backup; } }")).toContain(
      "error:upstream.ipHashWithBackup"
    );
    expect(
      keys(
        "http { upstream u { server 10.0.0.1:80; keepalive 16; } server { listen 80; location / { proxy_pass http://u; } } }"
      )
    ).toContain("warning:upstream.keepaliveMissingHttp11");

    // proxy_pass URI inside regex location even when upstream exists
    expect(
      keys(
        "http { upstream u { server 10.0.0.1:80; } server { listen 80; location ~ ^/api { proxy_pass http://u/v1/; } } }"
      )
    ).toContain("error:pass.uriInRegexLocation");

    // location /a + location ^~ /a duplicate
    expect(keys("http { server { listen 80; location /a { return 200; } location ^~ /a { return 200; } } }")).toContain(
      "error:location.duplicate"
    );

    // listen 443 quic should NOT trigger listen443WithoutSsl
    expect(keys("http { server { listen 443 quic; ssl_certificate a; ssl_certificate_key b; } }")).not.toContain(
      "warning:server.listen443WithoutSsl"
    );

    // Authorization with $variable should NOT trigger embeddedCredential
    expect(
      keys(
        'http { server { listen 80; location / { proxy_set_header Authorization "Bearer $token"; proxy_pass http://127.0.0.1:80; } } }'
      )
    ).not.toContain("warning:secret.embeddedCredential");
  });

  it("does not run ReDoS fallback on the main thread when the worker times out", async () => {
    vi.useFakeTimers();
    const originalWorker = globalThis.Worker;
    const terminated = vi.fn();
    class HungWorker {
      onmessage: ((event: MessageEvent) => void) | null = null;
      onerror: ((event: ErrorEvent) => void) | null = null;
      postMessage() {
        // Never responds (simulates catastrophic regex backtracking).
      }
      terminate = terminated;
    }
    globalThis.Worker = HungWorker as unknown as typeof Worker;
    const fallback = vi.fn(() => {
      throw new Error("fallback must NOT run on timeout");
    });

    try {
      const promise = traceRequestSafe("http {}", req("/"), fallback);
      vi.advanceTimersByTime(TRACE_TIMEOUT_MS + 10);
      const result = await promise;
      expect(result.timedOut).toBe(true);
      expect(result.trace.outcome.kind).toBe("unknown");
      expect(result.trace.limitations[0]?.key).toBe("trace.limit.timeout");
      expect(fallback).not.toHaveBeenCalled();
      expect(terminated).toHaveBeenCalled();
    } finally {
      disposeTraceWorker();
      globalThis.Worker = originalWorker;
      vi.useRealTimers();
    }
  });

  it("generates suggestions, redacted JSON, Markdown, Mermaid, and curl commands", () => {
    const cfg = `http {
      upstream app { server 10.20.30.40:8080; }
      server {
        listen 443 ssl;
        server_name secret.corp.internal;
        ssl_certificate /etc/ssl/a.crt;
        ssl_certificate_key /etc/ssl/a.key;
        location /api/ { proxy_pass http://app; proxy_set_header Authorization "Bearer supersecrettoken123"; }
      }
    }`;
    const { model, graph } = analyze(cfg);
    const suggestions = suggestRequests(model);
    expect(suggestions[0]).toMatchObject({ scheme: "https", host: "secret.corp.internal", port: 443, path: "/api/" });

    const trace = traceRequest(model, suggestions[0]);
    const render = (m: { key: string }) => m.key;

    const redacted = buildTopologyExport(graph, trace, {
      includeDirectives: true,
      includeTrace: true,
      redact: true,
      language: "en",
      render
    });
    const serialized = JSON.stringify(redacted);
    expect(serialized).not.toContain("secret.corp.internal");
    expect(serialized).not.toContain("10.20.30.40");
    expect(serialized).not.toContain("supersecrettoken123");

    const md = buildMarkdownReport(graph, trace, {
      includeDirectives: false,
      includeTrace: true,
      redact: true,
      language: "en",
      render
    });
    expect(md).toContain("# Nginx Topology & Analysis Report");
    expect(md).not.toContain("secret.corp.internal");

    const mmd = buildMermaidDiagram(graph, { redact: true });
    expect(mmd).toContain("flowchart LR");
    expect(mmd).not.toContain("secret.corp.internal");

    const curl = buildCurlCommand({
      scheme: "https",
      host: "api.example.com",
      port: 8443,
      path: "/v1/orders",
      query: "limit=5",
      method: "POST",
      headers: { x_forwarded_proto: "https" }
    });
    expect(curl).toContain("-X POST");
    expect(curl).toContain("X-Forwarded-Proto: https");
    expect(curl).toContain("https://api.example.com:8443/v1/orders?limit=5");
  });
});
