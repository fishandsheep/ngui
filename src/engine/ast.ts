import type { MessageKey, MessageParams } from "../i18n/types";

/**
 * Tokenizer and parser for nginx configuration text, including the framing
 * that `nginx -T` adds around a dumped configuration.
 *
 * The parser is intentionally forgiving: malformed input still yields a
 * usable tree plus a list of parse errors, so the interface can show partial
 * topology and explain what is broken.
 */

export interface SourceLocation {
  /** 1-based line in the pasted text; this is what the editor jumps to. */
  line: number;
  /** 1-based column in the pasted text. */
  column: number;
  /** File the line belongs to, taken from a `# configuration file <path>:` marker. */
  file?: string;
  /** 1-based line inside `file`, as nginx itself reports it. */
  fileLine?: number;
}

export interface SourceFile {
  path: string;
  /** Line of the `# configuration file <path>:` marker in the pasted text. */
  markerLine: number;
  /** First line of the file's content in the pasted text. */
  startLine: number;
}

export type TokenType = "word" | "braceOpen" | "braceClose" | "semicolon";

export interface Token {
  type: TokenType;
  value: string;
  loc: SourceLocation;
  /** Offsets into the source text, used to recover exact directive text. */
  start: number;
  end: number;
}

export interface NginxDirective {
  /** Stable across edits elsewhere in the file (content addressed). */
  id: string;
  name: string;
  args: string[];
  loc: SourceLocation;
  /** Exact source text of the directive or block header. */
  raw: string;
  parent?: NginxBlock;
}

export interface NginxBlock extends NginxDirective {
  children: NginxNode[];
  /** Location of the closing brace when the block is closed. */
  close?: SourceLocation;
}

export type NginxNode = NginxDirective | NginxBlock;

export interface ParseError {
  code: MessageKey;
  params?: MessageParams;
  loc: SourceLocation;
}

export type NginxDiagnosticKind = "message" | "syntax-ok" | "test-passed" | "test-failed";

export interface NginxDiagnostic {
  kind: NginxDiagnosticKind;
  level?: "emerg" | "alert" | "crit" | "error" | "warn" | "notice" | "info";
  text: string;
  file?: string;
  fileLine?: number;
  /** Line of the diagnostic in the pasted text. */
  line: number;
}

export interface ParsedSource {
  source: string;
  root: NginxBlock;
  errors: ParseError[];
  /** `nginx: ...` status lines that were interleaved with the dump. */
  diagnostics: NginxDiagnostic[];
  files: SourceFile[];
  /** True when parsing stopped early, e.g. on pathological nesting. */
  truncated: boolean;
}

export const MAX_NESTING_DEPTH = 128;
export const MAX_SOURCE_LENGTH = 5_000_000;
export const MAX_TOKENS = 250_000;

const OPAQUE_LUA_BLOCK = /_by_lua_block$/;

const FILE_MARKER = /^#\s*configuration file\s+(.+?):\s*$/;
const NGINX_DIAGNOSTIC =
  /^nginx:[ \t]+(?:\[(?<level>[a-z]+)\][ \t]+)?(?<text>.*?)(?:[ \t]+in[ \t]+(?<file>\S+):(?<line>\d+))?[ \t]*$/;

export function isBlock(node: NginxNode): node is NginxBlock {
  return "children" in node;
}

export function parseNginxConfig(source: string): ParsedSource {
  const { tokens, errors, diagnostics, files, truncated: tokenTruncated } = tokenize(source);
  const root: NginxBlock = {
    id: "root",
    name: "root",
    args: [],
    children: [],
    loc: { line: 1, column: 1 },
    raw: "root"
  };
  const stack: NginxBlock[] = [root];
  let truncated = tokenTruncated;
  let index = 0;

  while (index < tokens.length && !truncated) {
    const token = tokens[index];

    if (token.type === "semicolon") {
      // An empty statement `;;` is legal in nginx; ignore it.
      index += 1;
      continue;
    }

    const statement = readStatement(tokens, index);
    const first = statement.words[0];
    const parent = stack[stack.length - 1];

    if (!first) {
      // Only a stray `}` can reach this point.
      if (statement.terminator?.type === "braceClose" && stack.length > 1) {
        const block = stack.pop();
        if (block) block.close = statement.terminator.loc;
      } else {
        errors.push({ code: "parse.unexpectedClosingBrace", loc: token.loc });
      }
      index = Math.max(statement.nextIndex, index + 1);
      continue;
    }

    if (statement.terminator?.type !== "braceOpen" && statement.terminator?.type !== "semicolon") {
      // Ran into `}` or end of input where `;` or `{` was required.
      errors.push({ code: "parse.missingTerminator", params: { directive: first.value }, loc: first.loc });
      if (!statement.terminator) break;
      // The `}` is left in place so the next iteration can still close its block.
      index = statement.nextIndex;
      continue;
    }

    const last = statement.words[statement.words.length - 1];
    const node: NginxNode = {
      id: "",
      name: first.value,
      args: statement.words.slice(1).map((word) => word.value),
      loc: first.loc,
      raw: source.slice(first.start, last.end),
      parent
    };

    if (statement.terminator.type === "braceOpen") {
      if (stack.length > MAX_NESTING_DEPTH) {
        errors.push({ code: "parse.nestingTooDeep", params: { limit: MAX_NESTING_DEPTH }, loc: first.loc });
        truncated = true;
        break;
      }
      const newBlock: NginxBlock = { ...node, children: [] };
      parent.children.push(newBlock);
      if (OPAQUE_LUA_BLOCK.test(first.value)) {
        // Inline OpenResty Lua blocks contain Lua syntax rather than `;`-terminated nginx directives.
        let depth = 1;
        let cursor = statement.nextIndex;
        while (cursor < tokens.length && depth > 0) {
          if (tokens[cursor].type === "braceOpen") depth += 1;
          else if (tokens[cursor].type === "braceClose") {
            depth -= 1;
            if (depth === 0) newBlock.close = tokens[cursor].loc;
          }
          cursor += 1;
        }
        if (depth > 0) {
          errors.push({ code: "parse.unclosedBlock", params: { directive: newBlock.name }, loc: newBlock.loc });
        }
        index = cursor;
        continue;
      }
      stack.push(newBlock);
    } else {
      parent.children.push(node);
    }

    index = statement.nextIndex;
  }

  while (stack.length > 1) {
    const open = stack.pop();
    if (open) errors.push({ code: "parse.unclosedBlock", params: { directive: open.name }, loc: open.loc });
  }

  assignStableIds(root);

  return { source, root, errors: sortErrors(errors), diagnostics, files, truncated };
}

function sortErrors(errors: ParseError[]) {
  return [...errors].sort((left, right) => left.loc.line - right.loc.line || left.loc.column - right.loc.column);
}

interface Statement {
  words: Token[];
  terminator?: Token;
  nextIndex: number;
}

function readStatement(tokens: Token[], start: number): Statement {
  const words: Token[] = [];
  let index = start;

  while (index < tokens.length) {
    const token = tokens[index];
    if (token.type === "word") {
      words.push(token);
      index += 1;
      continue;
    }
    if (token.type === "braceOpen" || token.type === "semicolon") {
      return { words, terminator: token, nextIndex: index + 1 };
    }
    // A closing brace ends the statement but is not consumed: it still closes its own block.
    return { words, terminator: token, nextIndex: index };
  }

  return { words, nextIndex: index };
}

/**
 * Directives are identified by what they are and where it lives, not by a
 * running counter, so unrelated edits keep node identity (and the user's
 * arrangement of the canvas) stable.
 */
function assignStableIds(root: NginxBlock) {
  const seen = new Map<string, number>();

  for (const node of walkNodes(root)) {
    const signature = hash(`${node.loc.file ?? ""}\u0000${node.name}\u0000${node.args.join("\u0000")}`);
    const ordinal = seen.get(signature) ?? 0;
    seen.set(signature, ordinal + 1);
    node.id = ordinal === 0 ? signature : `${signature}-${ordinal}`;
  }
}

/** Iterative depth-first traversal in document order; safe for deep trees. */
export function* walkNodes(root: NginxBlock): Generator<NginxNode, void, void> {
  const stack: NginxNode[] = [];
  for (let index = root.children.length - 1; index >= 0; index -= 1) stack.push(root.children[index]);

  while (stack.length > 0) {
    const node = stack.pop() as NginxNode;
    yield node;
    if (isBlock(node)) {
      for (let index = node.children.length - 1; index >= 0; index -= 1) stack.push(node.children[index]);
    }
  }
}

/** Nearest enclosing block with one of the given names. */
export function nearestBlock(node: NginxNode, names: readonly string[]): NginxBlock | undefined {
  let current = node.parent;
  while (current) {
    if (names.includes(current.name)) return current;
    current = current.parent;
  }
  return undefined;
}

export type ServerContext = "http" | "stream";

export function contextOf(block: NginxBlock): ServerContext | "mail" | "other" {
  const context = nearestBlock(block, ["http", "stream", "mail"]);
  return context ? (context.name as ServerContext | "mail") : "other";
}

export function childDirectives(block: NginxBlock, name: string): NginxDirective[] {
  return block.children.filter((child): child is NginxDirective => !isBlock(child) && child.name === name);
}

export function childBlocks(block: NginxBlock, name: string): NginxBlock[] {
  return block.children.filter((child): child is NginxBlock => isBlock(child) && child.name === name);
}

export function firstDirective(block: NginxBlock, name: string): NginxDirective | undefined {
  return block.children.find((child): child is NginxDirective => !isBlock(child) && child.name === name);
}

/** FNV-1a, 32-bit, base36: short and collision-resistant enough for node identity. */
export function hash(value: string): string {
  let result = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    result ^= value.charCodeAt(index);
    result = Math.imul(result, 0x01000193);
  }
  return (result >>> 0).toString(36);
}

function tokenize(source: string) {
  const tokens: Token[] = [];
  const errors: ParseError[] = [];
  const diagnostics: NginxDiagnostic[] = [];
  const files: SourceFile[] = [];
  const limit = Math.min(source.length, MAX_SOURCE_LENGTH);
  let truncated = source.length > MAX_SOURCE_LENGTH;
  let index = 0;
  let line = 1;
  let column = 1;
  let file: string | undefined;
  let fileStartLine = 0;
  let atLineStart = true;
  const lastSingleQuote = source.lastIndexOf("'", limit - 1);
  const lastDoubleQuote = source.lastIndexOf('"', limit - 1);

  const loc = (startLine = line, startColumn = column): SourceLocation => ({
    line: startLine,
    column: startColumn,
    ...(file ? { file, fileLine: startLine - fileStartLine } : {})
  });

  const advance = (char: string) => {
    index += 1;
    if (char === "\n") {
      line += 1;
      column = 1;
    } else {
      column += 1;
    }
  };

  const hasClosingQuote = (from: number, quoteChar: string): boolean => {
    const lastPos = quoteChar === "'" ? lastSingleQuote : lastDoubleQuote;
    if (from > lastPos) return false;
    let cursor = from;
    while (cursor <= lastPos) {
      const ch = source[cursor];
      if (ch === "\\" && cursor + 1 < limit) {
        cursor += 2;
        continue;
      }
      if (ch === quoteChar) return true;
      cursor += 1;
    }
    return false;
  };

  const skipLuaBlockBody = () => {
    // Advance past Lua code until matching `}`, ignoring Lua `--` comments and string literals
    // so Lua `#table` length operators are never treated as nginx `#` comments.
    let depth = 1;
    while (index < limit && depth > 0) {
      const ch = source[index];
      if (ch === "-" && source[index + 1] === "-") {
        while (index < limit && source[index] !== "\n") advance(source[index]);
        continue;
      }
      if (ch === '"' || ch === "'") {
        const q = ch;
        advance(ch);
        while (index < limit) {
          const cur = source[index];
          if (cur === "\\" && index + 1 < limit) {
            advance(cur);
            advance(source[index]);
            continue;
          }
          advance(cur);
          if (cur === q || cur === "\n") break;
        }
        continue;
      }
      if (ch === "{") {
        depth += 1;
        advance(ch);
        continue;
      }
      if (ch === "}") {
        depth -= 1;
        if (depth === 0) {
          tokens.push({ type: "braceClose", value: "}", loc: loc(), start: index, end: index + 1 });
          advance(ch);
          return;
        }
        advance(ch);
        continue;
      }
      advance(ch);
    }
  };

  while (index < limit) {
    if (tokens.length >= MAX_TOKENS) {
      truncated = true;
      errors.push({ code: "parse.sourceTruncated", loc: loc() });
      break;
    }
    const char = source[index];

    if (atLineStart && source.startsWith("nginx:", index)) {
      // Status lines such as `nginx: [emerg] ...` that terminals interleave with the dump.
      const start = index;
      const startLine = line;
      while (index < limit && source[index] !== "\n") advance(source[index]);
      const match = source.slice(start, index).trim().match(NGINX_DIAGNOSTIC);
      if (match?.groups) {
        const body = match.groups.text;
        const kind: NginxDiagnosticKind = /^the configuration file \S+ syntax is ok$/.test(body)
          ? "syntax-ok"
          : /^configuration file \S+ test (?:is )?successful$/.test(body)
            ? "test-passed"
            : /^configuration file \S+ test failed$/.test(body)
              ? "test-failed"
              : "message";
        diagnostics.push({
          kind,
          level: match.groups.level as NginxDiagnostic["level"],
          text: body,
          file: match.groups.file,
          fileLine: match.groups.line ? Number(match.groups.line) : undefined,
          line: startLine
        });
      }
      continue;
    }

    if (char === "#") {
      const start = index;
      const markerLine = line;
      while (index < limit && source[index] !== "\n") advance(source[index]);
      const marker = source.slice(start, index).match(FILE_MARKER);
      if (marker) {
        file = marker[1];
        fileStartLine = markerLine;
        files.push({ path: file, markerLine, startLine: markerLine + 1 });
      }
      continue;
    }

    if (/\s/.test(char)) {
      atLineStart = atLineStart || char === "\n";
      advance(char);
      continue;
    }

    atLineStart = false;

    if (char === "{" || char === "}" || char === ";") {
      const prev = tokens[tokens.length - 1];
      tokens.push({
        type: char === "{" ? "braceOpen" : char === "}" ? "braceClose" : "semicolon",
        value: char,
        loc: loc(),
        start: index,
        end: index + 1
      });
      advance(char);
      if (char === "{" && prev?.type === "word" && OPAQUE_LUA_BLOCK.test(prev.value)) {
        skipLuaBlockBody();
      }
      continue;
    }

    const startLine = line;
    const startColumn = column;
    const startIndex = index;
    let value = "";
    let quote: string | null = null;
    let quoteCanSpanLines = false;
    let quoted = false;
    let unclosed = false;

    while (index < limit) {
      const current = source[index];
      if (quote) {
        if (current === "\\" && index + 1 < limit) {
          const next = source[index + 1];
          advance(current);
          advance(next);
          // nginx unescapes `\"`, `\'`, `\\` inside quoted strings while preserving regex escapes like `\.` and `\d`.
          if (next === quote || next === "\\") value += next;
          else value += `\\${next}`;
          continue;
        }
        if (current === quote) {
          advance(current);
          quote = null;
          quoteCanSpanLines = false;
          continue;
        }
        if (current === "\n" && !quoteCanSpanLines) {
          // Report an unclosed quote locally instead of swallowing the rest of the file into one token.
          unclosed = true;
          break;
        }
        value += current;
        advance(current);
        continue;
      }

      if ((current === "'" || current === '"') && value === "" && !quoted) {
        // nginx only enters quote mode at the start of a token; empty quoted strings like `''` are valid.
        quoted = true;
        quote = current;
        advance(current);
        quoteCanSpanLines = hasClosingQuote(index, quote);
        continue;
      }

      if (current === "\\" && index + 1 < limit) {
        const next = source[index + 1];
        if (next === ";" || next === "{" || next === "}" || next === " " || next === "\t") {
          value += next;
          advance(current);
          advance(next);
          continue;
        }
      }

      // Keep unquoted `${var}` braced variables inside the current word rather than splitting on `{`/`}`.
      if (current === "{" && value.endsWith("$")) {
        value += current;
        advance(current);
        while (index < limit) {
          const inner = source[index];
          value += inner;
          advance(inner);
          if (inner === "}") break;
        }
        continue;
      }

      // In nginx, `#` only starts a comment at token start, never mid-word (e.g. URLs with `#fragment`).
      if (/\s/.test(current) || current === "{" || current === "}" || current === ";") break;

      value += current;
      advance(current);
    }

    if (quote) unclosed = true;
    if (unclosed)
      errors.push({ code: "parse.unclosedQuote", params: { quote: quote ?? "" }, loc: loc(startLine, startColumn) });

    if (value || quoted)
      tokens.push({ type: "word", value, loc: loc(startLine, startColumn), start: startIndex, end: index });
  }

  if (source.length > MAX_SOURCE_LENGTH && !errors.some((error) => error.code === "parse.sourceTruncated")) {
    errors.push({ code: "parse.sourceTruncated", loc: loc() });
  }

  return { tokens, errors, diagnostics, files, truncated };
}
