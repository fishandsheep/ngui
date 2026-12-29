/** Directives that hand a request to an upstream or a specific peer. */
export const PASS_DIRECTIVES = ["proxy_pass", "fastcgi_pass", "grpc_pass", "uwsgi_pass", "scgi_pass", "memcached_pass"];

/** Directives that change where a request goes without leaving nginx. */
export const ROUTE_DIRECTIVES = ["rewrite", "return", "try_files"];

/** `http://upstream/path` → `upstream`; `http://unix:/sock:/uri` → `unix:/sock`. */
export function upstreamName(target: string) {
  const stripped = target.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "");
  if (stripped.startsWith("unix:")) {
    const afterUnix = stripped.slice(5);
    const colon = afterUnix.indexOf(":");
    return colon >= 0 ? `unix:${afterUnix.slice(0, colon)}` : stripped;
  }
  if (stripped.startsWith("[")) {
    const end = stripped.indexOf("]");
    if (end > 0) {
      const rest = stripped.slice(end + 1);
      const portMatch = rest.match(/^:\d+/);
      return `${stripped.slice(0, end + 1)}${portMatch ? portMatch[0] : ""}`;
    }
  }
  return stripped.split(/[/?]/)[0];
}

/**
 * True for `proxy_pass` targets that carry a URI part (including a bare
 * trailing slash like `http://backend/` or `http://unix:/app.sock:/`).
 */
export function hasUriPart(target: string) {
  const stripped = target.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "");
  if (stripped.startsWith("unix:")) {
    const afterUnix = stripped.slice(5);
    const colon = afterUnix.indexOf(":");
    return colon >= 0 && colon < afterUnix.length - 1;
  }
  const slash = stripped.indexOf("/");
  return slash >= 0;
}

/** First nginx variable referenced in a template (`$var` or `${var}`), without the `$`. */
export function firstVariable(template: string) {
  return /\$\{?([a-zA-Z_][a-zA-Z0-9_]*)\}?/.exec(template)?.[1];
}

/** All nginx variable names referenced in a template (`$var`, `${var}`, `$1`, `${1}`). */
export function extractVariables(template: string): string[] {
  const found: string[] = [];
  const pattern = /\$(?:\{([a-zA-Z0-9_]+)\}|([a-zA-Z_][a-zA-Z0-9_]*|\d))/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(template))) {
    const name = match[1] ?? match[2];
    if (name && !found.includes(name)) found.push(name);
  }
  return found;
}

/**
 * Parses `add_header name value [always]` following nginx's exact rule:
 * `always` is only recognized as a trailing flag when at least 3 arguments are present.
 */
export function parseAddHeader(args: string[]): { name: string; value: string; always: boolean } {
  const name = args[0] ?? "";
  const always = args.length >= 3 && args[args.length - 1] === "always";
  const valueArgs = always ? args.slice(1, -1) : args.slice(1);
  return { name, value: valueArgs.join(" "), always };
}

/** Strips nginx's required outer parentheses from `if (…)` arguments. */
export function parseIfCondition(args: string[]): string[] {
  const result = [...args];
  if (result.length > 0 && result[0].startsWith("(")) result[0] = result[0].slice(1);
  if (result.length > 0 && result[result.length - 1].endsWith(")")) {
    result[result.length - 1] = result[result.length - 1].slice(0, -1);
  }
  return result.filter((arg) => arg !== "");
}
