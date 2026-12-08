import type { Message } from "../../i18n/types";

/**
 * Mirrors `ngx_http_parse_complex_uri` for the cases that matter to routing:
 * percent-decoding, collapsing repeated slashes and resolving `.` and `..`.
 * nginx matches locations against the *normalized* URI, so skipping this
 * produces wrong answers for `/a//b`, `/a/../b` and `/a%20b`.
 */

export interface NormalizedUri {
  uri: string;
  args: string;
  /** True when normalization changed what the client sent. */
  changed: boolean;
  /** Set when nginx answers 400 before any location is considered. */
  rejected?: Message;
  notes: Message[];
}

const HEX = /^[0-9a-fA-F]{2}$/;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: false });
/** nginx's default `large_client_header_buffers` cap for the request line. */
export const MAX_REQUEST_LINE = 8 * 1024;

export function normalizeUri(path: string, args: string, mergeSlashes: boolean): NormalizedUri {
  const notes: Message[] = [];

  if (path.length + args.length > MAX_REQUEST_LINE) {
    return { uri: path, args, changed: false, rejected: { key: "request.rejected.tooLong" }, notes };
  }

  if (path === "*") {
    return { uri: "*", args, changed: false, notes: [{ key: "request.note.starTarget" }] };
  }

  if (!path.startsWith("/")) {
    return { uri: path, args, changed: false, rejected: { key: "request.rejected.noLeadingSlash" }, notes };
  }

  const decoded = percentDecode(path);
  if (decoded === null) {
    return { uri: path, args, changed: false, rejected: { key: "request.rejected.invalidEscape" }, notes };
  }
  if (decoded !== path) {
    notes.push({ key: "request.note.decoded", params: { from: path, to: decoded } });
  }
  // eslint-disable-next-line no-control-regex -- detecting control characters is the point
  if (/[\u0000-\u001f\u007f]/.test(decoded)) {
    return { uri: decoded, args, changed: true, rejected: { key: "request.rejected.controlCharacter" }, notes };
  }

  const merged = mergeSlashes ? decoded.replace(/\/{2,}/g, "/") : decoded;
  if (merged !== decoded) {
    notes.push({ key: "request.note.mergedSlashes", params: { from: decoded, to: merged } });
  }

  // The leading empty element marks the root; `..` may never climb above it.
  const parts = merged.split("/");
  const resolved: string[] = [""];
  let resolvedDots = false;

  for (let index = 1; index < parts.length; index += 1) {
    const segment = parts[index];
    const last = index === parts.length - 1;

    if (segment === ".") {
      resolvedDots = true;
      if (last) resolved.push("");
      continue;
    }

    if (segment === "..") {
      resolvedDots = true;
      if (resolved.length <= 1) {
        return { uri: merged, args, changed: true, rejected: { key: "request.rejected.aboveRoot" }, notes };
      }
      resolved.pop();
      if (last) resolved.push("");
      continue;
    }

    resolved.push(segment);
  }

  const uri = resolved.join("/") || "/";
  if (resolvedDots && merged !== uri) {
    notes.push({ key: "request.note.resolvedDots", params: { from: merged, to: uri } });
  }

  return { uri, args, changed: uri !== path, notes };
}

/** Returns `null` for malformed escapes such as `%ZZ`, which nginx rejects with 400. */
function percentDecode(value: string): string | null {
  if (!value.includes("%")) return value;

  const bytes: number[] = [];
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];
    if (char === "%") {
      const hex = value.slice(index + 1, index + 3);
      if (!HEX.test(hex)) return null;
      bytes.push(Number.parseInt(hex, 16));
      index += 2;
      continue;
    }
    bytes.push(...encoder.encode(char));
  }

  return decoder.decode(new Uint8Array(bytes));
}
