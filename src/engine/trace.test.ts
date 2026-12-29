import { describe, expect, it } from "vitest";
import { translate } from "../i18n";
import { analyze, traceRequest, type RouteRequest, type RouteTrace, type TopologyGraph } from "./index";

/**
 * Each test states what nginx does for a construct and checks that the
 * engine reaches the same conclusion, with the same explanation.
 */

const http = (path: string, extra: Partial<RouteRequest> = {}): RouteRequest => ({
  scheme: "http",
  host: "a.example",
  port: 80,
  path,
  query: "",
  method: "GET",
  headers: {},
  ...extra
});

function run(config: string, request: RouteRequest) {
  const { model, graph } = analyze(config);
  const trace = traceRequest(model, request);
  return {
    trace,
    graph,
    text: (message: { key: string; params?: Record<string, string | number> }) => translate("en", message as never)
  };
}

const stepsOf = (trace: RouteTrace, phase: RouteTrace["steps"][number]["phase"]) =>
  trace.steps.filter((step) => step.phase === phase);

describe("virtual server selection", () => {
  const vhosts = `http {
    server { listen 80; server_name app.example.com; location / { return 200; } }
    server { listen 80; server_name *.wild.example.com; location / { return 200; } }
    server { listen 80; server_name .dot.example.com; location / { return 200; } }
    server { listen 80; server_name mail.*; location / { return 200; } }
    server { listen 80; server_name ~^shop\\d+\\.example\\.com$; location / { return 200; } }
    server { listen 80 default_server; server_name fallback.example.com; location / { return 200; } }
  }`;

  it("prefers exact names and ignores case", () => {
    const { trace } = run(vhosts, http("/", { host: "APP.example.com" }));
    expect(trace.server).toMatchObject({ reason: "exact", matchedName: "app.example.com", peers: 6 });
  });

  it("matches wildcard names at dot boundaries only", () => {
    expect(run(vhosts, http("/", { host: "x.wild.example.com" })).trace.server?.reason).toBe("wildcard-head");
    expect(run(vhosts, http("/", { host: "a.b.wild.example.com" })).trace.server?.reason).toBe("wildcard-head");
    expect(run(vhosts, http("/", { host: "wild.example.com" })).trace.server?.reason).not.toBe("wildcard-head");
    // `.dot.example.com` acts as an exact match for the bare domain and a leading wildcard for subdomains.
    expect(run(vhosts, http("/", { host: "dot.example.com" })).trace.server?.reason).toBe("exact");
    expect(run(vhosts, http("/", { host: "sub.dot.example.com" })).trace.server?.reason).toBe("wildcard-head");
    expect(run(vhosts, http("/", { host: "mail.example.org" })).trace.server?.reason).toBe("wildcard-tail");
    expect(run(vhosts, http("/", { host: "webmail.example.org" })).trace.server?.reason).not.toBe("wildcard-tail");
  });

  it("tries regex names after wildcards and exposes their captures", () => {
    const config = `http { server { listen 80; server_name ~^(?<sub>shop\\d+)\\.example\\.com$; location / { return 200 "sub=$sub"; } } }`;
    const { trace } = run(config, http("/", { host: "shop7.example.com" }));
    expect(trace.server?.reason).toBe("regex");
    expect(trace.outcome).toMatchObject({ kind: "return", status: 200, body: "sub=shop7" });
  });

  it("falls back to the default_server flag, then to the first listed server", () => {
    expect(run(vhosts, http("/", { host: "unknown.example.net" })).trace.server).toMatchObject({
      reason: "default-server",
      names: ["fallback.example.com"]
    });
    const first = `http { server { listen 80; server_name a.example; location / { return 200; } } server { listen 80; server_name b.example; location / { return 200; } } }`;
    expect(run(first, http("/", { host: "unknown.example" })).trace.server).toMatchObject({
      reason: "first-listed",
      names: ["a.example"]
    });
    const single = `http { server { listen 80; server_name a.example; location / { return 200; } } }`;
    expect(run(single, http("/", { host: "unknown.example" })).trace.server?.reason).toBe("only-server");
  });

  it("treats `_` as an ordinary name, so it only catches traffic when default", () => {
    const config = `http { server { listen 80; server_name real.example; location / { return 200; } } server { listen 80; server_name _; return 404; } }`;
    const { trace, graph } = run(config, http("/", { host: "unknown.example" }));
    expect(trace.outcome.status).toBe(200);
    expect(trace.server?.names).toEqual(["real.example"]);
    expect(graph.issues.some((issue) => issue.messageKey === "server.catchAllNotDefault")).toBe(true);
  });

  it("explains when nothing listens on the port", () => {
    const { trace } = run(
      `http { server { listen 80; location / { return 200; } } } stream { server { listen 9001; proxy_pass tcp; } }`,
      http("/", { port: 9000 })
    );
    expect(trace.status).toBe("no-server");
    expect(trace.summary.key).toBe("trace.noServer.title");
    expect(trace.summary.params).toMatchObject({ port: 9000, ports: "80" });
    expect(
      run(`http {} stream { server { listen 9001; proxy_pass tcp; } }`, http("/", { port: 9001 })).trace.summary.key
    ).toBe("trace.noServer.streamPort");
    expect(run(`stream { server { listen 9001; proxy_pass tcp; } }`, http("/", { port: 9001 })).trace.summary.key).toBe(
      "trace.noServer.noHttp"
    );
  });

  it("rejects scheme mismatches the way nginx does", () => {
    const plain = run(
      `http { server { listen 80; location / { return 200; } } }`,
      http("/", { scheme: "https" })
    ).trace;
    expect(plain.outcome).toMatchObject({ kind: "rejected", reason: { key: "trace.server.sslMismatchHttps" } });
    expect(plain.outcome.status).toBeUndefined();

    const tlsConfig = `http { server { listen 443 ssl; ssl_certificate a.crt; ssl_certificate_key a.key; location / { return 200; } } }`;
    expect(run(tlsConfig, http("/", { scheme: "https", port: 443 })).trace.outcome.status).toBe(200);
    expect(run(tlsConfig, http("/", { port: 443 })).trace.outcome).toMatchObject({
      kind: "rejected",
      status: 400,
      reason: { key: "trace.server.sslMismatchHttp" }
    });
  });

  it("answers with the default server when no Host is sent", () => {
    const { trace } = run(vhosts, http("/", { host: "" }));
    expect(trace.server).toMatchObject({ reason: "default-server" });
    expect(stepsOf(trace, "server")[0].details[0].key).toBe("trace.server.noHost");
  });
});

describe("location selection", () => {
  it("follows nginx precedence: exact, longest prefix, first regex, remembered prefix", () => {
    const config = `http { server { listen 80; server_name a.example;
      location / { return 200 "root"; }
      location = /exact { return 200 "exact"; }
      location /api { return 200 "api"; }
      location /api/v1 { return 200 "api-v1"; }
      location ~ ^/api/v\\d+/old$ { return 200 "regex-old"; }
      location ~* \\.(JPG|png)$ { return 200 "regex-image"; }
    } }`;
    const body = (path: string) => run(config, http(path)).trace.outcome.body;
    expect(body("/exact")).toBe("exact");
    expect(body("/api/v1/x")).toBe("api-v1");
    expect(body("/api/v2/old")).toBe("regex-old");
    expect(body("/api/v1/old")).toBe("regex-old");
    expect(body("/assets/logo.JPG")).toBe("regex-image");
    expect(body("/other")).toBe("root");
    // Prefix matching is a plain string prefix, a classic surprise.
    expect(body("/apix")).toBe("api");
  });

  it("lets the longest prefix win over regexes only when it uses ^~", () => {
    const config = `http { server { listen 80; server_name a.example;
      location ^~ /assets { return 200 "priority"; }
      location /assets/images { return 200 "images"; }
      location ~ \\.(jpg|php)$ { return 200 "regex"; }
    } }`;
    const { trace } = run(config, http("/assets/logo.jpg"));
    expect(trace.outcome.body).toBe("priority");
    expect(stepsOf(trace, "location")[0].details.some((detail) => detail.key === "trace.location.regexSkipped")).toBe(
      true
    );
    // A longer plain prefix is remembered but regexes are still checked first.
    expect(run(config, http("/assets/images/logo.jpg")).trace.outcome.body).toBe("regex");
  });

  it("searches nested locations inside the matched prefix", () => {
    const config = `http { server { listen 80; server_name a.example;
      location /api { location /api/v2 { return 200 "v2"; } location ~ /api/deprecated$ { return 410; } return 200 "api"; }
      location ~ ^/api/external$ { return 200 "outer-regex"; }
    } }`;
    expect(run(config, http("/api/v2/x")).trace.outcome.body).toBe("v2");
    expect(run(config, http("/api/other")).trace.outcome.body).toBe("api");
    expect(run(config, http("/api/deprecated")).trace.outcome.status).toBe(410);
    // An outer regex outranks a nested prefix match but not a nested regex.
    expect(run(config, http("/api/external")).trace.outcome.body).toBe("outer-regex");
    const chain = stepsOf(run(config, http("/api/v2/x")).trace, "location")[0];
    expect(chain.title.params).toMatchObject({ location: "/api › /api/v2" });
    expect(chain.nodeIds).toHaveLength(3);
    expect(chain.edgeIds).toHaveLength(2);
  });

  it("applies server-level configuration when no location matches", () => {
    const { trace } = run(
      `http { server { listen 80; server_name a.example; root /srv; location /api { return 200; } } }`,
      http("/other")
    );
    expect(trace.outcome).toMatchObject({ kind: "static", static: { file: "/srv/other" } });
    expect(stepsOf(trace, "location")[0].title.key).toBe("trace.location.titleServer");
  });

  it("matches regexes against the normalized URI", () => {
    const config = `http { server { listen 80; server_name a.example; location ~ ^/api/users$ { return 200 "users"; } } }`;
    expect(run(config, http("//api/./x/../users")).trace.outcome.body).toBe("users");
  });

  it("compares exact locations against the decoded URI", () => {
    const config = `http { server { listen 80; server_name a.example; location = "/a b" { return 200 "spaced"; } } }`;
    expect(run(config, http("/a%20b")).trace.outcome.body).toBe("spaced");
  });

  it("redirects to the trailing slash for proxying prefix locations", () => {
    const config = `http { server { listen 80; server_name a.example; location /api/ { proxy_pass http://up; } } upstream up { server 10.0.0.1:80; } }`;
    const { trace } = run(config, http("/api", { query: "x=1" }));
    expect(trace.outcome).toMatchObject({ kind: "redirect", status: 301, location: "http://a.example/api/?x=1" });
    // An exact or equal prefix for the bare URI prevents the redirect.
    const both = `http { server { listen 80; server_name a.example; location /api { return 200; } location /api/ { proxy_pass http://up; } } upstream up { server 10.0.0.1:80; } }`;
    expect(run(both, http("/api")).trace.outcome.status).toBe(200);
  });

  it("returns 404 for external requests to internal locations", () => {
    const { trace } = run(
      `http { server { listen 80; server_name a.example; location /private { internal; return 200; } } }`,
      http("/private")
    );
    expect(trace.outcome).toMatchObject({ kind: "not-found", status: 404 });
    expect(trace.confidence).toBe("high");
  });

  it("lowers confidence and says so when a regex cannot be evaluated", () => {
    const { trace } = run(
      `http { server { listen 80; server_name a.example; location / { return 200; } location ~ "(?|a|b)c" { return 201; } } }`,
      http("/abc")
    );
    expect(trace.outcome.status).toBe(200);
    expect(trace.confidence).toBe("low");
    expect(trace.limitations.some((message) => message.key === "trace.limit.regex")).toBe(true);
  });
});

describe("rewrite phase", () => {
  const upstream = "upstream up { server 10.0.0.1:8080; }";

  it("restarts the location search after `last`", () => {
    const config = `http { server { listen 80; server_name a.example;
      location /old { rewrite ^/old/(.*)$ /new/$1 last; }
      location /new { proxy_pass http://up; }
    } ${upstream} }`;
    const { trace } = run(config, http("/old/x"));
    expect(trace.outcome).toMatchObject({ kind: "proxy", proxy: { target: "up", uri: "/new/x" } });
    expect(stepsOf(trace, "location").map((step) => step.title.params?.location)).toEqual(["/old", "/new"]);
    expect(trace.confidence).toBe("high");
  });

  it("restarts after the phase when a rewrite has no flag", () => {
    const config = `http { server { listen 80; server_name a.example; location /old { rewrite ^/old$ /new; } location /new { return 200 "new"; } } }`;
    expect(run(config, http("/old")).trace.outcome.body).toBe("new");
  });

  it("keeps the request in the location with `break` and proxies the rewritten URI", () => {
    const config = `http { server { listen 80; server_name a.example; location /api/ { rewrite ^/api/(.*)$ /backend/$1 break; proxy_pass http://up; } } ${upstream} }`;
    const { trace } = run(config, http("/api/users?id=7"));
    expect(trace.outcome.proxy).toMatchObject({ target: "up", uri: "/backend/users?id=7" });
    expect(stepsOf(trace, "location")).toHaveLength(1);
  });

  it("uses the rewritten URI for the location search after a server-level rewrite", () => {
    const config = `http { server { listen 80; server_name a.example; rewrite ^/legacy/(.*)$ /modern/$1; location /modern { return 200 "modern"; } } }`;
    expect(run(config, http("/legacy/x")).trace.outcome.body).toBe("modern");
  });

  it("turns absolute replacements into redirects with the right status and arguments", () => {
    const base = `http { server { listen 80; server_name a.example; location / {
      rewrite ^/old-host/(.*)$ https://cdn.example.com/files/$1 redirect;
      rewrite ^/permanent/(.*)$ https://cdn.example.com/p/$1 permanent;
      rewrite ^/scheme/(.*)$ $scheme://other.example/$1;
      rewrite ^/drop/(.*)$ /kept/$1?;
      rewrite ^/keep/(.*)$ /kept/$1;
      location /kept { return 200 "$uri args=$args"; }
    } } }`;
    const redirect = (path: string) => run(base, http(path)).trace.outcome;
    expect(redirect("/old-host/a?x=1")).toMatchObject({
      kind: "redirect",
      status: 302,
      location: "https://cdn.example.com/files/a?x=1"
    });
    expect(redirect("/permanent/a")).toMatchObject({
      kind: "redirect",
      status: 301,
      location: "https://cdn.example.com/p/a"
    });
    expect(redirect("/scheme/a")).toMatchObject({ kind: "redirect", status: 302, location: "http://other.example/a" });
    expect(run(base, http("/keep/b", { query: "x=1" })).trace.outcome.body).toBe("/kept/b args=x=1");
    expect(run(base, http("/drop/b", { query: "x=1" })).trace.outcome.body).toBe("/kept/b args=");
  });

  it("evaluates `return` with variables, bodies, URLs and 444", () => {
    const config = `http { server { listen 80; server_name a.example;
      location /move { return 301 https://$host$request_uri; }
      location /gone { return 404 "nothing here"; }
      location /ok { return 200; }
      location /elsewhere { return https://other.example/; }
      location /drop { return 444; }
      location /api { return 201 "created"; }
    } }`;
    const outcome = (path: string) => run(config, http(path)).trace.outcome;
    expect(outcome("/move/x?q=1")).toMatchObject({
      kind: "redirect",
      status: 301,
      location: "https://a.example/move/x?q=1"
    });
    expect(outcome("/gone")).toMatchObject({ kind: "not-found", status: 404, body: "nothing here" });
    expect(outcome("/ok")).toMatchObject({ kind: "return", status: 200 });
    expect(outcome("/elsewhere")).toMatchObject({ kind: "redirect", status: 302, location: "https://other.example/" });
    expect(outcome("/drop")).toMatchObject({ kind: "rejected", status: 444 });
    expect(outcome("/api")).toMatchObject({ kind: "return", status: 201, body: "created" });
  });

  it("runs a server-level `return` before any location", () => {
    const config = `http { server { listen 80; server_name a.example; location /x { proxy_pass http://up; } return 301 https://$host$request_uri; } ${upstream} }`;
    const { trace, graph } = run(config, http("/x"));
    expect(trace.outcome).toMatchObject({ kind: "redirect", status: 301, location: "https://a.example/x" });
    expect(stepsOf(trace, "location")).toHaveLength(0);
    expect(graph.issues.some((issue) => issue.messageKey === "server.returnShadowsRoutes")).toBe(true);
  });

  it("evaluates `set` and decidable `if` conditions", () => {
    const config = `http { server { listen 80; server_name a.example; location / {
      set $target "http://up";
      if ($request_method = POST) { return 405; }
      if ($target) { proxy_pass $target; }
    } } ${upstream} }`;
    expect(run(config, http("/")).trace.outcome.kind).toBe("proxy");
    expect(run(config, http("/", { method: "POST" })).trace.outcome).toMatchObject({ kind: "rejected", status: 405 });
  });

  it("traces both branches of an `if` that depends on runtime state", () => {
    const config = `http { server { listen 80; server_name a.example; location /ws {
      if ($http_upgrade = "websocket") { proxy_pass http://sockets; }
      proxy_pass http://up;
    } } upstream up { server 10.0.0.1:80; } upstream sockets { server 10.0.0.2:80; } }`;
    const { trace } = run(config, http("/ws"));
    expect(trace.confidence).toBe("low");
    expect(trace.alternatives).toHaveLength(1);
    expect([trace.outcome.proxy?.target, trace.alternatives[0].outcome.proxy?.target].sort()).toEqual([
      "sockets",
      "up"
    ]);
    expect(trace.alternatives[0].assumptions[0].key).toBe("trace.if.assumedTrue");
    expect(trace.limitations.some((message) => message.key === "trace.limit.runtime")).toBe(true);

    // With the header known there is a single, confident answer.
    const decided = run(config, http("/ws", { headers: { upgrade: "websocket" } })).trace;
    expect(decided.outcome.proxy?.target).toBe("sockets");
    expect(decided.alternatives).toHaveLength(0);
    expect(decided.confidence).toBe("high");
  });

  it("gives up on a rewrite cycle with 500 and a concise trace", () => {
    const config = `http { server { listen 80; server_name a.example; location /a { rewrite ^ /b last; } location /b { rewrite ^ /a last; } } }`;
    const { trace } = run(config, http("/a"));
    expect(trace.outcome).toMatchObject({ kind: "server-error", status: 500, reason: { key: "trace.limit.cycle" } });
    expect(trace.steps.filter((step) => step.phase === "location")).toHaveLength(2);
    expect(trace.steps.at(-1)?.phase).toBe("redirect");
  });

  it("stops when a rewrite depends on unknown values", () => {
    const config = `http { server { listen 80; server_name a.example; location / { rewrite ^/(.*)$ /$remote_addr/$1 last; } } }`;
    const { trace } = run(config, http("/x"));
    expect(trace.outcome.kind).toBe("unknown");
    expect(trace.confidence).toBe("low");
    expect(trace.limitations.some((message) => message.key === "trace.limit.runtime")).toBe(true);
  });
});

describe("content phase", () => {
  it("applies nginx's rules for the URI sent upstream", () => {
    const pass = (location: string, path: string) =>
      run(
        `http { server { listen 80; server_name a.example; ${location} } upstream up { server 10.0.0.1:8080; } }`,
        http(path)
      ).trace.outcome.proxy;
    // No URI part: the client's original target is forwarded unchanged.
    expect(pass("location /api { proxy_pass http://up; }", "/api//users?id=1")?.uri).toBe("/api//users?id=1");
    // URI part: the matched prefix is replaced.
    expect(pass("location /api/ { proxy_pass http://up/v1/; }", "/api/users?id=1")?.uri).toBe("/v1/users?id=1");
    // A regex location forwards the full URI because proxy_pass has no prefix to strip.
    expect(pass("location ~ ^/api/ { proxy_pass http://up; }", "/api/users")?.uri).toBe("/api/users");
    // Variables with a URI part send the URI as written, without appending the request path.
    const mapped = run(
      `http { map $host $backend { default up; } server { listen 80; server_name a.example; location /api/ { proxy_pass http://$backend/v1; } } upstream up { server 10.0.0.1:8080; } }`,
      http("/api/users")
    ).trace;
    expect(mapped.outcome.proxy).toMatchObject({ target: "up", uri: "/v1" });
  });

  it("computes the proxied URI after rewrites and internal redirects", () => {
    const rewritten = `http { server { listen 80; server_name a.example; location /api { rewrite ^/api/(.*)$ /internal/$1 break; proxy_pass http://up; } } upstream up { server 10.0.0.1:80; } }`;
    expect(run(rewritten, http("/api/users")).trace.outcome.proxy?.uri).toBe("/internal/users");

    const redirected = `http { server { listen 80; server_name a.example; location / { try_files $uri /index.php?$query_string; } location ~ \\.php$ { fastcgi_pass unix:/run/php.sock; } } }`;
    const { trace } = run(redirected, http("/posts?q=nginx"));
    expect(trace.outcome).toMatchObject({
      kind: "proxy",
      proxy: { protocol: "fastcgi", target: "unix:/run/php.sock", uri: "/index.php?q=nginx" }
    });
    expect(trace.alternatives[0]?.outcome.kind).toBe("static");
  });

  it("resolves map-produced variables and reports the upstream details", () => {
    const config = `http {
      map $host $backend { default app_pool; api.example.com api_pool; }
      server { listen 80; server_name api.example.com app.example.com; location / { proxy_pass http://$backend; proxy_set_header Host $host; proxy_set_header X-Real-IP $remote_addr; } }
      upstream app_pool { server 10.0.0.1:8080 weight=3; server 10.0.0.2:8080 backup; }
      upstream api_pool { server 10.0.1.1:8080 down; server 10.0.1.2:8080; server 10.0.1.3:8080 weight=2; }
    }`;
    const api = run(config, http("/", { host: "api.example.com" })).trace.outcome.proxy;
    expect(api?.upstream).toMatchObject({ name: "api_pool", balancing: "round-robin" });
    expect(api?.upstream?.backends).toEqual([
      { address: "10.0.1.1:8080", weight: 1, state: "down" },
      { address: "10.0.1.2:8080", weight: 1, state: "primary" },
      { address: "10.0.1.3:8080", weight: 2, state: "primary" }
    ]);
    expect(api?.headers).toEqual(["Host $host", "X-Real-IP $remote_addr"]);
    expect(run(config, http("/", { host: "app.example.com" })).trace.outcome.proxy?.upstream?.name).toBe("app_pool");
  });

  it("answers 502 when every backend is down and names direct targets", () => {
    const down = run(
      `http { server { listen 80; server_name a.example; location / { proxy_pass http://up; } } upstream up { server 10.0.0.1:80 down; } }`,
      http("/")
    ).trace;
    expect(down.outcome).toMatchObject({ kind: "server-error", status: 502 });
    expect(down.summary.key).toBe("trace.summary.serverError");

    const direct = run(
      `http { server { listen 80; server_name a.example; location / { proxy_pass http://api:8000; } } }`,
      http("/")
    ).trace;
    expect(direct.outcome.proxy).toMatchObject({ target: "api:8000", targetKnown: true });
    expect(direct.outcome.proxy?.upstream).toBeUndefined();
  });

  it("cannot follow a variable target that is unknown at trace time", () => {
    const config = `http { server { listen 80; server_name a.example; location / { proxy_pass http://$upstream_from_header; } } }`;
    const { trace } = run(config, http("/"));
    expect(trace.outcome.kind).toBe("unknown");
    expect(trace.limitations.some((message) => message.key === "trace.upstream.resolver")).toBe(true);
  });

  it("follows try_files to codes, named locations and internal redirects", () => {
    const config = `http { server { listen 80; server_name a.example; root /srv/www;
      location /spa/ { try_files $uri $uri/ /index.html; }
      location /missing { try_files $uri =404; }
      location /assets/ { try_files $uri @assets; }
      location @assets { return 404 "asset missing"; }
      location = /index.html { return 200 "index"; }
    } }`;
    const outcome = (path: string) => run(config, http(path)).trace.outcome;
    expect(outcome("/spa/deep/link")).toMatchObject({ kind: "return", status: 200, body: "index" });
    expect(outcome("/missing")).toMatchObject({ kind: "not-found", status: 404 });
    expect(outcome("/assets/none")).toMatchObject({ kind: "not-found", status: 404, body: "asset missing" });
  });

  it("describes static file serving with its runtime conditions", () => {
    const config = `http { server { listen 80; server_name a.example; root /srv/www; location / { } location /static/ { alias /opt/static/; } location /list/ { autoindex on; } } }`;
    const file = run(config, http("/docs/guide.html")).trace;
    expect(file.outcome).toMatchObject({ kind: "static", conditional: { key: "trace.content.otherwiseNotFound" } });
    expect(file.outcome.static?.file).toBe("/srv/www/docs/guide.html");
    expect(file.confidence).toBe("medium");

    expect(run(config, http("/static/app.js")).trace.outcome.static?.file).toBe("/opt/static/app.js");

    const directory = run(config, http("/list/")).trace;
    expect(directory.outcome.kind).toBe("static");
    expect(directory.outcome.static?.file).toBe("/srv/www/list/index.html");
    expect(directory.alternatives[0]?.outcome.kind).toBe("directory-listing");

    const plain = run(config, http("/")).trace;
    expect(plain.alternatives[0]?.outcome).toMatchObject({ kind: "forbidden", status: 403 });
  });

  it("honours limit_except", () => {
    const config = `http { server { listen 80; server_name a.example; location /hook { limit_except POST { deny all; } proxy_pass http://up; } } upstream up { server 10.0.0.1:80; } }`;
    expect(run(config, http("/hook")).trace.outcome).toMatchObject({ kind: "forbidden", status: 403 });
    expect(run(config, http("/hook", { method: "POST" })).trace.outcome.kind).toBe("proxy");

    // Unlisted methods may still be allowed by the block's own rules.
    const open = `http { server { listen 80; server_name a.example; location /hook { limit_except POST { allow all; } proxy_pass http://up; } } upstream up { server 10.0.0.1:80; } }`;
    expect(run(open, http("/hook")).trace.outcome.kind).toBe("proxy");
    const byAddress = `http { server { listen 80; server_name a.example; location /hook { limit_except POST { allow 10.0.0.0/8; deny all; } proxy_pass http://up; } } upstream up { server 10.0.0.1:80; } }`;
    const unknown = run(byAddress, http("/hook")).trace;
    expect(unknown.outcome.kind).toBe("proxy");
    expect(unknown.limitations.some((message) => message.key === "trace.limit.access")).toBe(true);
  });

  it("reports dynamic handlers as unknown instead of guessing", () => {
    const config = `http { server { listen 80; server_name a.example; location /lua { content_by_lua_block { ngx.say("hi") } } } }`;
    const { trace } = run(config, http("/lua"));
    expect(trace.outcome).toMatchObject({
      kind: "unknown",
      reason: { key: "trace.content.dynamicHandler", params: { directive: "content_by_lua_block" } }
    });
  });
});

describe("error pages", () => {
  const config = `http { server { listen 80; server_name a.example; root /srv/www;
    error_page 404 /404.html;
    error_page 500 502 503 /50x.html;
    error_page 403 =200 /forbidden.json;
    error_page 401 = @auth;
    location / { }
    location /throw { return 404; }
    location /custom { return 404 "custom"; }
    location /gone { return 410; }
    location /auth { return 401; }
    location = /404.html { internal; }
    location = /forbidden.json { return 200 "{}"; }
    location @auth { return 200 "who"; }
  } }`;

  it("serves the error page internally while keeping the original status", () => {
    const missing = run(config, http("/nope")).trace.alternatives[0];
    expect(missing?.outcome).toMatchObject({ kind: "static", status: 404 });
    expect(missing?.outcome.static?.file).toBe("/srv/www/404.html");
    expect(stepsOf(missing as RouteTrace, "error-page")).toHaveLength(1);
  });

  it("applies to `return code` but not to a literal body, and only for listed codes", () => {
    const thrown = run(config, http("/throw")).trace;
    expect(stepsOf(thrown, "error-page")).toHaveLength(1);
    expect(thrown.outcome.status).toBe(404);
    expect(stepsOf(run(config, http("/custom")).trace, "error-page")).toHaveLength(0);
    expect(stepsOf(run(config, http("/gone")).trace, "error-page")).toHaveLength(0);
  });

  it("supports response code overwrites and named locations", () => {
    // Bare `=` adopts the target handler's response status (200 from `location @auth`).
    const auth = run(config, http("/auth")).trace;
    expect(auth.outcome).toMatchObject({ kind: "return", status: 200, body: "who" });
    // Without `=`, nginx keeps the original error status (401).
    const kept = run(
      `http { server { listen 80; server_name a.example; error_page 401 @auth; location /auth { return 401; } location @auth { return 200 "who"; } } }`,
      http("/auth")
    ).trace;
    expect(kept.outcome).toMatchObject({ kind: "return", status: 401, body: "who" });
    const rewritten = run(
      `http { server { listen 80; server_name a.example; error_page 403 =200 /ok; location / { return 403; } location /ok { return 200; } } }`,
      http("/")
    ).trace;
    expect(rewritten.outcome).toMatchObject({ kind: "return", status: 200 });
  });

  it("turns absolute error page targets into redirects", () => {
    const { trace } = run(
      `http { server { listen 80; server_name a.example; error_page 403 https://errors.example.com/403.html; location / { return 403; } } }`,
      http("/")
    );
    expect(trace.outcome).toMatchObject({
      kind: "redirect",
      status: 302,
      location: "https://errors.example.com/403.html"
    });
  });
});

describe("trace to canvas linkage", () => {
  it("only references nodes and edges that exist in the topology", () => {
    const config = `# configuration file /etc/nginx/nginx.conf:
http {
  map $host $backend { default app_pool; api.example.com api_pool; }
  upstream app_pool { server 10.0.0.1:8080; server 10.0.0.2:8080 weight=2; }
  upstream api_pool { server 10.0.1.1:8080 down; }
  server {
    listen 80; listen 443 ssl; server_name example.com api.example.com;
    location / { try_files $uri /index.html; }
    location /api/ { proxy_pass http://$backend; }
    location ~ \\.php$ { fastcgi_pass unix:/run/php.sock; }
    location /old { rewrite ^/old/(.*)$ /new/$1 last; }
    location /new { proxy_pass http://app_pool; }
  }
  server { listen 80 default_server; server_name _; return 404; }
}`;
    const { model, graph } = analyze(config);
    const requests = [
      http("/api/users", { host: "api.example.com" }),
      http("/old/x", { host: "example.com" }),
      http("/whatever", { host: "unknown.example" }),
      http("/index.php", { host: "example.com" })
    ];
    for (const request of requests) {
      const trace = traceRequest(model, request);
      expect(trace.nodeIds.length, request.path).toBeGreaterThan(0);
      for (const id of trace.nodeIds)
        expect(
          graph.nodes.some((node) => node.id === id),
          `node ${id}`
        ).toBe(true);
      for (const id of trace.edgeIds)
        expect(
          graph.edges.some((edge) => edge.id === id),
          `edge ${id}`
        ).toBe(true);
    }
    void (graph as TopologyGraph);
  });

  it("marks incomplete configurations as such", () => {
    const { trace } = run("http { server { listen 80; location / { return 200;", http("/"));
    expect(trace.outcome.status).toBe(200);
    expect(trace.limitations.some((message) => message.key === "trace.limit.incomplete")).toBe(true);
  });
});

describe("rendered explanations", () => {
  it("are specific rather than generic", () => {
    const { trace, text } = run(
      `http { server { listen 80; server_name a.example; location /old { rewrite ^/old/(.*)$ /new/$1 last; } location /new { proxy_pass http://up/v2/; } } upstream up { server 10.0.0.1:8080; } }`,
      http("/old/x?q=1")
    );
    // nginx replaces the matched prefix `/new` with `/v2/`, so a second slash remains: a classic gotcha.
    expect(text(trace.summary)).toBe("GET http://a.example/old/x?q=1 → location /new → up/v2//x?q=1");
    const rewrite = stepsOf(trace, "rewrite")[0];
    expect(text(rewrite.details[0])).toBe(
      "`^/old/(.*)$` matches with `last`; the location search restarts with `/new/x`."
    );
    const upstream = stepsOf(trace, "upstream")[0];
    expect(upstream.details.map(text)).toEqual([
      "The backend receives `GET /v2//x?q=1`.",
      "The matched prefix `/new` is replaced by `/v2/`.",
      "Round-robin picks one of 1 eligible backend."
    ]);
  });
});

describe("effective response headers (add_header)", () => {
  const HEADER_CONFIG = `
http {
  server {
    listen 80;
    server_name app.example.com;
    add_header Strict-Transport-Security "max-age=31536000" always;
    add_header X-Frame-Options DENY;

    location /inherited {
      return 200 "ok";
    }

    location /override {
      add_header Cache-Control "no-store";
      return 200 "ok";
    }

    location /denied {
      return 403;
    }
  }
}`;

  it("inherits merge recursively, preserves duplicate names and allows local resets", () => {
    const config = `http {
      add_header_inherit merge;
      add_header X-Test outer;
      server {
        listen 80;
        add_header X-Test middle;
        location / { add_header X-Test inner; return 200; }
        location /reset { add_header_inherit on; add_header X-Local yes; return 200; }
        location /off { add_header_inherit off; return 200; }
      }
    }`;
    const headers = (path: string) => run(config, http(path)).trace.outcome.responseHeaders;
    expect(headers("/")?.effective.map((header) => header.value)).toEqual(["inner", "middle", "outer"]);
    expect(headers("/reset")?.droppedInherited).toEqual(["X-Test"]);
    expect(headers("/off")).toEqual({ effective: [], droppedInherited: ["X-Test"] });
  });

  it("inherits server-level add_header when a location declares none", () => {
    const { trace } = run(HEADER_CONFIG, http("/inherited", { host: "app.example.com" }));
    expect(trace.outcome.responseHeaders).toEqual({
      effective: [
        { name: "Strict-Transport-Security", value: "max-age=31536000", always: true, omittedForStatus: false },
        { name: "X-Frame-Options", value: "DENY", always: false, omittedForStatus: false }
      ],
      droppedInherited: []
    });
  });

  it("records dropped inherited headers when an inner location declares its own add_header", () => {
    const { trace } = run(HEADER_CONFIG, http("/override", { host: "app.example.com" }));
    expect(trace.outcome.responseHeaders).toEqual({
      effective: [{ name: "Cache-Control", value: "no-store", always: false, omittedForStatus: false }],
      droppedInherited: ["Strict-Transport-Security", "X-Frame-Options"]
    });
  });

  it("flags headers missing always as omitted on 4xx/5xx responses", () => {
    const { trace } = run(HEADER_CONFIG, http("/denied", { host: "app.example.com" }));
    expect(trace.outcome.status).toBe(403);
    expect(trace.outcome.responseHeaders).toEqual({
      effective: [
        { name: "Strict-Transport-Security", value: "max-age=31536000", always: true, omittedForStatus: false },
        { name: "X-Frame-Options", value: "DENY", always: false, omittedForStatus: true }
      ],
      droppedInherited: []
    });
  });

  it("treats two-argument `add_header Name always` as value and omits headers on return 444", () => {
    const config = `
http {
  server {
    listen 80;
    server_name app.example.com;
    add_header X-Mode always;
    location /ok {
      return 200 "ok";
    }
    location /drop {
      add_header X-Test 1 always;
      return 444;
    }
  }
}`;
    const okTrace = run(config, http("/ok", { host: "app.example.com" })).trace;
    expect(okTrace.outcome.responseHeaders).toEqual({
      effective: [{ name: "X-Mode", value: "always", always: false, omittedForStatus: false }],
      droppedInherited: []
    });
    const dropTrace = run(config, http("/drop", { host: "app.example.com" })).trace;
    expect(dropTrace.outcome.status).toBe(444);
    expect(dropTrace.outcome.responseHeaders).toBeUndefined();
  });
});
