import { compileRegex } from "../regex";
import type { MapModel } from "../model";
import type { Scheme } from "../types";

/**
 * Evaluation of nginx variables and `if` conditions.
 *
 * A value is either known (fully determined by the request and the
 * configuration) or unknown (depends on the client, the filesystem or the
 * clock). The engine never guesses: an unknown value lowers confidence and is
 * reported, never substituted with a placeholder that looks like an answer.
 */

export interface Value {
  text: string;
  known: boolean;
  /** Variables that prevented a definitive answer. */
  unknownVariables: string[];
}

export const literal = (text: string): Value => ({ text, known: true, unknownVariables: [] });

/** Live view of the request as rewrite phases change it. */
export interface RequestRuntime {
  scheme: Scheme;
  host: string;
  port: number;
  /** Request target as the client sent it, query included. */
  rawUri: string;
  /** Current, possibly rewritten URI. */
  uri: string;
  args: string;
  method: string;
  headers: Record<string, string>;
  /** First `server_name` of the selected server. */
  serverName: string;
}

export interface VariableScope {
  request: RequestRuntime;
  /** Numbered captures of the most recent regex match. */
  captures: string[];
  namedCaptures: Record<string, string>;
  /** Values assigned by `set`. */
  variables: Map<string, Value>;
  maps: MapModel[];
  documentRoot?: string;
}

export interface ConditionResult {
  result?: boolean;
  captures?: string[];
  namedCaptures?: Record<string, string>;
  /** The part of the condition that depends on runtime state. */
  dependsOn?: string;
}

const VARIABLE = /\$(?:\{(\d+|[a-zA-Z_][a-zA-Z0-9_]*)\}|(\d+|[a-zA-Z_][a-zA-Z0-9_]*))/g;
const VARIABLE_TEST = /\$(?:\{(\d+|[a-zA-Z_][a-zA-Z0-9_]*)\}|(\d+|[a-zA-Z_][a-zA-Z0-9_]*))/;
const FILE_OPERATORS = new Set(["-f", "!-f", "-d", "!-d", "-e", "!-e", "-x", "!-x"]);

export function containsVariables(template: string) {
  return VARIABLE_TEST.test(template);
}

export function evaluate(template: string, scope: VariableScope, visiting?: Set<string>): Value {
  const unknown = new Set<string>();
  let known = true;
  const text = template.replace(VARIABLE, (match, braced?: string, bare?: string) => {
    const name = braced ?? bare ?? "";
    const value = lookupVariable(name, scope, visiting);
    if (!value) {
      unknown.add(name);
      known = false;
      return match;
    }
    if (!value.known) {
      value.unknownVariables.forEach((item) => unknown.add(item));
      known = false;
    }
    return value.text;
  });

  return { text, known, unknownVariables: [...unknown] };
}

export function lookupVariable(name: string, scope: VariableScope, visiting?: Set<string>): Value | undefined {
  const request = scope.request;
  const numeric = /^(\d+)$/.exec(name);

  if (numeric) return literal(scope.captures[Number(numeric[1]) - 1] ?? "");
  if (name in scope.namedCaptures) return literal(scope.namedCaptures[name]);

  const assigned = scope.variables.get(name);
  if (assigned) return assigned;

  switch (name) {
    case "host":
      return literal(request.host || request.serverName);
    case "hostname":
      return undefined;
    case "https":
      return literal(request.scheme === "https" ? "on" : "");
    case "is_args":
      return literal(request.args ? "?" : "");
    case "args":
    case "query_string":
      return literal(request.args);
    case "request_uri":
      return literal(request.rawUri);
    case "uri":
    case "document_uri":
      return literal(request.uri);
    case "scheme":
      return literal(request.scheme);
    case "server_port":
      return literal(String(request.port));
    case "server_name":
      return literal(request.serverName);
    case "request_method":
      return literal(request.method);
    case "document_root":
    case "realpath_root":
      return scope.documentRoot === undefined ? undefined : literal(scope.documentRoot);
    case "request_filename":
    case "fastcgi_script_name":
      return scope.documentRoot === undefined ? undefined : literal(`${scope.documentRoot}${request.uri}`);
    default:
      break;
  }

  if (name.startsWith("http_")) {
    const headerKey = name.slice("http_".length);
    const header = request.headers[headerKey];
    if (header !== undefined) return literal(header);
    if (headerKey === "host" && request.host) {
      const defaultPort = request.scheme === "https" ? 443 : 80;
      return literal(request.port === defaultPort ? request.host : `${request.host}:${request.port}`);
    }
    return undefined;
  }

  if (name.startsWith("arg_")) {
    return literal(queryArgument(request.args, name.slice("arg_".length)));
  }

  const map = scope.maps.find((candidate) => candidate.target === `$${name}`);
  if (map) return evaluateMap(map, scope, visiting);

  return undefined;
}

function queryArgument(args: string, name: string) {
  for (const pair of args.split("&")) {
    const separator = pair.indexOf("=");
    const key = separator >= 0 ? pair.slice(0, separator) : pair;
    if (key === name) return separator >= 0 ? pair.slice(separator + 1) : "";
  }
  return "";
}

function evaluateMap(map: MapModel, scope: VariableScope, visiting = new Set<string>()): Value {
  if (visiting.has(map.id)) {
    return { text: "", known: false, unknownVariables: [map.target.replace(/^\$/, "")] };
  }
  const nextVisiting = new Set(visiting);
  nextVisiting.add(map.id);

  const source = evaluate(map.source, scope, nextVisiting);
  if (!source.known) return { text: "", known: false, unknownVariables: source.unknownVariables };

  const haystack = source.text.toLowerCase();
  let longestHead = -1;
  let headValue: string | undefined;
  let longestTail = -1;
  let tailValue: string | undefined;

  for (const entry of map.entries) {
    if (entry.regex) continue;
    if (entry.match.toLowerCase() === haystack) return evaluateMapValue(entry.value, scope, nextVisiting);

    if (!map.hostnames) continue;
    const lowered = entry.match.toLowerCase();
    const head = /^(\*?)\.(.+)$/.exec(lowered);
    const tail = /^(.+)\.\*$/.exec(lowered);
    // `*.example.com` matches subdomains only; `.example.com` also matches the bare domain.
    if (head) {
      const matched = head[1]
        ? haystack.endsWith(`.${head[2]}`)
        : haystack === head[2] || haystack.endsWith(`.${head[2]}`);
      const weight = head[2].length;
      if (matched && weight > longestHead) {
        longestHead = weight;
        headValue = entry.value;
      }
    } else if (tail) {
      const matched = haystack.startsWith(`${tail[1]}.`);
      const weight = tail[1].length;
      if (matched && weight > longestTail) {
        longestTail = weight;
        tailValue = entry.value;
      }
    }
  }

  // In nginx `map hostnames`, leading wildcards always outrank trailing wildcards.
  if (headValue !== undefined) return evaluateMapValue(headValue, scope, nextVisiting);
  if (tailValue !== undefined) return evaluateMapValue(tailValue, scope, nextVisiting);

  for (const entry of map.entries) {
    if (!entry.regex) continue;
    if (entry.regex.unsupported || !entry.regex.regex) {
      return { text: "", known: false, unknownVariables: [entry.match] };
    }
    const match = entry.regex.regex.exec(source.text);
    if (!match) continue;
    const previousCaptures = scope.captures;
    const previousNamed = scope.namedCaptures;
    scope.captures = match.slice(1);
    scope.namedCaptures = { ...(match.groups ?? {}) };
    const value = evaluateMapValue(entry.value, scope, nextVisiting);
    scope.captures = previousCaptures;
    scope.namedCaptures = previousNamed;
    return value;
  }

  return evaluateMapValue(map.defaultValue ?? "", scope, nextVisiting);
}

function evaluateMapValue(template: string, scope: VariableScope, visiting?: Set<string>) {
  return containsVariables(template) ? evaluate(template, scope, visiting) : literal(template);
}

/** Evaluates an `if` condition; `undefined` means runtime state decides. */
export function evaluateCondition(args: string[], scope: VariableScope): ConditionResult {
  if (args.length === 0) return { result: false };

  if (args.length === 1) {
    const operand = /^\$(?:\{(\w+)\}|(\w+))$/.exec(args[0]);
    if (operand) {
      const varName = operand[1] ?? operand[2];
      const value = lookupVariable(varName, scope);
      if (!value || !value.known) return { dependsOn: args[0] };
      return { result: value.text !== "" && value.text !== "0" };
    }
    return { result: args[0] !== "" && args[0] !== "0" };
  }

  if (args.length === 2 && FILE_OPERATORS.has(args[0])) {
    return { dependsOn: args[1] };
  }

  if (args.length === 3) {
    const [left, operator, right] = args;

    if (operator === "=" || operator === "!=") {
      const leftValue = evaluate(left, scope);
      const rightValue = evaluate(right, scope);
      if (!leftValue.known || !rightValue.known) {
        return {
          dependsOn:
            [...leftValue.unknownVariables, ...rightValue.unknownVariables].map((name) => `$${name}`).join(", ") || left
        };
      }
      return { result: operator === "=" ? leftValue.text === rightValue.text : leftValue.text !== rightValue.text };
    }

    const regexOperator = /^(!?)(~\*?)$/.exec(operator);
    if (regexOperator) {
      const subject = evaluate(left, scope);
      if (!subject.known) return { dependsOn: left };
      const compiled = compileRegex(right, regexOperator[2] === "~*");
      if (!compiled.regex) return { dependsOn: right };
      const match = compiled.regex.exec(subject.text);
      const matched = Boolean(match);
      const result = regexOperator[1] ? !matched : matched;
      return match
        ? { result, captures: match.slice(1), namedCaptures: { ...(match.groups ?? {}) } }
        : { result, captures: [], namedCaptures: {} };
    }
  }

  return { dependsOn: args.join(" ") };
}
