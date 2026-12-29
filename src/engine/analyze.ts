import type { MessageKey, MessageParams } from "../i18n/types";
import {
  childDirectives,
  walkNodes,
  type NginxBlock,
  type NginxNode,
  type ParsedSource,
  type SourceLocation
} from "./ast";
import {
  PASS_DIRECTIVES,
  extractVariables,
  firstVariable,
  hasUriPart,
  parseAddHeader,
  parseIfCondition,
  upstreamName
} from "./directives";
import {
  inheritedDirectives,
  resolveAddHeaders,
  type ConfigModel,
  type LocationModel,
  type ServerModel
} from "./model";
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
const PROXY_CRITICAL_HEADERS = ["host", "x-real-ip", "x-forwarded-for", "x-forwarded-proto"];
const SAFE_LOCATION_IF_DIRECTIVES = new Set(["return", "rewrite", "set", "break"]);
const CRLF_UNSAFE_VARS = new Set(["uri", "document_uri", "args", "query_string"]);
const SSRF_UNTRUSTED_VARS = new Set(["uri", "document_uri", "host", "http_host", "request_uri"]);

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
  checkSecurity,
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

        if (
          isHttp &&
          listen.port === 443 &&
          !listen.ssl &&
          !listen.flags.includes("quic") &&
          !listen.flags.includes("http3")
        ) {
          report({
            code: "server.listen443WithoutSsl",
            severity: "warning",
            loc: listen.directive.loc,
            params: { value: listen.text },
            nodes: [listen.directive],
            suggestion: "server.listen443WithoutSsl.suggestion"
          });
        }

        if (isHttp && listen.flags.includes("http2")) {
          report({
            code: "server.deprecatedListenHttp2",
            severity: "info",
            loc: listen.directive.loc,
            params: { value: listen.text },
            nodes: [listen.directive],
            suggestion: "server.deprecatedListenHttp2.suggestion"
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
      if (name.regex && !isFullyAnchored(name.regex.pattern))
        report({
          code: "server.regexUnanchored",
          severity: "info",
          loc: name.directive.loc,
          params: { name: name.name },
          nodes: [name.directive]
        });

      if (name.kind !== "exact" || !server.listens.length) continue;
      const loweredName = name.name.toLowerCase();
      for (const listen of server.listens) {
        const key = `${listen.address}:${listen.port ?? ""}|${loweredName}`;
        const existing = names.get(key) ?? [];
        if (!existing.includes(server)) existing.push(server);
        names.set(key, existing);
      }
    }

    const sslListen = server.listens.find((listen) => listen.ssl);
    if (sslListen) {
      const parentContextBlock = server.context === "stream" ? model.stream : model.http;
      const certificate = inheritedDirectives(block, "ssl_certificate", parentContextBlock)[0];
      if (!certificate) {
        report({
          code: "server.sslMissingCertificate",
          severity: "error",
          loc: sslListen.directive.loc,
          params: { listen: sslListen.text },
          nodes: [sslListen.directive],
          suggestion: "server.sslMissingCertificate.suggestion"
        });
      } else if (!inheritedDirectives(block, "ssl_certificate_key", parentContextBlock).length) {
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
      server.locations.some((loc) => !loc.named) ||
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

  const reportedDupServers = new Set<string>();
  for (const [key, servers] of names) {
    const targetName = key.slice(key.indexOf("|") + 1);
    for (const server of servers.slice(1)) {
      const directive = server.names.find(
        (name) => name.kind === "exact" && name.name.toLowerCase() === targetName
      )?.directive;
      if (directive) {
        const dedupeKey = `${directive.id}:${targetName}`;
        if (reportedDupServers.has(dedupeKey)) continue;
        reportedDupServers.add(dedupeKey);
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
}

function label(server: ServerModel) {
  return server.names.map((name) => name.name).join(" ") || server.nodeId;
}

function checkLocations({ model, report }: AnalysisContext) {
  const checkDuplicateSiblings = (locations: LocationModel[]) => {
    const seen = new Set<string>();
    for (const location of locations) {
      // In nginx, `location /a` and `location ^~ /a` share the same prefix namespace and conflict at startup.
      const normalizedModifier = location.modifier === "^~" ? "" : location.modifier;
      const key = `${normalizedModifier}:${location.pattern}`;
      if (seen.has(key)) {
        report({
          code: "location.duplicate",
          severity: "error",
          loc: location.directive.loc,
          params: { path: location.directive.args.join(" ") || "/" },
          nodes: [location.directive],
          suggestion: "location.duplicate.suggestion"
        });
      }
      seen.add(key);
      if (location.nested.length > 0) checkDuplicateSiblings(location.nested);
    }
  };

  for (const server of model.servers) {
    checkDuplicateSiblings(server.locations);
    for (const location of server.allLocations) {
      const block = location.directive;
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

      const locationIfs = block.children.filter(
        (child): child is NginxBlock => "children" in child && child.name === "if"
      );
      if (locationIfs.length > 0) {
        report({
          code: "location.containsIf",
          severity: "info",
          loc: block.loc,
          params: { path },
          nodes: [block],
          suggestion: "location.containsIf.suggestion"
        });
        for (const ifBlock of locationIfs) {
          for (const child of ifBlock.children) {
            if (!("children" in child) && !SAFE_LOCATION_IF_DIRECTIVES.has(child.name)) {
              report({
                code: "location.ifIsEvil",
                severity: "warning",
                loc: child.loc,
                params: { directive: child.name },
                nodes: [child, ifBlock],
                suggestion: "location.ifIsEvil.suggestion"
              });
              break;
            }
          }
        }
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
        if ((location.kind === "prefix" || location.kind === "prefix-priority") && hasUriPart(target)) {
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
      if (
        alias &&
        (location.kind === "prefix" || location.kind === "prefix-priority") &&
        alias.args[0]?.endsWith("/") &&
        !location.pattern.endsWith("/")
      ) {
        report({
          code: "location.aliasTraversal",
          severity: "warning",
          loc: alias.loc,
          params: { path: location.pattern, alias: alias.args[0] },
          nodes: [alias],
          suggestion: "location.aliasTraversal.suggestion"
        });
      }

      const addHeaderDirectives = [
        ...childDirectives(block, "add_header"),
        ...childDirectives(block, "add_header_inherit").filter(
          (directive) => directive.args[0]?.toLowerCase() === "off"
        )
      ];
      if (!location.named) {
        const { droppedAt, droppedInherited } = headersAt(block, model.http);
        const parent = droppedInherited
          .map((name) => name.toLowerCase())
          .filter((name) => SECURITY_HEADERS.includes(name));
        if (droppedAt === block && parent.length > 0) {
          report({
            code: "location.addHeaderOverrides",
            severity: "warning",
            loc: addHeaderDirectives[0]?.loc ?? block.loc,
            params: { path, headers: parent.join(", ") },
            nodes: addHeaderDirectives.length ? addHeaderDirectives : [block],
            suggestion: "location.addHeaderOverrides.suggestion"
          });
        }
      }

      const proxyHeaders = childDirectives(block, "proxy_set_header");
      if (proxyHeaders.length > 0 && !location.named) {
        const localNames = proxyHeaders.map((directive) => directive.args[0]?.toLowerCase());
        const dropped = inheritedDirectives(block.parent ?? server.directive, "proxy_set_header", model.http)
          .map((directive) => directive.args[0]?.toLowerCase())
          .filter(
            (name): name is string =>
              Boolean(name) && PROXY_CRITICAL_HEADERS.includes(name) && !localNames.includes(name)
          );
        if (dropped.length > 0) {
          report({
            code: "location.proxySetHeaderOverrides",
            severity: "warning",
            loc: proxyHeaders[0].loc,
            params: { path, headers: [...new Set(dropped)].join(", ") },
            nodes: proxyHeaders,
            suggestion: "location.proxySetHeaderOverrides.suggestion"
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
      const targetName = upstreamName(value);
      if (targetName) referenced.add(targetName);
    }
  }
  for (const node of walkNodes(model.root)) {
    if ("children" in node || !PASS_DIRECTIVES.includes(node.name)) continue;
    const target = node.args[0] ?? "";
    const variable = firstVariable(target);
    const scope = node.parent;
    const location = scope?.name === "location" ? scope : undefined;

    if (variable) {
      const matchingMaps = model.maps.filter((map) => map.target === `$${variable}`);
      const allMapTargetsAreUpstreams =
        matchingMaps.length > 0 &&
        matchingMaps.every((map) =>
          [...map.entries.map((entry) => entry.value), map.defaultValue ?? ""]
            .filter(Boolean)
            .every((val) => model.upstreams.has(upstreamName(val)))
        );
      if (!allMapTargetsAreUpstreams && !inheritedDirectives(scope ?? model.root, "resolver", model.http).length) {
        report({
          code: "pass.variableWithoutResolver",
          severity: "warning",
          loc: node.loc,
          params: { directive: node.name, variable: `$${variable}` },
          nodes: [node],
          suggestion: "pass.variableWithoutResolver.suggestion"
        });
      }
      // Check for SSRF when a client-controlled variable forms the target authority.
      const authorityPart = upstreamName(target);
      const authorityVars = extractVariables(authorityPart);
      for (const v of authorityVars) {
        const isClientControlled =
          SSRF_UNTRUSTED_VARS.has(v) || v.startsWith("arg_") || v.startsWith("http_") || /^\d+$/.test(v);
        if (isClientControlled) {
          report({
            code: "security.ssrfProxyPass",
            severity: "warning",
            loc: node.loc,
            params: { directive: node.name, variable: `$${v}` },
            nodes: [node],
            suggestion: "security.ssrfProxyPass.suggestion"
          });
          break;
        }
      }
      continue;
    }

    const name = upstreamName(target);
    referenced.add(name);

    // Check `proxy_pass` with URI inside regex/named/if/limit_except BEFORE skipping known upstreams!
    if (node.name === "proxy_pass" && hasUriPart(target)) {
      if (location && /^(~|~\*)$/.test(location.args[0] ?? "")) {
        report({
          code: "pass.uriInRegexLocation",
          severity: "error",
          loc: node.loc,
          params: { target, path: location.args.slice(1).join(" ") },
          nodes: [node, location],
          suggestion: "pass.uriInRegexLocation.suggestion"
        });
      } else if (location && (location.args[0] ?? "").startsWith("@")) {
        report({
          code: "pass.uriInRestrictedContext",
          severity: "error",
          loc: node.loc,
          params: { target, context: `location ${location.args[0]}` },
          nodes: [node, location],
          suggestion: "pass.uriInRestrictedContext.suggestion"
        });
      } else if (scope && (scope.name === "if" || scope.name === "limit_except")) {
        report({
          code: "pass.uriInRestrictedContext",
          severity: "error",
          loc: node.loc,
          params: { target, context: scope.name },
          nodes: [node, scope],
          suggestion: "pass.uriInRestrictedContext.suggestion"
        });
      }
    }

    const matchedUpstreams = model.upstreams.get(name);
    if (matchedUpstreams) {
      const httpUpstream = matchedUpstreams.find((u) => u.context === "http");
      if (node.name === "proxy_pass" && httpUpstream?.keepalive && scope) {
        const httpVer = inheritedDirectives(scope, "proxy_http_version", model.http)[0]?.args[0];
        const proxyHeaders = inheritedDirectives(scope, "proxy_set_header", model.http);
        const connHeader = proxyHeaders.find((h) => h.args[0]?.toLowerCase() === "connection");
        const clearsConn = connHeader && (connHeader.args[1] ?? "") === "";
        if (httpVer !== "1.1" || !clearsConn) {
          const where = location ? location.args.join(" ") : scope.name;
          report({
            code: "upstream.keepaliveMissingHttp11",
            severity: "warning",
            loc: node.loc,
            params: { name: httpUpstream.name, location: where },
            nodes: [node, httpUpstream.directive],
            suggestion: "upstream.keepaliveMissingHttp11.suggestion"
          });
        }
      }
      continue;
    }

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
  }

  for (const upstreams of model.upstreams.values()) {
    for (const upstream of upstreams) {
      if (!referenced.has(upstream.name)) {
        report({
          code: "upstream.unused",
          severity: "info",
          loc: upstream.directive.loc,
          params: { name: upstream.name },
          nodes: [upstream.directive],
          suggestion: "upstream.unused.suggestion"
        });
      }
    }
  }
}

function checkUpstreams({ model, report }: AnalysisContext) {
  for (const [name, upstreams] of model.upstreams) {
    // `http` and `stream` have separate upstream namespaces in nginx.
    const seenContexts = new Set<string>();
    for (const upstream of upstreams) {
      if (seenContexts.has(upstream.context)) {
        report({
          code: "upstream.duplicateName",
          severity: "error",
          loc: upstream.directive.loc,
          params: { name },
          nodes: [upstream.directive],
          suggestion: "upstream.duplicateName.suggestion"
        });
      }
      seenContexts.add(upstream.context);
    }
    for (const upstream of upstreams) {
      if (upstream.balancing === "ip_hash" && upstream.servers.some((backend) => backend.backup)) {
        const backupServer = upstream.servers.find((backend) => backend.backup)!;
        report({
          code: "upstream.ipHashWithBackup",
          severity: "error",
          loc: backupServer.directive.loc,
          params: { name },
          nodes: [backupServer.directive, upstream.directive],
          suggestion: "upstream.ipHashWithBackup.suggestion"
        });
      }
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

const ORIGIN_REF_VAR = /^\$(?:\{http_(?:origin|referer)\}|http_(?:origin|referer))$/;
const HTTP_ORIGIN_VAR = /^\$(?:\{http_origin\}|http_origin)$/;

function headersAt(block: NginxBlock, http?: NginxBlock) {
  const chain: NginxBlock[] = [];
  for (let scope: NginxBlock | undefined = block; scope; scope = scope.parent) {
    chain.push(scope);
    if (scope.name === "http") break;
    if (scope.name === "server") {
      if (http) chain.push(http);
      break;
    }
  }
  return resolveAddHeaders(chain);
}

function checkSecurity({ model, report }: AnalysisContext) {
  for (const map of model.maps) {
    if (!ORIGIN_REF_VAR.test(map.source)) continue;
    for (const child of map.directive.children) {
      if ("children" in child || child.name === "default" || child.name === "hostnames" || child.name.startsWith("\\"))
        continue;
      const regexMatch = /^~\*?(.+)$/.exec(child.name);
      if (regexMatch && isWeakOriginRegex(regexMatch[1])) {
        report({
          code: "security.insecureCorsRegex",
          severity: "warning",
          loc: child.loc,
          params: { variable: map.source, pattern: regexMatch[1] },
          nodes: [child, map.directive],
          suggestion: "security.insecureCorsRegex.suggestion"
        });
      }
    }
  }

  for (const node of walkNodes(model.root)) {
    if ("children" in node) {
      // Check `allow` without `deny all` inside any block.
      const allows = childDirectives(node, "allow").filter((d) => d.args[0] !== "all");
      const denies = childDirectives(node, "deny");
      if (allows.length > 0 && !denies.some((d) => d.args[0] === "all")) {
        report({
          code: "security.allowWithoutDeny",
          severity: "warning",
          loc: allows[0].loc,
          nodes: [allows[0], node],
          suggestion: "security.allowWithoutDeny.suggestion"
        });
      }

      // Check weak Origin/Referer regexes in `if ($http_origin ~* ...)`.
      // Only treat an `if` as a safe origin allowlist guard if it matches `$http_origin`
      // via exact `=` (non-empty) or a strict positive regex `~`/`~*`.
      let isStrictOriginGuardIf = false;
      if (node.name === "if") {
        const cond = parseIfCondition(node.args);
        if (cond[0] && ORIGIN_REF_VAR.test(cond[0])) {
          const isOrigin = HTTP_ORIGIN_VAR.test(cond[0]);
          if (cond.length >= 3 && /^(~|~\*)$/.test(cond[1])) {
            if (isWeakOriginRegex(cond[2])) {
              report({
                code: "security.insecureCorsRegex",
                severity: "warning",
                loc: node.loc,
                params: { variable: cond[0], pattern: cond[2] },
                nodes: [node],
                suggestion: "security.insecureCorsRegex.suggestion"
              });
            } else if (isOrigin) {
              isStrictOriginGuardIf = true;
            }
          } else if (isOrigin && cond.length >= 3 && cond[1] === "=" && cond[2] !== "") {
            isStrictOriginGuardIf = true;
          }
        }
      }

      // Check dangerous Access-Control-Allow-Origin + Access-Control-Allow-Credentials combinations.
      const local = childDirectives(node, "add_header");
      if (local.length) {
        const { effective: headers } = headersAt(node, model.http);
        const acao = headers.find((d) => d.args[0]?.toLowerCase() === "access-control-allow-origin");
        const acac = headers.find((d) => d.args[0]?.toLowerCase() === "access-control-allow-credentials");
        // An inherited pair was already checked at its declaring scope.
        if (acao && acac && (local.includes(acao) || local.includes(acac))) {
          const acaoVal = parseAddHeader(acao.args).value.trim();
          const acacVal = parseAddHeader(acac.args).value.trim().toLowerCase();
          const wildcard = acaoVal === "*";
          const rawReflect = HTTP_ORIGIN_VAR.test(acaoVal) && !isStrictOriginGuardIf;
          if (acacVal === "true" && (wildcard || rawReflect)) {
            report({
              code: "security.insecureCorsCredentials",
              severity: "warning",
              loc: local.includes(acao) ? acao.loc : acac.loc,
              params: { origin: acaoVal },
              nodes: [acao, acac],
              suggestion: "security.insecureCorsCredentials.suggestion"
            });
          }
        }
      }
      continue;
    }

    if (node.name === "autoindex" && node.args[0]?.toLowerCase() === "on") {
      report({
        code: "security.autoindexOn",
        severity: "warning",
        loc: node.loc,
        nodes: [node],
        suggestion: "security.autoindexOn.suggestion"
      });
      continue;
    }

    if (
      node.name === "valid_referers" &&
      node.args.includes("none") &&
      node.args.some((arg) => arg !== "none" && arg !== "blocked")
    ) {
      report({
        code: "security.validReferersNone",
        severity: "warning",
        loc: node.loc,
        nodes: [node],
        suggestion: "security.validReferersNone.suggestion"
      });
      continue;
    }

    if (node.name === "merge_slashes" && node.args[0] === "off") {
      report({
        code: "security.mergeSlashesOff",
        severity: "warning",
        loc: node.loc,
        nodes: [node],
        suggestion: "security.mergeSlashesOff.suggestion"
      });
      continue;
    }

    if (node.name === "proxy_set_header") {
      const headerName = node.args[0]?.toLowerCase();
      const headerVal = node.args.slice(1).join(" ");
      if (headerName === "host" && /\$(?:\{http_host\}|http_host)\b/.test(headerVal)) {
        report({
          code: "security.hostSpoofing",
          severity: "warning",
          loc: node.loc,
          nodes: [node],
          suggestion: "security.hostSpoofing.suggestion"
        });
      }
      checkCrlfVariables(node, headerVal, report);
      continue;
    }

    if (node.name === "add_header") {
      const { name: headerName, value: headerVal, always: hasAlways } = parseAddHeader(node.args);
      checkCrlfVariables(node, headerVal, report);
      if (SECURITY_HEADERS.includes(headerName.toLowerCase()) && !hasAlways) {
        report({
          code: "security.addHeaderMissingAlways",
          severity: "info",
          loc: node.loc,
          params: { header: headerName },
          nodes: [node],
          suggestion: "security.addHeaderMissingAlways.suggestion"
        });
      }
      continue;
    }

    if (node.name === "return") {
      const status = Number(node.args[0]);
      if ([301, 302, 303, 307, 308].includes(status)) {
        checkCrlfVariables(node, node.args.slice(1).join(" "), report);
      }
      continue;
    }

    if (node.name === "rewrite") {
      const replacement = node.args[1] ?? "";
      const flag = node.args[2];
      if (flag === "redirect" || flag === "permanent" || /^(https?:\/\/|\$scheme)/.test(replacement)) {
        checkCrlfVariables(node, replacement, report);
      }
    }
  }
}

function checkCrlfVariables(node: NginxNode, value: string, report: AnalysisContext["report"]) {
  for (const v of extractVariables(value)) {
    if (CRLF_UNSAFE_VARS.has(v) || v.startsWith("arg_")) {
      report({
        code: "security.crlfInjection",
        severity: "warning",
        loc: node.loc,
        params: { directive: node.name, variable: `$${v}` },
        nodes: [node],
        suggestion: "security.crlfInjection.suggestion"
      });
      return;
    }
  }
}

function checkSecrets({ model, report }: AnalysisContext) {
  for (const node of walkNodes(model.root)) {
    if ("children" in node) continue;
    const val = node.args[1] ?? "";
    const hasVarRef = /\$(?:\{?[a-zA-Z_]|\d)/.test(val);
    const suspicious =
      (["proxy_set_header", "fastcgi_param", "uwsgi_param", "scgi_param"].includes(node.name) &&
        SENSITIVE_HEADERS.test(node.args[0] ?? "") &&
        Boolean(val) &&
        !hasVarRef) ||
      (node.name === "set" &&
        SECRET_VARIABLE.test(node.args[0] ?? "") &&
        Boolean(val) &&
        !hasVarRef &&
        val.length >= 8) ||
      /^[a-z]+:\/\/[^/\s:@]+:[^@\s]+@/.test(node.args.join(" "));
    if (suspicious) {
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
  "index",
  "autoindex",
  "stub_status",
  "empty_gif",
  "flv",
  "mp4",
  "deny",
  "perl",
  "js_content",
  "content_by_lua_file",
  "content_by_lua_block"
];

function hasHandler(block: NginxBlock): boolean {
  return block.children.some((child) =>
    "children" in child
      ? (child.name === "if" && hasHandler(child)) || child.name === "location" || child.name === "limit_except"
      : HANDLERS.includes(child.name)
  );
}

function isAnchored(pattern: string) {
  return (
    /^\^/.test(pattern) ||
    /^(?:\(\?[a-z]+\))?\\A/.test(pattern) ||
    /^\\A/.test(pattern) ||
    /^\(\?[a-z]*[ims][a-z]*\)\^/.test(pattern)
  );
}

function isFullyAnchored(pattern: string) {
  return isAnchored(pattern) && (/(?<!\\)\$$/.test(pattern) || /\\[zZ]$/.test(pattern));
}

function hasTopLevelAlternation(pattern: string) {
  let depth = 0;
  let inClass = false;
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (ch === "\\") {
      i += 1;
      continue;
    }
    if (inClass) {
      if (ch === "]") inClass = false;
      continue;
    }
    if (ch === "[") {
      inClass = true;
    } else if (ch === "(") {
      depth += 1;
    } else if (ch === ")" && depth > 0) {
      depth -= 1;
    } else if (ch === "|" && depth === 0) {
      return true;
    }
  }
  return false;
}

function isWeakOriginRegex(pattern: string) {
  if (!isFullyAnchored(pattern) || hasTopLevelAlternation(pattern)) return true;
  // Strip character classes `[...]` before checking for unescaped literal dots or permissive `.*` / `.+`.
  const withoutClasses = pattern.replace(/\[(?:\\.|[^\]])*\]/g, "");
  return /(?<!\\)\.(?=[a-z]{2,})/i.test(withoutClasses) || /(?<!\\)\.[*+]/.test(withoutClasses);
}
