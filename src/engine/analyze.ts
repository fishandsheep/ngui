import type { MessageKey, MessageParams } from "../i18n/types";
import {
  childDirectives,
  walkNodes,
  type NginxBlock,
  type NginxNode,
  type ParsedSource,
  type SourceLocation
} from "./ast";
import { PASS_DIRECTIVES, hasUriPart, upstreamName } from "./directives";
import type { ConfigModel, ServerModel } from "./model";
import type { ConfigIssue, IssueSeverity } from "./types";

/**
 * Static configuration checks.
 *
 * Severity reflects what nginx does, not how the check feels:
 * - `error`:   nginx refuses to start, or the pasted output shows it did.
 * - `warning`: nginx starts, but traffic is likely to go somewhere unintended.
 * - `info`:    maintenance advice and limits of static analysis.
 */

export interface IssueInput {
  code: MessageKey;
  severity: IssueSeverity;
  loc: SourceLocation;
  params?: MessageParams;
  suggestion?: MessageKey;
  nodes?: NginxNode[];
  source?: ConfigIssue["source"];
}

export interface AnalysisContext {
  model: ConfigModel;
  parsed: ParsedSource;
  report(issue: IssueInput): void;
}

type Check = (ctx: AnalysisContext) => void;

const SOCKET_OPTIONS = new Set([
  "backlog",
  "sndbuf",
  "rcvbuf",
  "accept_filter",
  "deferred",
  "bind",
  "ipv6only",
  "reuseport",
  "so_keepalive",
  "setfib",
  "fastopen"
]);
const SECURITY_HEADERS = [
  "strict-transport-security",
  "x-frame-options",
  "x-content-type-options",
  "content-security-policy",
  "referrer-policy",
  "permissions-policy"
];
const INSECURE_PROTOCOLS = new Set(["SSLv2", "SSLv3", "TLSv1", "TLSv1.1"]);
const SENSITIVE_HEADERS = /^(authorization|proxy-authorization|x-api-key|api-key|x-auth-token|x-token|cookie)$/i;
const SECRET_VARIABLE = /(token|secret|password|passwd|api_?key|private_?key|credential)/i;

export function analyzeConfig(model: ConfigModel, parsed: ParsedSource): ConfigIssue[] {
  const issues: ConfigIssue[] = [];
  const ctx: AnalysisContext = {
    model,
    parsed,
    report: (input) => {
      const nodes = input.nodes ?? [];
      issues.push({
        id: `${input.code}:${nodes[0]?.id ?? `${input.loc.line}:${input.loc.column}`}`,
        severity: input.severity,
        messageKey: input.code,
        params: input.params,
        suggestionKey: input.suggestion,
        loc: input.loc,
        directiveIds: [...new Set(nodes.map((node) => node.id))],
        source: input.source ?? "check"
      });
    }
  };

  for (const check of CHECKS) check(ctx);

  return issues.sort(
    (left, right) =>
      SEVERITY_ORDER[left.severity] - SEVERITY_ORDER[right.severity] ||
      left.loc.line - right.loc.line ||
      left.loc.column - right.loc.column
  );
}

const SEVERITY_ORDER: Record<IssueSeverity, number> = { error: 0, warning: 1, info: 2 };

const CHECKS: Check[] = [
  checkDuplicateBlocks,
  checkParseErrors,
  checkNginxDiagnostics,
  checkIncludes,
  checkServers,
  checkLocations,
  checkPassDirectives,
  checkUpstreams,
  checkTls,
  checkSecrets
];

function checkParseErrors({ parsed, report }: AnalysisContext) {
  for (const error of parsed.errors)
    report({ code: error.code, severity: "error", loc: error.loc, params: error.params, source: "parse" });
}

function checkNginxDiagnostics({ parsed, report }: AnalysisContext) {
  for (const diagnostic of parsed.diagnostics) {
    if (
      diagnostic.kind === "message" &&
      diagnostic.level &&
      ["emerg", "alert", "crit", "error", "warn"].includes(diagnostic.level)
    ) {
      const loc: SourceLocation = { line: diagnostic.line, column: 1 };
      const issue: IssueInput = {
        code: "nginx.reported",
        severity: diagnostic.level === "warn" ? "warning" : "error",
        loc,
        params: {
          level: diagnostic.level,
          message: diagnostic.text,
          file: diagnostic.file ?? "",
          line: diagnostic.fileLine ?? ""
        },
        source: "nginx"
      };
      if (diagnostic.file && diagnostic.fileLine) {
        const file = parsed.files.find((candidate) => candidate.path === diagnostic.file);
        if (file) {
          loc.file = diagnostic.file;
          loc.fileLine = diagnostic.fileLine;
          // Point at the line inside the pasted text when the dumped file is present.
          loc.line = file.startLine + diagnostic.fileLine - 1;
        }
      }
      report(issue);
    }
    if (diagnostic.kind === "test-failed") {
      report({
        code: "nginx.testFailed",
        severity: "error",
        loc: { line: diagnostic.line, column: 1 },
        params: { message: diagnostic.text },
        source: "nginx"
      });
    }
  }
}

function checkIncludes({ parsed, report }: AnalysisContext) {
  if (parsed.files.length > 0) return;
  for (const node of walkNodes(parsed.root)) {
    if ("children" in node || node.name !== "include") continue;
    report({
      code: "source.includesNotExpanded",
      severity: "info",
      loc: node.loc,
      params: { path: node.args.join(" ") },
      nodes: [node],
      suggestion: "source.includesNotExpanded.suggestion"
    });
    return;
  }
}

function checkDuplicateBlocks({ model, report }: AnalysisContext) {
  const seen = new Set<string>();
  for (const child of model.root.children) {
    if (!("children" in child) || !["http", "events", "stream", "mail"].includes(child.name)) continue;
    if (seen.has(child.name))
      report({
        code: "core.duplicateBlock",
        severity: "error",
        loc: child.loc,
        params: { name: child.name },
        nodes: [child],
        suggestion: "core.duplicateBlock.suggestion"
      });
    seen.add(child.name);
  }
}

function checkServers({ model, report }: AnalysisContext) {
  const sockets = new Map<string, { servers: ServerModel[]; defaults: ServerModel[]; optionOwners: ServerModel[] }>();
  const names = new Map<string, ServerModel[]>();

  for (const server of model.servers) {
    const block = server.directive;
    const isHttp = server.context === "http";

    if (server.listens.length === 0) {
      report({
        code: "server.missingListen",
        severity: "warning",
        loc: block.loc,
        nodes: [block],
        suggestion: "server.missingListen.suggestion"
      });
    } else {
      const seen = new Set<string>();
      for (const listen of server.listens) {
        if (seen.has(listen.text))
          report({
            code: "server.duplicateListen",
            severity: "warning",
            loc: listen.directive.loc,
            params: { value: listen.text },
            nodes: [listen.directive],
            suggestion: "server.duplicateListen.suggestion"
          });
        seen.add(listen.text);

        const key = `${listen.address}:${listen.port ?? ""}`;
        const socket = sockets.get(key) ?? { servers: [], defaults: [], optionOwners: [] };
        socket.servers.push(server);
        if (listen.defaultServer) socket.defaults.push(server);
        if (listen.flags.some((flag) => SOCKET_OPTIONS.has(flag.split("=")[0]))) socket.optionOwners.push(server);
        sockets.set(key, socket);

        if (isHttp && listen.port === 443 && !listen.ssl) {
          report({
            code: "server.listen443WithoutSsl",
            severity: "warning",
            loc: listen.directive.loc,
            params: { value: listen.text },
            nodes: [listen.directive],
            suggestion: "server.listen443WithoutSsl.suggestion"
          });
        }
      }
    }

    if (isHttp && server.names.length === 0) {
      report({
        code: "server.missingServerName",
        severity: "info",
        loc: block.loc,
        nodes: [block],
        suggestion: "server.missingServerName.suggestion"
      });
    }

    for (const name of server.names) {
      if (name.invalid)
        report({
          code: "server.invalidServerName",
          severity: "error",
          loc: name.directive.loc,
          params: { name: name.name },
          nodes: [name.directive],
          suggestion: "server.invalidServerName.suggestion"
        });
      else if (name.regex?.unsupported)
        report({
          code: "server.regexNotEvaluable",
          severity: "info",
          loc: name.directive.loc,
          params: { name: name.name },
          nodes: [name.directive]
        });
      else if (name.regex?.risky)
        report({
          code: "server.regexRisky",
          severity: "info",
          loc: name.directive.loc,
          params: { name: name.name },
          nodes: [name.directive]
        });
      if (name.regex && !isAnchored(name.regex.pattern))
        report({
          code: "server.regexUnanchored",
          severity: "info",
          loc: name.directive.loc,
          params: { name: name.name },
          nodes: [name.directive]
        });

      if (name.kind !== "exact" || !server.listens.length) continue;
      const ports = server.listens
        .map((listen) => listen.port ?? "")
        .sort()
        .join(",");
      const key = `${ports}|${name.name}`;
      names.set(key, [...(names.get(key) ?? []), server]);
    }

    const sslListen = server.listens.find((listen) => listen.ssl);
    if (sslListen) {
      const certificate = inherited(block, model, "ssl_certificate")[0];
      if (!certificate) {
        report({
          code: "server.sslMissingCertificate",
          severity: "error",
          loc: sslListen.directive.loc,
          params: { listen: sslListen.text },
          nodes: [sslListen.directive],
          suggestion: "server.sslMissingCertificate.suggestion"
        });
      } else if (!inherited(block, model, "ssl_certificate_key").length) {
        report({
          code: "server.sslMissingCertificateKey",
          severity: "error",
          loc: certificate.loc,
          params: { certificate: certificate.args.join(" ") },
          nodes: [certificate],
          suggestion: "server.sslMissingCertificateKey.suggestion"
        });
      }
    }

    const topLevelReturn = childDirectives(block, "return")[0];
    const hasRoutes =
      server.locations.length > 0 ||
      block.children.some((child) => !("children" in child) && PASS_DIRECTIVES.includes(child.name));
    if (topLevelReturn && hasRoutes) {
      report({
        code: "server.returnShadowsRoutes",
        severity: "warning",
        loc: topLevelReturn.loc,
        params: { value: topLevelReturn.raw },
        nodes: [topLevelReturn, ...server.locations.map((location) => location.directive)],
        suggestion: "server.returnShadowsRoutes.suggestion"
      });
    }

    if (block.children.some((child) => "children" in child && child.name === "if")) {
      report({
        code: "server.containsIf",
        severity: "info",
        loc: block.loc,
        nodes: [block],
        suggestion: "server.containsIf.suggestion"
      });
    }
  }

  for (const [key, socket] of sockets) {
    const [address, port] = key.split(":");
    const listenText = `${address}:${port}`;
    const unique = [...new Set(socket.servers)];

    for (const server of socket.defaults.slice(1)) {
      const directive = server.listens.find(
        (listen) => listen.defaultServer && `${listen.address}:${listen.port ?? ""}` === key
      )?.directive;
      report({
        code: "server.duplicateDefaultServer",
        severity: "error",
        loc: directive?.loc ?? server.directive.loc,
        params: { listen: listenText },
        nodes: directive ? [directive] : [server.directive],
        suggestion: "server.duplicateDefaultServer.suggestion"
      });
    }
    for (const server of [...new Set(socket.optionOwners)].slice(1)) {
      const directive = server.listens.find((listen) => `${listen.address}:${listen.port ?? ""}` === key)?.directive;
      report({
        code: "server.duplicateListenOptions",
        severity: "error",
        loc: directive?.loc ?? server.directive.loc,
        params: { listen: listenText },
        nodes: directive ? [directive] : [],
        suggestion: "server.duplicateListenOptions.suggestion"
      });
    }

    const first = unique[0];
    if (unique.length > 1) {
      const flagged = socket.defaults[0];
      const fallback = flagged ?? first;
      if (!flagged) {
        report({
          code: "server.noDefaultServer",
          severity: "info",
          loc: first.directive.loc,
          params: { listen: listenText, names: label(first) },
          nodes: [first.directive],
          suggestion: "server.noDefaultServer.suggestion"
        });
      }
      for (const server of unique) {
        if (server === fallback) continue;
        const catchAll = server.names.find((name) => name.kind === "catch-all");
        if (!catchAll) continue;
        report({
          code: "server.catchAllNotDefault",
          severity: "warning",
          loc: catchAll.directive.loc,
          params: { name: catchAll.name, listen: listenText, other: label(fallback) },
          nodes: [catchAll.directive],
          suggestion: "server.catchAllNotDefault.suggestion"
        });
      }
    }
  }

  for (const servers of names.values()) {
    for (const server of servers.slice(1)) {
      const directive = server.names.find(
        (name) => name.kind === "exact" && servers[0].names.some((other) => other.name === name.name)
      )?.directive;
      if (directive)
        report({
          code: "server.duplicateServerName",
          severity: "warning",
          loc: directive.loc,
          params: { name: directive.args.join(" ") },
          nodes: [directive],
          suggestion: "server.duplicateServerName.suggestion"
        });
    }
  }
}

function label(server: ServerModel) {
  return server.names.map((name) => name.name).join(" ") || server.nodeId;
}

function checkLocations({ model, report }: AnalysisContext) {
  for (const server of model.servers) {
    const seen = new Set<string>();
    for (const location of server.allLocations) {
      const block = location.directive;
      const key = `${location.modifier}:${location.pattern}`;
      if (seen.has(key))
        report({
          code: "location.duplicate",
          severity: "error",
          loc: block.loc,
          params: { path: block.args.join(" ") || "/" },
          nodes: [block],
          suggestion: "location.duplicate.suggestion"
        });
      seen.add(key);

      const path = block.args.join(" ") || "/";
      if (location.regex?.unsupported)
        report({
          code: "location.regexNotEvaluable",
          severity: "info",
          loc: block.loc,
          params: { path, pattern: location.pattern },
          nodes: [block]
        });
      else if (location.regex?.risky)
        report({
          code: "location.regexRisky",
          severity: "info",
          loc: block.loc,
          params: { path, pattern: location.pattern },
          nodes: [block],
          suggestion: "location.regexRisky.suggestion"
        });
      if (location.regex && !isAnchored(location.regex.pattern))
        report({
          code: "location.regexUnanchored",
          severity: "info",
          loc: block.loc,
          params: { path, pattern: location.pattern },
          nodes: [block],
          suggestion: "location.regexUnanchored.suggestion"
        });
      if (!location.named && !location.regex && location.pattern.includes("%"))
        report({
          code: "location.percentInPattern",
          severity: "info",
          loc: block.loc,
          params: { path },
          nodes: [block],
          suggestion: "location.percentInPattern.suggestion"
        });

      if (block.children.some((child) => "children" in child && child.name === "if")) {
        report({
          code: "location.containsIf",
          severity: "info",
          loc: block.loc,
          params: { path },
          nodes: [block],
          suggestion: "location.containsIf.suggestion"
        });
      }

      if (!location.named && !hasHandler(block)) {
        report({
          code: "location.noHandler",
          severity: "info",
          loc: block.loc,
          params: { path },
          nodes: [block],
          suggestion: "location.noHandler.suggestion"
        });
      }

      for (const directive of childDirectives(block, "proxy_pass")) {
        const target = directive.args[0] ?? "";
        if (location.kind === "prefix" && hasUriPart(target)) {
          report({
            code: "location.proxyPassUriWithPrefix",
            severity: "info",
            loc: directive.loc,
            params: { path: location.pattern, target },
            nodes: [directive],
            suggestion: "location.proxyPassUriWithPrefix.suggestion"
          });
        }
      }

      for (const directive of childDirectives(block, "rewrite")) {
        const pattern = directive.args[0];
        if (pattern && !isAnchored(pattern))
          report({
            code: "location.rewriteUnanchored",
            severity: "info",
            loc: directive.loc,
            params: { pattern, path },
            nodes: [directive]
          });
      }

      const alias = childDirectives(block, "alias")[0];
      if (alias && location.kind === "prefix" && alias.args[0]?.endsWith("/") && !location.pattern.endsWith("/")) {
        report({
          code: "location.aliasTraversal",
          severity: "warning",
          loc: alias.loc,
          params: { path: location.pattern, alias: alias.args[0] },
          nodes: [alias],
          suggestion: "location.aliasTraversal.suggestion"
        });
      }

      const headers = childDirectives(block, "add_header").map((directive) => directive.args[0]?.toLowerCase());
      if (headers.length > 0 && !location.named) {
        const parent = inherited(block.parent ?? server.directive, model, "add_header")
          .map((directive) => directive.args[0]?.toLowerCase())
          .filter((name) => name && SECURITY_HEADERS.includes(name) && !headers.includes(name));
        if (parent.length > 0) {
          report({
            code: "location.addHeaderOverrides",
            severity: "warning",
            loc: childDirectives(block, "add_header")[0].loc,
            params: { path, headers: parent.join(", ") },
            nodes: childDirectives(block, "add_header"),
            suggestion: "location.addHeaderOverrides.suggestion"
          });
        }
      }
    }
  }
}

function checkPassDirectives({ model, report }: AnalysisContext) {
  const referenced = new Set<string>();
  // Upstreams reached through a `map` value are in use as well.
  for (const map of model.maps) {
    for (const value of [...map.entries.map((entry) => entry.value), map.defaultValue ?? ""]) {
      referenced.add(value.replace(/^https?:\/\//, "").split("/")[0]);
    }
  }
  for (const node of walkNodes(model.root)) {
    if ("children" in node || !PASS_DIRECTIVES.includes(node.name)) continue;
    const target = node.args[0] ?? "";
    const variable = /\$([a-zA-Z_][a-zA-Z0-9_]*)/.exec(target)?.[1];
    const scope = node.parent;
    const location = scope?.name === "location" ? scope : undefined;

    if (variable) {
      const fromMap = model.maps.some((map) => map.target === `$${variable}`);
      if (!fromMap && !inherited(scope ?? model.root, model, "resolver").length) {
        report({
          code: "pass.variableWithoutResolver",
          severity: "warning",
          loc: node.loc,
          params: { directive: node.name, variable: `$${variable}` },
          nodes: [node],
          suggestion: "pass.variableWithoutResolver.suggestion"
        });
      }
      continue;
    }

    const name = upstreamName(target);
    referenced.add(name);
    if (model.upstreams.has(name)) continue;

    const host = name.split(":")[0];
    const looksLikeHost =
      host.includes(".") ||
      host === "localhost" ||
      /^\d{1,3}(\.\d{1,3}){3}$/.test(host) ||
      target.startsWith("unix:") ||
      target.startsWith("[");
    if (!looksLikeHost) {
      report({
        code: "pass.noUpstreamBlock",
        severity: "info",
        loc: node.loc,
        params: { directive: node.name, target },
        nodes: [node],
        suggestion: "pass.noUpstreamBlock.suggestion"
      });
    }

    if (node.name === "proxy_pass" && location && hasUriPart(target) && /^(~|~\*)$/.test(location.args[0] ?? "")) {
      report({
        code: "pass.uriInRegexLocation",
        severity: "error",
        loc: node.loc,
        params: { target, path: location.args.slice(1).join(" ") },
        nodes: [node, location],
        suggestion: "pass.uriInRegexLocation.suggestion"
      });
    }
  }

  for (const upstream of model.upstreams.values()) {
    const first = upstream[0];
    if (first.context === "http" && !referenced.has(first.name)) {
      report({
        code: "upstream.unused",
        severity: "info",
        loc: first.directive.loc,
        params: { name: first.name },
        nodes: [first.directive],
        suggestion: "upstream.unused.suggestion"
      });
    }
  }
}

function checkUpstreams({ model, report }: AnalysisContext) {
  for (const [name, upstreams] of model.upstreams) {
    for (const upstream of upstreams.slice(1)) {
      report({
        code: "upstream.duplicateName",
        severity: "error",
        loc: upstream.directive.loc,
        params: { name },
        nodes: [upstream.directive],
        suggestion: "upstream.duplicateName.suggestion"
      });
    }
    for (const upstream of upstreams) {
      if (upstream.servers.length === 0) {
        report({
          code: "upstream.empty",
          severity: "warning",
          loc: upstream.directive.loc,
          params: { name },
          nodes: [upstream.directive],
          suggestion: "upstream.empty.suggestion"
        });
        continue;
      }
      const seen = new Set<string>();
      for (const backend of upstream.servers) {
        if (!backend.address || seen.has(backend.address)) {
          if (backend.address)
            report({
              code: "upstream.duplicateBackend",
              severity: "warning",
              loc: backend.directive.loc,
              params: { name, target: backend.address },
              nodes: [backend.directive],
              suggestion: "upstream.duplicateBackend.suggestion"
            });
          continue;
        }
        seen.add(backend.address);
      }
      if (upstream.servers.every((backend) => backend.down)) {
        report({
          code: "upstream.allDown",
          severity: "warning",
          loc: upstream.directive.loc,
          params: { name },
          nodes: [upstream.directive],
          suggestion: "upstream.allDown.suggestion"
        });
      } else if (upstream.servers.every((backend) => backend.backup || backend.down)) {
        report({
          code: "upstream.backupOnly",
          severity: "info",
          loc: upstream.directive.loc,
          params: { name },
          nodes: [upstream.directive],
          suggestion: "upstream.backupOnly.suggestion"
        });
      }
    }
  }
}

function checkTls({ model, report }: AnalysisContext) {
  for (const node of walkNodes(model.root)) {
    if ("children" in node || node.name !== "ssl_protocols") continue;
    const insecure = node.args.filter((protocol) => INSECURE_PROTOCOLS.has(protocol));
    if (insecure.length)
      report({
        code: "tls.insecureProtocols",
        severity: "warning",
        loc: node.loc,
        params: { protocols: insecure.join(" ") },
        nodes: [node],
        suggestion: "tls.insecureProtocols.suggestion"
      });
  }
}

function checkSecrets({ model, report }: AnalysisContext) {
  let reported = false;
  for (const node of walkNodes(model.root)) {
    if ("children" in node || reported) continue;
    const suspicious =
      (["proxy_set_header", "fastcgi_param", "uwsgi_param", "scgi_param"].includes(node.name) &&
        SENSITIVE_HEADERS.test(node.args[0] ?? "") &&
        Boolean(node.args[1]) &&
        !node.args[1].startsWith("$")) ||
      (node.name === "set" &&
        SECRET_VARIABLE.test(node.args[0] ?? "") &&
        Boolean(node.args[1]) &&
        !/^["']?\$/.test(node.args[1]) &&
        node.args[1].length >= 8) ||
      /^[a-z]+:\/\/[^/\s:@]+:[^@\s]+@/.test(node.args.join(" "));
    if (suspicious) {
      reported = true;
      report({
        code: "secret.embeddedCredential",
        severity: "warning",
        loc: node.loc,
        params: { directive: node.name },
        nodes: [node],
        suggestion: "secret.embeddedCredential.suggestion"
      });
    }
  }
}

const HANDLERS = [
  ...PASS_DIRECTIVES,
  "return",
  "try_files",
  "rewrite",
  "root",
  "alias",
  "perl",
  "js_content",
  "content_by_lua_file",
  "content_by_lua_block"
];

function hasHandler(block: NginxBlock): boolean {
  return block.children.some((child) =>
    "children" in child ? child.name === "if" && hasHandler(child) : HANDLERS.includes(child.name)
  );
}

function inherited(block: NginxBlock, model: ConfigModel, name: string) {
  let current: NginxBlock | undefined = block;
  while (current) {
    const found = childDirectives(current, name);
    if (found.length) return found;
    if (current.name === "server") break;
    current = current.parent;
  }
  return model.http ? childDirectives(model.http, name) : [];
}

function isAnchored(pattern: string) {
  return (
    /^\^/.test(pattern) ||
    /^(?:\(\?[a-z]+\))?\\A/.test(pattern) ||
    /^\\A/.test(pattern) ||
    /^\(\?[a-z]*[ims][a-z]*\)\^/.test(pattern)
  );
}
