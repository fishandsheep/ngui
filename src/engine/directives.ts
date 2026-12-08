import type { NginxDirective } from "./ast";

/** Directives that hand a request to an upstream or a specific peer. */
export const PASS_DIRECTIVES = ["proxy_pass", "fastcgi_pass", "grpc_pass", "uwsgi_pass", "scgi_pass", "memcached_pass"];

/** Directives that change where a request goes without leaving nginx. */
export const ROUTE_DIRECTIVES = ["rewrite", "return", "try_files"];

export function isPassDirective(directive: NginxDirective) {
  return PASS_DIRECTIVES.includes(directive.name);
}

/** `http://upstream/path` → `upstream`; `unix:/sock` stays as written. */
export function upstreamName(target: string) {
  const stripped = target.replace(/^[a-z]+:\/\//, "");
  return stripped.startsWith("unix:") ? stripped : stripped.split(/[/?]/)[0];
}

/** True for `http://host/path` style targets that carry a URI part. */
export function hasUriPart(target: string) {
  const stripped = target.replace(/^[a-z]+:\/\//, "");
  const slash = stripped.indexOf("/");
  return slash >= 0 && slash < stripped.length - 1;
}

/** First nginx variable referenced in a template, without the `$`. */
export function firstVariable(template: string) {
  return /\$([a-zA-Z_][a-zA-Z0-9_]*)/.exec(template)?.[1];
}
