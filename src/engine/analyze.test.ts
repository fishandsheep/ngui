import { describe, expect, it } from "vitest";
import { analyze, traceRequest } from "./index";

/**
 * Configuration checks. Severity means what nginx means:
 * `error` — nginx refuses to start (or said so in the pasted output),
 * `warning` — it starts, but traffic likely goes somewhere unintended,
 * `info` — maintenance advice and static-analysis limits.
 */

const keys = (config: string) => analyze(config).graph.issues.map((issue) => `${issue.severity}:${issue.messageKey}`);
const has = (config: string, expected: string) => expect(keys(config)).toContain(expected);

it("warns only where a location drops effective inherited security headers", () => {
  const config = (mode: string) => `http {
    add_header_inherit merge;
    add_header X-Frame-Options DENY;
    server {
      listen 80;
      add_header X-Test outer;
      location / { ${mode} return 200; }
    }
  }`;
  const warning = "warning:location.addHeaderOverrides";
  expect(keys(config("add_header X-Local yes;"))).not.toContain(warning);
  expect(keys(config("add_header_inherit on; add_header X-Local yes;"))).toContain(warning);
  expect(keys(config("add_header_inherit off;"))).toContain(warning);
});

it("reports an inherited off mode at the location that loses security headers", () => {
  const issues = keys(`http { server {
    listen 80;
    add_header_inherit off;
    add_header X-Frame-Options DENY;
    location / { location /nested { return 200; } return 200; }
  } }`);
  expect(issues.filter((key) => key === "warning:location.addHeaderOverrides")).toHaveLength(1);
});

it("checks merged CORS headers once where the unsafe pair first applies", () => {
  const warnings = (mode: string) =>
    keys(`http { server {
    listen 80;
    add_header_inherit ${mode};
    add_header Access-Control-Allow-Credentials true;
    location / {
      add_header Access-Control-Allow-Origin $http_origin;
      location /nested { add_header X-Test test; return 200; }
      return 200;
    }
  } }`).filter((key) => key === "warning:security.insecureCorsCredentials");
  expect(warnings("merge")).toHaveLength(1);
  expect(warnings("on")).toHaveLength(0);
  expect(warnings("off")).toHaveLength(0);
});

describe("nginx's own report", () => {
  it("turns [emerg] lines from the dump into error issues at the reported position", () => {
    const dump = [
      "# configuration file /etc/nginx/nginx.conf:",
      "http {",
      "  server {",
      "    listen 880;",
      "  }",
      "}",
      'nginx: [emerg] unknown directive "listen 880" in /etc/nginx/nginx.conf:3'
    ].join("\n");
    const { graph } = analyze(dump);
    const issue = graph.issues.find((candidate) => candidate.messageKey === "nginx.reported");
    expect(issue).toMatchObject({
      severity: "error",
      source: "nginx",
      loc: { file: "/etc/nginx/nginx.conf", fileLine: 3, line: 4 }
    });
    expect(graph.source.nginx.status).toBe("failed");
  });

  it("treats warnings as warnings and a failed test as an error", () => {
    expect(analyze('nginx: [warn] conflicting server name "a" on 0.0.0.0:80, ignored').graph.issues).toEqual([
      expect.objectContaining({ severity: "warning", messageKey: "nginx.reported" })
    ]);
    expect(analyze("nginx: configuration file /etc/nginx/nginx.conf test failed").graph.issues).toEqual([
      expect.objectContaining({ severity: "error", messageKey: "nginx.testFailed" })
    ]);
  });

  it("summarizes a passing self-test for the interface", () => {
    expect(
      analyze(
        "nginx: the configuration file /etc/nginx/nginx.conf syntax is ok\nnginx: configuration file /etc/nginx/nginx.conf test is successful"
      ).graph.source.nginx
    ).toMatchObject({ status: "passed", syntaxOk: true, testPassed: true });
  });

  it("suggests pasting nginx -T output when includes are not expanded", () => {
    has("http { include /etc/nginx/conf.d/*.conf; }", "info:source.includesNotExpanded");
    expect(
      keys("# configuration file /etc/nginx/nginx.conf:\nhttp { include /etc/nginx/conf.d/*.conf; }")
    ).not.toContain("info:source.includesNotExpanded");
  });

  it("reports repeated top-level blocks", () => {
    has("http {} http {}", "error:core.duplicateBlock");
    expect(keys("http {} events {}")).not.toContain("error:core.duplicateBlock");
  });
});

describe("server checks", () => {
  it("flags missing listen and server_name", () => {
    has("http { server { server_name a.example; } }", "warning:server.missingListen");
    has("http { server { listen 80; } }", "info:server.missingServerName");
    expect(keys("stream { server { listen 9001; } }")).not.toContain("info:server.missingServerName");
  });

  it("flags duplicate listen directives and default servers", () => {
    has("http { server { listen 80; listen 80; } }", "warning:server.duplicateListen");
    has(
      "http { server { listen 80 default_server; } server { listen 80 default_server; } }",
      "error:server.duplicateDefaultServer"
    );
    has(
      "http { server { listen 80 backlog=511; } server { listen 80 backlog=511; } }",
      "error:server.duplicateListenOptions"
    );
    expect(keys("http { server { listen 80; } server { listen 80 default_server; } }")).not.toContain(
      "error:server.duplicateDefaultServer"
    );
  });

  it("rejects invalid server names the way nginx does", () => {
    has("http { server { listen 80; server_name *; } }", "error:server.invalidServerName");
    has("http { server { listen 80; server_name w*.example.com; } }", "error:server.invalidServerName");
    has("http { server { listen 80; server_name ~; } }", "error:server.invalidServerName");
    expect(keys("http { server { listen 80; server_name *.example.com _; } }")).not.toContain(
      "error:server.invalidServerName"
    );
  });

  it("evaluates server name regexes", () => {
    has("http { server { listen 80; server_name ~^(a+)+$; } }", "info:server.regexRisky");
    has("http { server { listen 80; server_name ~www\\d+; } }", "info:server.regexUnanchored");
    has("http { server { listen 80; server_name ~(?R)a; } }", "info:server.regexNotEvaluable");
    expect(keys("http { server { listen 80; server_name ~^www\\d+\\.example\\.com$; } }")).not.toContain(
      "info:server.regexUnanchored"
    );
  });

  it("ignores a name that is defined again on the same socket", () => {
    has(
      "http { server { listen 80; server_name a.example; } server { listen 80; server_name a.example; } }",
      "warning:server.duplicateServerName"
    );
    expect(
      keys("http { server { listen 80; server_name a.example; } server { listen 8080; server_name a.example; } }")
    ).not.toContain("warning:server.duplicateServerName");
  });

  it("requires certificates for ssl listeners", () => {
    has("http { server { listen 443 ssl; } }", "error:server.sslMissingCertificate");
    has("http { server { listen 443 ssl; ssl_certificate a.crt; } }", "error:server.sslMissingCertificateKey");
    expect(keys("http { ssl_certificate a.crt; ssl_certificate_key a.key; server { listen 443 ssl; } }")).not.toContain(
      "error:server.sslMissingCertificate"
    );
    has("http { server { listen 443; } }", "warning:server.listen443WithoutSsl");
  });

  it("explains catch-all and default server mechanics", () => {
    has(
      "http { server { listen 80; server_name real.example; } server { listen 80; server_name _; } }",
      "warning:server.catchAllNotDefault"
    );
    has(
      "http { server { listen 80; server_name a.example; } server { listen 80; server_name b.example; } }",
      "info:server.noDefaultServer"
    );
    expect(
      keys("http { server { listen 80; server_name a.example; } server { listen 80 default_server; server_name _; } }")
    ).not.toContain("warning:server.catchAllNotDefault");
  });

  it("warns when a server-level return hides every route", () => {
    has(
      "http { server { listen 80; location / { return 200; } return 301 https://x; } }",
      "warning:server.returnShadowsRoutes"
    );
    expect(keys("http { server { listen 80; return 200; } }")).not.toContain("warning:server.returnShadowsRoutes");
    has("http { server { listen 80; if ($host) { return 200; } } }", "info:server.containsIf");
  });
});

describe("location checks", () => {
  it("rejects duplicate locations", () => {
    has("http { server { listen 80; location /a {} location /a {} } }", "error:location.duplicate");
    expect(keys("http { server { listen 80; location /a {} location = /a {} } }")).not.toContain(
      "error:location.duplicate"
    );
  });

  it("evaluates location regexes and warns about unanchored rewrites", () => {
    has("http { server { listen 80; location ~ (?R) {} } }", "info:location.regexNotEvaluable");
    has("http { server { listen 80; location ~ (.+/)+$ {} } }", "info:location.regexRisky");
    has("http { server { listen 80; location ~ php$ { rewrite .x /y; } } }", "info:location.regexUnanchored");
    has("http { server { listen 80; location / { rewrite .x /y; } } }", "info:location.rewriteUnanchored");
  });

  it("knows that patterns are compared against decoded URIs", () => {
    has("http { server { listen 80; location /a%2Fb {} } }", "info:location.percentInPattern");
  });

  it("flags locations without a handler and the use of `if`", () => {
    has("http { server { listen 80; location / { add_header X y; } } }", "info:location.noHandler");
    expect(
      keys("http { server { listen 80; location / { proxy_pass http://up; } } upstream up { server 127.0.0.1:80; } }")
    ).not.toContain("info:location.noHandler");
    expect(keys("http { server { listen 80; location / { root /srv; } } }")).not.toContain("info:location.noHandler");
    has("http { server { listen 80; location / { if ($x) { return 1; } } } }", "info:location.containsIf");
  });

  it("points at alias traversal and dropped security headers", () => {
    has("http { server { listen 80; location /x { alias /srv/x/; } } }", "warning:location.aliasTraversal");
    expect(keys("http { server { listen 80; location /x/ { alias /srv/x/; } } }")).not.toContain(
      "warning:location.aliasTraversal"
    );

    has(
      `http {
        add_header X-Frame-Options DENY;
        server { listen 80; location /files/ { add_header Cache-Control no-cache; root /srv; } }
      }`,
      "warning:location.addHeaderOverrides"
    );
    expect(
      keys(`http {
        add_header X-Frame-Options DENY;
        server { listen 80; location /files/ { add_header X-Frame-Options DENY; add_header Cache-Control no-cache; root /srv; } }
      }`)
    ).not.toContain("warning:location.addHeaderOverrides");
  });
});

describe("pass and upstream checks", () => {
  it("describes direct targets, regex restrictions and missing resolvers", () => {
    has("http { server { listen 80; location / { proxy_pass http://api:8000; } } }", "info:pass.noUpstreamBlock");
    expect(keys("http { server { listen 80; location / { proxy_pass http://api.internal:8000; } } }")).not.toContain(
      "info:pass.noUpstreamBlock"
    );
    has(
      "http { server { listen 80; location ~ \\.php$ { proxy_pass http://up/index.php; } } }",
      "error:pass.uriInRegexLocation"
    );
    has(
      "http { server { listen 80; location / { proxy_pass http://$backend; } } }",
      "warning:pass.variableWithoutResolver"
    );
    expect(
      keys("http { resolver 127.0.0.1; server { listen 80; location / { proxy_pass http://$backend; } } }")
    ).not.toContain("warning:pass.variableWithoutResolver");
    expect(
      keys(
        "http { map $host $backend { default up; } server { listen 80; location / { proxy_pass http://$backend; } } upstream up { server 127.0.0.1:80; } }"
      )
    ).not.toContain("warning:pass.variableWithoutResolver");
  });

  it("checks upstream health and bookkeeping", () => {
    has("http { upstream a {} }", "warning:upstream.empty");
    has(
      "http { upstream a { server 127.0.0.1:80; } upstream a { server 127.0.0.2:80; } }",
      "error:upstream.duplicateName"
    );
    has("http { upstream a { server 127.0.0.1:80; server 127.0.0.1:80; } }", "warning:upstream.duplicateBackend");
    has("http { upstream a { server 127.0.0.1:80 down; } }", "warning:upstream.allDown");
    has("http { upstream a { server 127.0.0.1:80 backup; } }", "info:upstream.backupOnly");
    has(
      "http { upstream unused { server 127.0.0.1:80; } server { listen 80; location / { proxy_pass http://other; } } }",
      "info:upstream.unused"
    );
    expect(
      keys(
        "http { server { listen 80; location / { proxy_pass http://a; } } upstream a { server 127.0.0.1:80 weight=2; } }"
      )
    ).not.toContain("info:upstream.unused");
  });

  it("keeps upstreams reachable through a map in use", () => {
    expect(
      keys(
        "http { map $host $backend { default up; } server { listen 80; location / { proxy_pass http://$backend; } } upstream up { server 127.0.0.1:80; } }"
      )
    ).not.toContain("info:upstream.unused");
  });
});

describe("TLS and secret scanning", () => {
  it("warns about insecure protocols", () => {
    has(
      "http { server { listen 443 ssl; ssl_certificate a; ssl_certificate_key b; ssl_protocols TLSv1 TLSv1.2; } }",
      "warning:tls.insecureProtocols"
    );
    expect(
      keys(
        "http { server { listen 443 ssl; ssl_certificate a; ssl_certificate_key b; ssl_protocols TLSv1.2 TLSv1.3; } }"
      )
    ).not.toContain("warning:tls.insecureProtocols");
  });

  it("detects embedded credentials", () => {
    const flagged = [
      'http { server { listen 80; location / { proxy_pass http://up; proxy_set_header Authorization "Bearer eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0"; } } upstream up { server 127.0.0.1:80; } }',
      "http { server { listen 80; set $api_key 9f8a7b6c5d4e3f2a1b0c; location / { return 200; } } }",
      "http { server { listen 80; location / { proxy_pass http://user:hunter2@internal:8080; } } }"
    ];
    for (const config of flagged) has(config, "warning:secret.embeddedCredential");

    const clean = [
      "http { server { listen 80; proxy_set_header Authorization $upstream_token; location / { return 200; } } }",
      "http { server { listen 80; set $prefix /api; location / { return 200; } } }"
    ];
    for (const config of clean) expect(keys(config)).not.toContain("warning:secret.embeddedCredential");
  });
});

describe("issue presentation", () => {
  it("orders by severity and links findings to the canvas", () => {
    const config = `http {
      server { listen 80; server_name a.example;
        location /api/ { proxy_pass http://up/v1/; }
        location / { add_header X-Test y; }
      }
      upstream up { server 127.0.0.1:8080; }
    }`;
    const { graph } = analyze(config);
    const severities = graph.issues.map((issue) => issue.severity);
    const firstInfo = severities.indexOf("info");
    expect(severities.slice(0, firstInfo)).toEqual(
      severities.slice(0, firstInfo).filter((severity) => severity !== "info")
    );
    for (const issue of graph.issues) {
      // Some findings (pass directives) connect to the canvas through an edge rather than a node.
      expect(
        (issue.relatedNodeIds?.length ?? 0) + (issue.relatedEdgeIds?.length ?? 0),
        issue.messageKey
      ).toBeGreaterThan(0);
      for (const id of issue.relatedNodeIds ?? []) expect(graph.nodes.some((node) => node.id === id)).toBe(true);
      for (const id of issue.relatedEdgeIds ?? []) expect(graph.edges.some((edge) => edge.id === id)).toBe(true);
    }
    const proxyPass = graph.issues.find((issue) => issue.messageKey === "location.proxyPassUriWithPrefix");
    expect(
      proxyPass?.relatedEdgeIds?.some((id) => graph.edges.find((edge) => edge.id === id)?.label === "proxy_pass")
    ).toBe(true);
  });

  it("scales to the target size of ten thousand lines", () => {
    const lines: string[] = ["http {"];
    for (let server = 0; server < 150; server += 1) {
      lines.push("  server {");
      lines.push(`    listen 80;`);
      lines.push(`    server_name host${server}.example.com;`);
      for (let location = 0; location < 6; location += 1) {
        lines.push(`    location /p${location}/ {`);
        lines.push(`      proxy_set_header Host $host;`);
        lines.push(`      proxy_pass http://pool${server % 40};`);
        lines.push("    }");
      }
      lines.push("  }");
    }
    for (let pool = 0; pool < 40; pool += 1) {
      lines.push(`  upstream pool${pool} {`);
      lines.push(`    server 10.0.${Math.floor(pool / 40)}.${pool}:8080 weight=2;`);
      lines.push(`    server 10.1.0.${pool}:8080;`);
      lines.push("  }");
    }
    lines.push("}");
    const config = lines.join("\n");
    expect(config.split("\n").length).toBeGreaterThan(1200);

    const started = performance.now();
    const { graph, model } = analyze(config);
    const analysisMs = performance.now() - started;

    const traceStarted = performance.now();
    const trace = traceRequest(model, {
      scheme: "http",
      host: "host7.example.com",
      port: 80,
      path: "/p3/x",
      query: "",
      method: "GET",
      headers: {}
    });
    const traceMs = performance.now() - traceStarted;

    expect(graph.nodes.length).toBeGreaterThan(1000);
    expect(trace.outcome.kind).toBe("proxy");
    expect(analysisMs).toBeLessThan(600);
    expect(traceMs).toBeLessThan(20);

    // Repeated analysis is deterministic, which the export and the canvas rely on.
    expect(analyze(config).graph.nodes.map((node) => node.id)).toEqual(graph.nodes.map((node) => node.id));
  });

  it("detects weak CORS origin regexes in both map and if, while accepting strict patterns", () => {
    const insecure = `
http {
  map $http_origin $cors_ok {
    default "";
    ~*^https://example.com$ $http_origin;
    ~*trusted\\.org $http_origin;
    ~*^https://a\\.com|https://b\\.com$ $http_origin;
    ~*^https://.*\\.example\\.com$ $http_origin;
  }
  map \${http_referer} $ref_ok {
    default 0;
    ~*evil\\.org 1;
  }
  server {
    listen 80;
    server_name api.example.com;
    location /a {
      if ($http_origin ~* ^https?://app.example.com$) {
        add_header Access-Control-Allow-Origin $http_origin always;
        add_header Access-Control-Allow-Credentials true always;
      }
      return 200;
    }
    location /strict-guard {
      if ($http_origin ~* ^https://app\\.example\\.com$) {
        add_header Access-Control-Allow-Origin $http_origin always;
        add_header Access-Control-Allow-Credentials true always;
      }
      return 200;
    }
    location /exact-guard {
      if ($http_origin = "https://app.example.com") {
        add_header Access-Control-Allow-Origin $http_origin always;
        add_header Access-Control-Allow-Credentials true always;
      }
      return 200;
    }
    location /weak-guard {
      if ($http_origin != "") {
        add_header Access-Control-Allow-Origin $http_origin always;
        add_header Access-Control-Allow-Credentials true always;
      }
      return 200;
    }
  }
}`;
    const issues = analyze(insecure).graph.issues;
    const insecureCodes = issues.filter((i) => i.messageKey === "security.insecureCorsRegex");
    // Four weak map $http_origin patterns + one braced map ${http_referer} + one weak if regex = 6.
    expect(insecureCodes).toHaveLength(6);
    // Both the weak-regex if (/a) and non-allowlist if (/weak-guard) MUST flag insecureCorsCredentials,
    // while strict regex (/strict-guard) and exact match (/exact-guard) stay clean.
    const credIssues = issues.filter((i) => i.messageKey === "security.insecureCorsCredentials");
    expect(credIssues).toHaveLength(2);

    const secure = `
http {
  map $http_origin $cors_ok {
    default "";
    ~*^https://([a-z0-9-]+\\.)?example\\.com$ $http_origin;
  }
  server {
    listen 80;
    server_name api.example.com;
    location / {
      if ($http_origin ~* ^https://app\\.example\\.com$) {
        add_header Access-Control-Allow-Origin $http_origin always;
      }
      return 200;
    }
  }
}`;
    expect(analyze(secure).graph.issues.some((i) => i.messageKey === "security.insecureCorsRegex")).toBe(false);
  });

  it("detects Access-Control-Allow-Credentials true with wildcard or unguarded $http_origin", () => {
    const badWildcard = `
http {
  server {
    listen 80;
    server_name api.example.com;
    location /wild {
      add_header Access-Control-Allow-Origin * always;
      add_header Access-Control-Allow-Credentials true always;
      return 200;
    }
    location /reflect {
      add_header Access-Control-Allow-Origin $http_origin;
      add_header Access-Control-Allow-Credentials true;
      return 200;
    }
    location /safe {
      add_header Access-Control-Allow-Origin $cors_origin always;
      add_header Access-Control-Allow-Credentials true always;
      return 200;
    }
  }
}`;
    const credIssues = analyze(badWildcard).graph.issues.filter(
      (i) => i.messageKey === "security.insecureCorsCredentials"
    );
    expect(credIssues).toHaveLength(2);
    expect(credIssues.map((i) => i.params?.origin)).toEqual(["*", "$http_origin"]);
  });

  it("detects valid_referers none, autoindex on, and deprecated listen ... http2", () => {
    const config = `
http {
  server {
    listen 443 ssl http2;
    server_name cdn.example.com;
    ssl_certificate /etc/ssl/c.crt;
    ssl_certificate_key /etc/ssl/c.key;

    location /media/ {
      valid_referers none blocked server_names *.example.com;
      autoindex on;
      root /srv/media;
    }
    location /safe/ {
      valid_referers server_names *.example.com;
      autoindex off;
      root /srv/safe;
    }
  }
}`;
    const issues = analyze(config).graph.issues;
    expect(issues.filter((i) => i.messageKey === "security.validReferersNone")).toHaveLength(1);
    expect(issues.filter((i) => i.messageKey === "security.autoindexOn")).toHaveLength(1);
    expect(issues.filter((i) => i.messageKey === "server.deprecatedListenHttp2")).toHaveLength(1);
  });
});
