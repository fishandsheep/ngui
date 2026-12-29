import type { MessageTemplate } from "../types";

/**
 * English messages produced by the static-inference engine: parse errors,
 * configuration checks and route traces. Keys are referenced by name in the
 * engine, so every key here is verified at compile time.
 *
 * Identifiers from the configuration are wrapped in backticks; the interface
 * renders those spans as code.
 */
export const engineEn = {
  // --- Parsing -------------------------------------------------------------------------
  "parse.unexpectedClosingBrace": "Unexpected `}`: no block is open here.",
  "parse.missingTerminator": "Directive `{directive}` is not terminated by `;` or `{`.",
  "parse.unclosedBlock": "Block `{directive}` is never closed with `}`.",
  "parse.unclosedQuote": "Unclosed {quote} quote.",
  "parse.nestingTooDeep": "Blocks are nested deeper than {limit} levels; parsing stopped here.",
  "parse.sourceTruncated": "Configuration exceeds the parser size limit; remaining lines were not analyzed.",

  // --- nginx's own output --------------------------------------------------------------
  "nginx.reported": "nginx reported `[{level}] {message}`",
  "nginx.testFailed": "nginx reported that the configuration test failed: {message}",

  // --- Source ---------------------------------------------------------------------------
  "source.includesNotExpanded":
    "`include {path}` is not expanded. Paste the output of `nginx -T`, which contains every included file.",
  "source.includesNotExpanded.suggestion": "Run `nginx -T` on the server and paste its complete output.",
  "core.duplicateBlock": "More than one `{name}` block; nginx refuses to start (`duplicate`).",
  "core.duplicateBlock.suggestion": "Merge the `{name}` blocks into one.",

  // --- Servers --------------------------------------------------------------------------
  "server.missingListen": "Server block has no `listen` directive; nginx uses `*:80`.",
  "server.missingListen.suggestion": "Add an explicit `listen` so the entry point is unambiguous.",
  "server.missingServerName": "HTTP server block has no `server_name`; it only answers as the default server.",
  "server.missingServerName.suggestion": "Add `server_name` if this server should answer named hosts.",
  "server.duplicateListen": "Duplicate `listen {value}` in the same server.",
  "server.duplicateListen.suggestion": "Keep one `listen` per socket unless the duplication is intentional.",
  "server.duplicateDefaultServer": "`{listen}` has more than one `default_server`; nginx refuses to start.",
  "server.duplicateDefaultServer.suggestion": "Mark only one server per listen socket as `default_server`.",
  "server.duplicateListenOptions": "`{listen}` sets socket options in more than one server; nginx refuses to start.",
  "server.duplicateListenOptions.suggestion":
    "Declare socket options such as `backlog` or `reuseport` on a single `listen` for this socket.",
  "server.invalidServerName": "`{name}` is not a valid server name; nginx refuses to start.",
  "server.invalidServerName.suggestion":
    "Use an exact name, a wildcard at a dot boundary (`*.example.com`), or a regex (`~^…$`).",
  "server.regexNotEvaluable": "Regex server name `{name}` uses PCRE syntax the analysis cannot evaluate.",
  "server.regexRisky":
    "Regex server name `{name}` has nested unbounded quantifiers and may backtrack catastrophically.",
  "server.regexUnanchored": "Regex server name `{name}` is not anchored with `^` and `$`.",
  "server.duplicateServerName": "`{name}` is defined again on the same listen socket; nginx ignores this one.",
  "server.duplicateServerName.suggestion": "Keep one server per name and listen socket.",
  "server.listen443WithoutSsl": "`listen {value}` uses port 443 without `ssl`.",
  "server.listen443WithoutSsl.suggestion": "Add `ssl`, or move this server to another port.",
  "server.deprecatedListenHttp2": "`listen {value}` enables `http2` inline, which is deprecated since nginx 1.25.1.",
  "server.deprecatedListenHttp2.suggestion":
    "Remove `http2` from `listen` and use the standalone `http2 on;` directive instead.",
  "server.sslMissingCertificate":
    "`listen {listen}` enables `ssl` but no `ssl_certificate` is defined; nginx refuses to start.",
  "server.sslMissingCertificate.suggestion":
    "Add `ssl_certificate` and `ssl_certificate_key` to this server or the `http` block.",
  "server.sslMissingCertificateKey":
    "`ssl_certificate {certificate}` has no `ssl_certificate_key`; nginx refuses to start.",
  "server.sslMissingCertificateKey.suggestion": "Add the matching `ssl_certificate_key`.",
  "server.catchAllNotDefault":
    "`server_name {name}` is only a catch-all when this server is the default for `{listen}`. Unknown hosts currently go to `{other}`.",
  "server.catchAllNotDefault.suggestion":
    "Add `default_server` to this server's `listen`, or move the catch-all handling to `{other}`.",
  "server.noDefaultServer":
    "No server declares `default_server` for `{listen}`; the first listed server (`{names}`) receives requests for unknown hosts.",
  "server.noDefaultServer.suggestion":
    "Mark the intended fallback server with `listen … default_server` to make it explicit.",
  "server.returnShadowsRoutes":
    "`{value}` runs at server level before any location, so every request to this server gets this response.",
  "server.returnShadowsRoutes.suggestion":
    "Move the `return` into a location, or guard it with `if` when other routes must stay reachable.",
  "server.containsIf": "Server block contains an `if` block.",
  "server.containsIf.suggestion":
    "Prefer `map`, `return` in a location, or a separate server; `if` has surprising semantics.",

  // --- Locations ------------------------------------------------------------------------
  "location.duplicate": "Location `{path}` is declared twice; nginx refuses to start.",
  "location.duplicate.suggestion": "Merge the duplicate locations or make their patterns distinct.",
  "location.regexNotEvaluable": "Regex `{pattern}` in location `{path}` uses PCRE syntax the analysis cannot evaluate.",
  "location.regexRisky":
    "Regex `{pattern}` in location `{path}` has nested unbounded quantifiers and may backtrack catastrophically.",
  "location.regexRisky.suggestion": "Anchor the pattern and avoid repeating a group that already contains `+` or `*`.",
  "location.regexUnanchored": "Regex `{pattern}` in location `{path}` is not anchored with `^`.",
  "location.regexUnanchored.suggestion": "Anchor with `^` so nginx does not scan the whole URI.",
  "location.rewriteUnanchored": "Rewrite pattern `{pattern}` in `{path}` is not anchored with `^`.",
  "location.percentInPattern":
    "Location `{path}` contains `%`; nginx compares patterns against the decoded URI, so `%2F` never matches literally.",
  "location.percentInPattern.suggestion": "Write the decoded character (for example `/` instead of `%2F`).",
  "location.containsIf": "Location `{path}` contains an `if` block.",
  "location.containsIf.suggestion": "Prefer `map`, `try_files`, or a separate location; `if` has surprising semantics.",
  "location.noHandler": "Location `{path}` has no handler; it serves static files from the inherited `root`.",
  "location.noHandler.suggestion":
    "Add `proxy_pass`, `return`, `try_files`, or `root` if static files are not intended.",
  "location.proxyPassUriWithPrefix": "Prefix location `{path}` proxies to `{target}`, which has a URI part.",
  "location.proxyPassUriWithPrefix.suggestion":
    "Nginx replaces the matched prefix with that URI; confirm the path the backend receives.",
  "location.aliasTraversal":
    "`alias {alias}` ends with `/` but location `{path}` does not; a request to `{path}../` can escape the directory.",
  "location.aliasTraversal.suggestion":
    "Give the location a trailing slash, or use `root` when the location equals the last path segment.",
  "location.addHeaderOverrides": "Location `{path}` drops inherited security headers {headers}.",
  "location.addHeaderOverrides.suggestion": "Repeat the security headers inside this location.",
  "location.proxySetHeaderOverrides":
    "`proxy_set_header` in location `{path}` replaces all inherited proxy headers, dropping {headers}.",
  "location.proxySetHeaderOverrides.suggestion":
    "Repeat the inherited `proxy_set_header` directives inside this location.",
  "location.ifIsEvil":
    "`{directive}` inside a location-level `if` block has surprising nginx semantics (`if` is evil).",
  "location.ifIsEvil.suggestion":
    "Use `if` inside `location` only with `return` or `rewrite ... last`, or move the logic to `map` / `try_files`.",

  // --- Pass directives and upstreams ----------------------------------------------------
  "pass.noUpstreamBlock":
    "`{directive} {target}` has no matching `upstream` block; nginx resolves it as a hostname at startup.",
  "pass.noUpstreamBlock.suggestion":
    "Define `upstream {target}` if you meant a group, otherwise this is a direct host.",
  "pass.uriInRegexLocation":
    "`proxy_pass {target}` has a URI part inside regex location `{path}`; nginx refuses to start.",
  "pass.uriInRegexLocation.suggestion": "Remove the URI part, or use variables such as `http://$upstream$uri`.",
  "pass.uriInRestrictedContext": "`proxy_pass {target}` has a URI part inside `{context}`; nginx refuses to start.",
  "pass.uriInRestrictedContext.suggestion":
    "Remove the URI part from `proxy_pass` inside named locations, `if`, and `limit_except`.",
  "pass.variableWithoutResolver":
    "`{directive}` uses `{variable}` and no `resolver` is configured; nginx answers 500 unless the value names an upstream group.",
  "pass.variableWithoutResolver.suggestion":
    "Add `resolver`, or derive the variable from a `map` of known upstream names.",
  "upstream.empty": "Upstream `{name}` has no `server` entries; every request to it gets 502.",
  "upstream.empty.suggestion": "Add at least one `server`, or remove the upstream.",
  "upstream.duplicateName": "Upstream `{name}` is defined more than once; nginx refuses to start.",
  "upstream.duplicateName.suggestion": "Merge the definitions or rename one of them.",
  "upstream.duplicateBackend": "Upstream `{name}` lists backend `{target}` twice.",
  "upstream.duplicateBackend.suggestion": "Remove the duplicate, or make the balancing intent explicit with `weight`.",
  "upstream.allDown": "Every backend in upstream `{name}` is marked `down`; every request to it gets 502.",
  "upstream.allDown.suggestion": "Bring at least one backend back up before relying on this upstream.",
  "upstream.backupOnly":
    "Upstream `{name}` has only `backup` servers; they only receive traffic when no primary server is available.",
  "upstream.backupOnly.suggestion": "Add a primary server, or remove the `backup` flags.",
  "upstream.unused": "Upstream `{name}` is not referenced by any pass directive.",
  "upstream.unused.suggestion": "Remove it, or reference it from a `*_pass` directive.",
  "upstream.ipHashWithBackup":
    "Upstream `{name}` uses `ip_hash` together with a `backup` server; nginx refuses to start.",
  "upstream.ipHashWithBackup.suggestion": "Remove `backup` or switch from `ip_hash` to `hash $remote_addr consistent`.",
  "upstream.keepaliveMissingHttp11":
    'Upstream `{name}` enables `keepalive`, but `{location}` does not set `proxy_http_version 1.1` and `proxy_set_header Connection ""`.',
  "upstream.keepaliveMissingHttp11.suggestion":
    'Add `proxy_http_version 1.1;` and `proxy_set_header Connection "";` so upstream keepalive connections are reused.',

  // --- Security checks (Gixy-class) -----------------------------------------------------
  "security.crlfInjection":
    "`{directive}` interpolates decoded variable `{variable}`, which may allow HTTP header/CRLF injection.",
  "security.crlfInjection.suggestion":
    "Use `$request_uri` instead of `$uri`, or validate/sanitize user-controlled variables before inserting them into headers or redirects.",
  "security.ssrfProxyPass":
    "`{directive}` uses client-controlled variable `{variable}` in its target host, risking SSRF.",
  "security.ssrfProxyPass.suggestion":
    "Restrict targets through an explicit `map` allowlist of internal upstreams instead of interpolating raw client input.",
  "security.hostSpoofing": "`proxy_set_header Host $http_host` forwards the raw client `Host` header verbatim.",
  "security.hostSpoofing.suggestion":
    "Prefer `$host` (normalized by nginx) unless preserving a non-standard client port is required.",
  "security.allowWithoutDeny":
    "`allow` rule has no matching `deny all`; clients outside the allowlist are still permitted.",
  "security.allowWithoutDeny.suggestion": "Add `deny all;` after your `allow` rules to reject unlisted addresses.",
  "security.addHeaderMissingAlways":
    "Security header `{header}` via `add_header` omits `always`, so nginx drops it on 4xx/5xx responses.",
  "security.addHeaderMissingAlways.suggestion": "Append `always` to `add_header {header} ... always;`.",
  "security.mergeSlashesOff":
    "`merge_slashes off` disables slash normalization; `//admin` can bypass prefix locations such as `location /admin`.",
  "security.mergeSlashesOff.suggestion":
    "Keep `merge_slashes on` (the default) unless an upstream explicitly requires raw repeated slashes.",
  "security.insecureCorsRegex":
    "CORS/origin regex `{pattern}` on `{variable}` is unanchored or contains an unescaped dot, allowing lookalike origins to bypass validation.",
  "security.insecureCorsRegex.suggestion":
    "Anchor both ends with `^` and `$` and escape literal dots (`\\.`) — for example `^https://example\\.com$`.",
  "security.insecureCorsCredentials":
    "`Access-Control-Allow-Origin {origin}` is combined with `Access-Control-Allow-Credentials true`, which is rejected by browsers for `*` or exposes authenticated responses to arbitrary origins.",
  "security.insecureCorsCredentials.suggestion":
    "Validate `$http_origin` against a strict allowlist (via `map`) before reflecting it with credentials.",
  "security.validReferersNone":
    "`valid_referers` allows `none`, so requests without a `Referer` header bypass the restriction.",
  "security.validReferersNone.suggestion":
    "Remove `none` if the endpoint relies on `valid_referers` for hotlink or CSRF protection.",
  "security.autoindexOn": "`autoindex on` exposes directory listings when no index file matches.",
  "security.autoindexOn.suggestion":
    "Disable `autoindex` (`autoindex off;`) unless public directory browsing is explicitly intended.",

  // --- TLS and secrets ------------------------------------------------------------------
  "tls.insecureProtocols": "`ssl_protocols` enables {protocols}.",
  "tls.insecureProtocols.suggestion": "Allow only `TLSv1.2` and `TLSv1.3`.",
  "secret.embeddedCredential": "`{directive}` contains what looks like a credential.",
  "secret.embeddedCredential.suggestion":
    "Review before exporting or sharing this configuration; prefer reading secrets from a file.",

  // --- Request normalization ------------------------------------------------------------
  "request.invalid.host": "`{value}` is not a valid host.",
  "request.invalid.path": "`{value}` is not a valid request path.",
  "request.note.wsScheme": "WebSocket schemes are traced as {scheme}.",
  "request.note.starTarget": "A `*` request target (as in `OPTIONS *`) matches no location.",
  "request.note.decoded": "Percent-escapes decoded: `{from}` → `{to}`.",
  "request.note.mergedSlashes": "Repeated slashes merged (`merge_slashes` is on): `{from}` → `{to}`.",
  "request.note.resolvedDots": "Dot segments resolved: `{from}` → `{to}`.",
  "request.rejected.noLeadingSlash": "The request target does not start with `/`; nginx answers 400 Bad Request.",
  "request.rejected.invalidEscape": "The URI contains an invalid percent-escape; nginx answers 400 Bad Request.",
  "request.rejected.controlCharacter": "The URI contains a control character; nginx answers 400 Bad Request.",
  "request.rejected.aboveRoot": "The URI climbs above the root with `..`; nginx answers 400 Bad Request.",
  "request.rejected.tooLong": "The request line exceeds 8 KiB; nginx answers 400 before routing.",

  // --- Trace: request and server --------------------------------------------------------
  "trace.request.title": "Request `{request}`",
  "trace.server.title": "Server `{names}` answers on `{listen}`",
  "trace.server.exact": "Host `{host}` matches `server_name {name}` exactly.",
  "trace.server.wildcard": "Host `{host}` matches the wildcard name `{name}`.",
  "trace.server.regex": "Host `{host}` matches the regex name `{name}`.",
  "trace.server.defaultFlag": "No name matches `{host}`; this server is the `default_server` for the socket.",
  "trace.server.firstListed":
    "No name matches `{host}` and nothing declares `default_server`, so the first listed server (`{names}`) is used.",
  "trace.server.noHost": "The request carries no Host; the default server (`{names}`) is used.",
  "trace.server.peers": (p) =>
    p.count === 1 ? "This is the only server on the socket." : `${p.count} servers share this socket.`,
  "trace.server.regexNotEvaluable": "Regex server name `{name}` could not be evaluated and is assumed not to match.",
  "trace.server.addressDependent":
    "Servers bound to a specific address (`{names}`) were not considered; the request is assumed to arrive on the wildcard listener.",
  "trace.server.sslMismatchHttps": "This is a plain HTTP listener; a TLS request cannot be served here.",
  "trace.server.sslMismatchHttp":
    "This listener expects TLS; nginx answers 400 (`The plain HTTP request was sent to HTTPS port`).",
  "trace.noServer.title": "Nothing listens on port {port}. HTTP listeners in this configuration: {ports}.",
  "trace.noServer.noHttp": "The configuration has no `http` block, so no HTTP request can be served.",
  "trace.noServer.streamPort": "Port {port} is a `stream` (L4) listener; HTTP routing does not apply.",

  // --- Trace: locations -----------------------------------------------------------------
  "trace.location.title": "Location `{location}` matches `{uri}`",
  "trace.location.titleServer": "No location matches `{uri}`; server-level configuration handles the request",
  "trace.location.exact": "Exact match `location = {pattern}`; the search ends here.",
  "trace.location.prefix": "Longest matching prefix is `location {pattern}`; regexes are checked next.",
  "trace.location.prefixPriority": "`location ^~ {pattern}` is the longest prefix; regexes are skipped.",
  "trace.location.regex": "First matching regex: `location {modifiers} {pattern}`.",
  "trace.location.regexChecked": "Regexes that did not match: {patterns}.",
  "trace.location.regexNone": (p) =>
    p.count === 0
      ? "No regex location is evaluable."
      : `${p.count} regex location${p.count === 1 ? "" : "s"} did not match: ${p.patterns}`,
  "trace.location.regexSkipped": "Regex locations are not checked because of `^~`: {patterns}.",
  "trace.location.none": "No location matches; nginx applies the server-level configuration.",
  "trace.location.autoRedirect": "`location {pattern}` ends with `/` and proxies; nginx answers 301 to `{location}`.",
  "trace.location.internal": "`location {pattern}` is `internal`; external requests get 404.",
  "trace.location.named": "Jump to the named location `{name}`",

  // --- Trace: rewrite phase -------------------------------------------------------------
  "trace.phase.serverRewrite": "Server-level rewrite phase",
  "trace.phase.locationRewrite": "Rewrite phase in `{location}`",
  "trace.if.true": "`if ({condition})` is true.",
  "trace.if.false": "`if ({condition})` is false.",
  "trace.if.unknown": "`if ({condition})` depends on {value}; both branches are traced.",
  "trace.if.assumedTrue": "Assuming `if ({condition})` is true.",
  "trace.break": "`break` stops rewrite processing.",
  "trace.rewrite.set": "`set {name}` → `{value}`.",
  "trace.rewrite.notMatched": "`{pattern}` does not match the current URI.",
  "trace.rewrite.matched": "`{pattern}` matches; the URI becomes `{uri}`.",
  "trace.rewrite.last": "`{pattern}` matches with `last`; the location search restarts with `{uri}`.",
  "trace.rewrite.break": "`{pattern}` matches with `break`; the request stays here with `{uri}`.",
  "trace.rewrite.redirect": "`{pattern}` matches; nginx answers {status} with `Location: {location}`.",
  "trace.rewrite.regexNotEvaluable": "`{pattern}` cannot be evaluated statically; this rewrite is skipped.",
  "trace.rewrite.unknownTarget": "The rewritten URI depends on unknown values ({value}).",
  "trace.rewrite.emptyUri": "`{pattern}` rewrites to an empty URI; nginx answers 500.",
  "trace.return.status": "`return` answers {status}.",
  "trace.return.body": "`return` answers {status} with a literal body.",
  "trace.return.redirect": "`return` answers {status} with `Location: {location}`.",
  "trace.return.close": "`return 444` closes the connection without a response.",
  "trace.return.invalid": "`return {value}` is not valid; nginx refuses to start.",

  // --- Trace: content -------------------------------------------------------------------
  "trace.content.limitExcept": "`limit_except {methods}` does not allow {method}; nginx answers 403.",
  "trace.content.accessDenied": "`deny all` rejects the request; nginx answers 403.",
  "trace.content.proxy": "`{directive}` sends the request to `{target}`",
  "trace.content.proxyUnix": "`{directive}` sends the request to the Unix socket `{target}`",
  "trace.content.tryFiles": "`try_files` probes, in order: {candidates}",
  "trace.content.tryFilesHit": "`try_files`: `{path}` is served from this location if it exists",
  "trace.content.tryFilesFallback": "`try_files`: when nothing exists the request continues internally at `{target}`",
  "trace.content.tryFilesReturn": "`try_files`: when nothing exists nginx answers {status}",
  "trace.content.tryFilesNamed": "`try_files`: when nothing exists the request continues in `{name}`",
  "trace.content.namedMissing": "Named location `{name}` does not exist; nginx answers 500.",
  "trace.content.dynamicHandler": "`{directive}` is a dynamic handler that static analysis cannot follow.",
  "trace.content.defaultRoot": "No `root` is set; nginx uses its default `html` directory.",
  "trace.content.staticFile": "Serves the static file `{file}`",
  "trace.content.otherwiseNotFound": "If the file does not exist: 404.",
  "trace.content.otherwiseDirectory": "If the path is a directory: 301 to the URI with a trailing `/`.",
  "trace.content.directory": "Directory request: looks for the index file(s) {files} in `{uri}`",
  "trace.content.indexRedirect": "When `{file}` exists the request is internally redirected to `{uri}`.",
  "trace.content.otherwiseForbidden": "Without an index file and with `autoindex off`: 403.",
  "trace.content.otherwiseListing": "Without an index file and with `autoindex on`: a directory listing.",
  "trace.content.autoindex": "`autoindex on` lists the directory.",

  // --- Trace: upstreams -----------------------------------------------------------------
  "trace.upstream.uriSent": "The backend receives `{method} {uri}`.",
  "trace.upstream.rawUri": "The URI was not rewritten, so the client's original request target is forwarded as sent.",
  "trace.upstream.uriRewritten": "The URI was rewritten; nginx forwards the rewritten, normalized URI.",
  "trace.upstream.uriReplaced": "The matched prefix `{prefix}` is replaced by `{replacement}`.",
  "trace.upstream.uriVariable": "`{directive}` contains variables and a URI part; `{uri}` is sent as written.",
  "trace.upstream.noUpstream": "`{target}` has no `upstream` block; nginx resolves it as a hostname.",
  "trace.upstream.targetUnknown": "The target depends on unknown values ({vars}).",
  "trace.upstream.resolver":
    "`{directive}` uses variables; without a `resolver` nginx answers 500 unless the value names an upstream group.",
  "trace.upstream.roundRobin": (p) =>
    `Round-robin picks one of ${p.count} eligible backend${p.count === 1 ? "" : "s"}.`,
  "trace.upstream.ipHash": (p) => `\`ip_hash\` picks the backend from the client IP; ${p.count} eligible.`,
  "trace.upstream.hash": "`hash {key}` picks the backend from the hashed key; {count} eligible.",
  "trace.upstream.random": (p) => `\`random\` picks one of ${p.count} eligible backend${p.count === 1 ? "" : "s"}.`,
  "trace.upstream.leastConn": (p) =>
    `\`least_conn\` prefers the backend with the fewest connections; ${p.count} eligible.`,
  "trace.upstream.leastTime": (p) =>
    `\`least_time\` prefers the backend with the lowest response time; ${p.count} eligible.`,
  "trace.upstream.down": (p) =>
    `${p.count} backend${p.count === 1 ? " is marked" : "s are marked"} \`down\` and receive${p.count === 1 ? "s" : ""} no traffic.`,
  "trace.upstream.backup": (p) =>
    `${p.count} backup server${p.count === 1 ? "" : "s"} only receive${p.count === 1 ? "s" : ""} traffic when no primary server is available.`,
  "trace.upstream.noLive": "Every backend of `{name}` is `down`; nginx answers 502 (`no live upstreams`).",
  "trace.upstream.websocket": "`Upgrade` and `Connection` headers are forwarded, which enables WebSocket upgrades.",

  // --- Trace: error pages and limits ----------------------------------------------------
  "trace.errorPage.redirect": "`error_page {status}` internally redirects to `{target}`",
  "trace.errorPage.overwrite": "The response status becomes {status}.",
  "trace.errorPage.named": "`error_page {status}` continues in the named location `{target}`",
  "trace.errorPage.external": "`error_page {status}` answers {code} with `Location: {target}`",
  "trace.limit.filesystem": "Whether files and directories exist is only known at runtime.",
  "trace.limit.runtime": "The outcome depends on runtime state: {value}.",
  "trace.limit.regex": "Regex `{pattern}` could not be evaluated in the browser.",
  "trace.limit.thirdParty": "Lua, njs, Perl and third-party modules are not simulated.",
  "trace.limit.access": "Address based access rules (`{rule}`) depend on the client and are not evaluated.",
  "trace.limit.cycle":
    "These steps repeat indefinitely; nginx gives up after {limit} URI changes and answers 500 (`rewrite or internal redirection cycle`).",
  "trace.static.assumeMissing": "Assuming the file does not exist.",
  "trace.static.assumeNoIndex": "Assuming no index file exists.",
  "trace.tryFiles.assumeMissing": "Assuming none of the probed paths exist.",
  "trace.tryFiles.assumeExists": "Assuming a probed path exists.",
  "trace.limit.gaveUp": "The request could not be resolved within the analysis limits.",
  "trace.limit.timeout":
    "Tracing timed out (possible catastrophic regex backtracking); the worker was stopped to keep the UI responsive.",
  "trace.limit.incomplete": "The configuration has parse errors; parts of it are missing from the analysis.",

  // --- Trace: summaries -----------------------------------------------------------------
  "trace.summary.proxy": "{request} → {where} → {upstream}{uri}",
  "trace.summary.redirect": "{request} → {status} redirect to {location}",
  "trace.summary.return": "{request} → {status} from {where}",
  "trace.summary.static": "{request} → static file {file}",
  "trace.summary.listing": "{request} → directory listing from {where}",
  "trace.summary.errorPage": "{request} → {status} from {where}, answered by {file}",
  "trace.summary.forbidden": "{request} → 403 from {where}",
  "trace.summary.notFound": "{request} → 404 from {where}",
  "trace.summary.serverError": "{request} → {status} from {where}",
  "trace.summary.rejected": "{request} → rejected with {status}",
  "trace.summary.unknown": "{request} → the outcome cannot be determined statically"
} satisfies Record<string, MessageTemplate>;

export type EngineMessageKey = keyof typeof engineEn;
