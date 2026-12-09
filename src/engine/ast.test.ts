import { describe, expect, it } from "vitest";
import { compileRegex, parseNginxConfig, translatePcre, type NginxBlock } from "./index";

const block = (node: unknown): NginxBlock => node as NginxBlock;
const childBlock = (node: NginxBlock, name: string) => block(node.children.find((child) => child.name === name));
import { normalizeUri } from "./trace/normalize";
import { defaultPort, formatRequestUrl, mergeRequest, parseRequestUrl } from "./trace/request";

describe("tokenizer and parser", () => {
  it("builds a tree with exact source text and quoted arguments", () => {
    const parsed = parseNginxConfig(
      'http {\n  server {\n    listen 80 default_server;\n    server_name "example.com" www.example.com;\n    location ~* "\\.(jpg|png)$" { return 200 "ok"; }\n  }\n}'
    );
    expect(parsed.errors).toEqual([]);
    const http = block(parsed.root.children[0]);
    expect(http.name).toBe("http");
    const server = block(http.children[0]);
    expect(server.children[0].raw).toBe("listen 80 default_server");
    expect(server.children[1].args).toEqual(["example.com", "www.example.com"]);
    expect(server.children[2].raw).toBe('location ~* "\\.(jpg|png)$"');
    expect(block(server.children[2]).children[0].args).toEqual(["200", "ok"]);
  });

  it("keeps directive identity stable when unrelated text is edited", () => {
    const before = parseNginxConfig("http { server { listen 80; server_name a.example; location / { return 200; } } }");
    const after = parseNginxConfig(
      "worker_processes 4;\nhttp {\n  # a new comment\n  server { listen 80; server_name a.example; location / { return 200; } }\n}"
    );
    const find = (parsed: ReturnType<typeof parseNginxConfig>, name: string) => {
      const http = childBlock(parsed.root, "http");
      return block(http.children[0]).children.find((child) => child.name === name)?.id;
    };
    expect(find(before, "location")).toBe(find(after, "location"));
    expect(find(before, "listen")).toBe(find(after, "listen"));
  });

  it("distinguishes identical directives by their occurrence", () => {
    const parsed = parseNginxConfig("http { server { listen 80; listen 80; } }");
    const listens = block(block(parsed.root.children[0]).children[0]).children;
    expect(listens[0].id).not.toBe(listens[1].id);
  });

  it("reports unterminated directives, stray braces and unclosed blocks without losing the rest", () => {
    const parsed = parseNginxConfig("http {\n  server {\n    listen 80\n  }\n}\n}\nhttp { upstream app {\n");
    const codes = parsed.errors.map((error) => error.code);
    expect(codes).toContain("parse.missingTerminator");
    expect(codes).toContain("parse.unexpectedClosingBrace");
    expect(codes).toContain("parse.unclosedBlock");
    // The second, otherwise valid block is still parsed.
    expect(block(parsed.root.children[1]).children[0].name).toBe("upstream");
  });

  it("reports an unclosed quote on its own line instead of swallowing the file", () => {
    const parsed = parseNginxConfig('http {\n  server_name "unterminated;\n  listen 80;\n}\n');
    expect(parsed.errors.map((error) => error.code)).toEqual(["parse.unclosedQuote"]);
  });

  it("stops instead of overflowing the stack on pathological nesting", () => {
    let config = "";
    for (let index = 0; index < 5000; index += 1) config += "if (1) { ";
    const parsed = parseNginxConfig(config);
    expect(parsed.truncated).toBe(true);
    expect(parsed.errors.some((error) => error.code === "parse.nestingTooDeep")).toBe(true);
  });
});

describe("nginx -T framing", () => {
  const dump = [
    "nginx: the configuration file /etc/nginx/nginx.conf syntax is ok",
    "# configuration file /etc/nginx/nginx.conf:",
    "http {",
    "  include /etc/nginx/conf.d/*.conf;",
    "}",
    "# configuration file /etc/nginx/conf.d/app.conf:",
    "server {",
    "  listen 80;",
    "  server_name app.example.com;",
    "}",
    "nginx: configuration file /etc/nginx/nginx.conf test successful"
  ].join("\n");

  it("turns status lines into a report instead of a bogus directive", () => {
    const parsed = parseNginxConfig(dump);
    expect(parsed.errors).toEqual([]);
    expect(parsed.root.children.map((child) => child.name)).toEqual(["http", "server"]);
    expect(parsed.diagnostics.map((item) => item.kind)).toEqual(["syntax-ok", "test-passed"]);
  });

  it("records file-local line numbers the way nginx reports them", () => {
    const parsed = parseNginxConfig(dump);
    const listen = block(parsed.root.children[1]).children[0];
    expect(listen.name).toBe("listen");
    expect(listen.loc.file).toBe("/etc/nginx/conf.d/app.conf");
    expect(listen.loc.line).toBe(8);
    expect(listen.loc.fileLine).toBe(2);
    expect(parsed.files.map((file) => [file.path, file.startLine])).toEqual([
      ["/etc/nginx/nginx.conf", 3],
      ["/etc/nginx/conf.d/app.conf", 7]
    ]);
  });

  it("captures [emerg] diagnostics with their file and line", () => {
    const parsed = parseNginxConfig(
      'nginx: [emerg] unknown directive "foo" in /etc/nginx/nginx.conf:5\nnginx: configuration file /etc/nginx/nginx.conf test failed'
    );
    expect(parsed.diagnostics[0]).toMatchObject({
      kind: "message",
      level: "emerg",
      text: 'unknown directive "foo"',
      file: "/etc/nginx/nginx.conf",
      fileLine: 5,
      line: 1
    });
    expect(parsed.diagnostics[1].kind).toBe("test-failed");
  });
});

describe("PCRE to JavaScript translation", () => {
  const cases: Array<[string, string, boolean]> = [
    ["\\.php$", "/index.php", true],
    ["\\.php$", "/index.PHP", false],
    ["^/api/(v\\d+)/", "/api/v2/users", true],
    ["[[:alpha:]]+", "/abc", true],
    ["^\\d{4}-\\d{2}$", "2024-01", true],
    ["(?<sub>[a-z]+)\\.example\\.com", "www.example.com", true],
    ["^/x\\Ay$", "x", false],
    ["\\A/index\\z", "/index", true]
  ];

  it.each(cases)("evaluates %s against %s", (pattern, input, expected) => {
    const compiled = compileRegex(pattern);
    expect(compiled.unsupported, pattern).toBe(false);
    expect(compiled.regex?.test(input)).toBe(expected);
  });

  it("translates POSIX classes and escapes while refusing unsound possessive/atomic forms", () => {
    expect(translatePcre("[[:digit:]]+").source).toBe("[0-9]+");
    expect(translatePcre("^\\h\\v$").translated).toBe(true);
    expect(translatePcre("\\v").source).toBe("[\\n\\x0B\\x0C\\r\\x85]");
    expect(translatePcre("\\Q/a.b\\E").source).toBe("/a\\.b");
    expect(compileRegex("a{2}+").unsupported).toBe(true);
    expect(compileRegex("^/a++b$").unsupported).toBe(true);
    expect(compileRegex("(?>ab)+c").unsupported).toBe(true);
    expect(compileRegex("(?i:foo)bar").unsupported).toBe(true);
    expect(compileRegex("(?i:foobar)").regex?.test("FOOBAR")).toBe(true);
    expect(compileRegex("[\\p{L}]+").regex?.test("hello")).toBe(true);
  });

  it("reports syntax it cannot reproduce instead of guessing", () => {
    for (const pattern of ["(?R)", "(?(1)a|b)", "\\Kabc", "a\\G", "[a[:^alpha:]]", "(?<1>a)?"]) {
      expect(compileRegex(pattern).unsupported, pattern).toBe(true);
    }
  });

  it("flags nested unbounded quantifiers as risky but not bounded repetitions", () => {
    expect(compileRegex("^(.+)+$").risky).toBe(true);
    expect(compileRegex("^(\\w+\\s*)*$").risky).toBe(true);
    expect(compileRegex("^(\\d{1,3}\\.){3}\\d{1,3}$").risky).toBe(false);
    expect(compileRegex("^/api/(.+)$/").risky).toBe(false);
  });

  it("applies inline case-insensitivity only when it leads the pattern", () => {
    expect(compileRegex("(?i)^/assets/").regex?.test("/ASSETS/x")).toBe(true);
    expect(compileRegex("/a(?i)b").unsupported).toBe(true);
  });
});

describe("URI normalization", () => {
  it("decodes, merges slashes and resolves dot segments", () => {
    const result = normalizeUri("//api/./v1/../users%20list", "a=1", true);
    expect(result.uri).toBe("/api/users list");
    expect(result.args).toBe("a=1");
    expect(result.changed).toBe(true);
    expect(result.notes.map((note) => note.key)).toEqual([
      "request.note.decoded",
      "request.note.mergedSlashes",
      "request.note.resolvedDots"
    ]);
  });

  it("keeps a trailing slash and directory forms", () => {
    expect(normalizeUri("/a/.", "", true).uri).toBe("/a/");
    expect(normalizeUri("/a/b/..", "", true).uri).toBe("/a/");
    expect(normalizeUri("/a/b/../", "", true).uri).toBe("/a/");
    expect(normalizeUri("/a//b", "", false).uri).toBe("/a//b");
  });

  it("rejects what nginx rejects with 400", () => {
    expect(normalizeUri("/../etc/passwd", "", true).rejected?.key).toBe("request.rejected.aboveRoot");
    expect(normalizeUri("/a/%ZZ", "", true).rejected?.key).toBe("request.rejected.invalidEscape");
    expect(normalizeUri("/a%00b", "", true).rejected?.key).toBe("request.rejected.controlCharacter");
    expect(normalizeUri("api/users", "", true).rejected?.key).toBe("request.rejected.noLeadingSlash");
  });
});

describe("request URL parsing", () => {
  it("accepts full URLs, authority forms, bare paths and methods", () => {
    expect(parseRequestUrl("https://api.example.com:8443/v1/users?page=2#top").request).toEqual({
      scheme: "https",
      host: "api.example.com",
      port: 8443,
      path: "/v1/users",
      query: "page=2"
    });
    expect(parseRequestUrl("example.com").request).toMatchObject({ host: "example.com", path: "/" });
    expect(parseRequestUrl("localhost:3000/health").request).toMatchObject({
      host: "localhost",
      port: 3000,
      path: "/health"
    });
    expect(parseRequestUrl("/api/users").request).toEqual({ path: "/api/users", query: "" });
    expect(parseRequestUrl("POST http://example.com/login").request).toMatchObject({
      method: "POST",
      scheme: "http",
      port: 80
    });
    expect(parseRequestUrl("wss://sockets.example.com/ws").request).toMatchObject({ scheme: "https", port: 443 });
    expect(parseRequestUrl("[::1]:8080/x").request).toMatchObject({ host: "::1", port: 8080 });
  });

  it("rejects text that is not a request", () => {
    expect(parseRequestUrl("not a host!").invalid?.key).toBe("request.invalid.host");
    expect(parseRequestUrl("example.com:99999").invalid?.key).toBe("request.invalid.host");
    expect(parseRequestUrl("example.com|filter").invalid?.key).toBe("request.invalid.host");
    expect(parseRequestUrl("").request).toBeUndefined();
  });

  it("merges typed parts with the previous request", () => {
    const base = {
      scheme: "https" as const,
      host: "a.example",
      port: 8443,
      path: "/",
      query: "",
      method: "GET",
      headers: {}
    };
    expect(mergeRequest(base, { path: "/x" })).toMatchObject({
      scheme: "https",
      host: "a.example",
      port: 8443,
      path: "/x"
    });
    expect(mergeRequest(base, { scheme: "http" })).toMatchObject({ scheme: "http", port: 80 });
    expect(mergeRequest(base, { scheme: "http", port: 8080 })).toMatchObject({ scheme: "http", port: 8080 });
  });

  it("formats a canonical URL", () => {
    expect(formatRequestUrl({ scheme: "https", host: "a.example", port: 443, path: "/x", query: "a=1" })).toBe(
      "https://a.example/x?a=1"
    );
    expect(formatRequestUrl({ scheme: "http", host: "", port: 8080, path: "/", query: "" })).toBe("http://:8080/");
    expect(defaultPort("http")).toBe(80);
  });
});
