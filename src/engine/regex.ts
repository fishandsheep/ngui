/**
 * nginx matches with PCRE; the browser only has JavaScript regular
 * expressions. The two agree on the patterns most configurations use and
 * diverge on POSIX classes, possessive quantifiers and a few escapes.
 *
 * This module translates the divergences that can be mapped without changing
 * what a pattern means, and reports everything else as *not evaluable* so the
 * engine can say "unknown" instead of silently answering "no match".
 */

export interface CompiledRegex {
  /** Pattern exactly as written in the configuration. */
  pattern: string;
  /** JavaScript source after translation. */
  source: string;
  flags: string;
  /** `null` when the pattern cannot be evaluated faithfully in the browser. */
  regex: RegExp | null;
  /** True when the JavaScript source differs from the original pattern. */
  translated: boolean;
  /** The pattern uses semantics the browser cannot reproduce. */
  unsupported: boolean;
  /** Nested unbounded quantifiers that may cause catastrophic backtracking. */
  risky: boolean;
}

const POSIX_CLASSES: Record<string, string> = {
  alpha: "A-Za-z",
  digit: "0-9",
  alnum: "0-9A-Za-z",
  upper: "A-Z",
  lower: "a-z",
  space: " \\t\\n\\r\\f\\x0B",
  punct: "!\"#$%&'()*+,\\-./:;<=>?@[\\]^_`{|}~",
  xdigit: "0-9A-Fa-f",
  word: "0-9A-Za-z_",
  blank: " \\t",
  cntrl: "\\x00-\\x1F\\x7F",
  print: "\\x20-\\x7E",
  graph: "\\x21-\\x7E",
  ascii: "\\x00-\\x7F"
};

/** Escapes with the same meaning in PCRE and JavaScript. */
const SHARED_LETTER_ESCAPES = new Set(["d", "D", "s", "S", "w", "W", "b", "B", "n", "r", "t", "f", "c"]);

interface Translation {
  source: string;
  flags: string;
  translated: boolean;
  unsupported: boolean;
}

type EscapeResult = { kind: "text"; text: string } | { kind: "keep" } | { kind: "unsupported" };

const KEEP: EscapeResult = { kind: "keep" };
const UNSUPPORTED: EscapeResult = { kind: "unsupported" };

export function compileRegex(pattern: string, ignoreCase = false): CompiledRegex {
  const translation = translatePcre(pattern);
  const source = translation.unsupported ? pattern : translation.source;
  const flags = `${translation.flags}${ignoreCase ? "i" : ""}`;
  let regex: RegExp | null = null;

  if (!translation.unsupported) {
    try {
      regex = new RegExp(source, flags);
    } catch {
      regex = null;
    }
  }

  return {
    pattern,
    source,
    flags: regex ? regex.flags : flags,
    regex,
    translated: translation.translated,
    unsupported: translation.unsupported || !regex,
    risky: regex ? detectRiskyRegex(source) : false
  };
}

/** `undefined` when the pattern is not evaluable; never pretend a pattern failed to match. */
export function matchesRegex(compiled: CompiledRegex, input: string): boolean | undefined {
  if (!compiled.regex) return undefined;
  return compiled.regex.test(input);
}

/** `undefined` when not evaluable, `null` on no match, or the `RegExpExecArray` with captures. */
export function execRegex(compiled: CompiledRegex, input: string): RegExpExecArray | null | undefined {
  if (!compiled.regex) return undefined;
  return compiled.regex.exec(input);
}

export function translatePcre(pattern: string): Translation {
  let out = "";
  let flags = "";
  let translated = false;
  let afterQuantifier = false;
  let braceStart = -1;
  let index = 0;

  const fail = (): Translation => ({ source: pattern, flags: "", translated, unsupported: true });

  while (index < pattern.length) {
    const char = pattern[index];

    if (char === "\\") {
      const next = pattern[index + 1] ?? "";

      if (next === "Q") {
        // \Q ... \E quotes every character in between.
        translated = true;
        index += 2;
        while (index < pattern.length) {
          if (pattern[index] === "\\" && pattern[index + 1] === "E") {
            index += 2;
            break;
          }
          out += /[\\^$.*+?()[\]{}|]/.test(pattern[index]) ? `\\${pattern[index]}` : pattern[index];
          index += 1;
        }
        afterQuantifier = false;
        continue;
      }

      const backreference = next === "g" || next === "k" ? translateBackreference(pattern, index) : null;
      if (backreference === "unsupported") return fail();
      if (backreference) {
        out += backreference.text;
        index += backreference.length;
        translated = true;
        afterQuantifier = false;
        continue;
      }

      const escape = translateEscape(next, false);
      if (escape.kind === "unsupported") return fail();
      if (escape.kind === "keep") {
        out += `\\${next}`;
      } else {
        out += escape.text;
        translated = true;
      }
      if (next === "p" || next === "P") flags = flags.includes("u") ? flags : `${flags}u`;
      index += next ? 2 : 1;
      afterQuantifier = false;
      continue;
    }

    if (char === "[") {
      const bracket = translateClass(pattern, index);
      if (bracket.unsupported) return fail();
      if (bracket.translated) translated = true;
      if (bracket.unicode && !flags.includes("u")) flags = `${flags}u`;
      out += bracket.source;
      index = bracket.next;
      afterQuantifier = false;
      continue;
    }

    if (char === "(") {
      const rest = pattern.slice(index);
      const comment = rest.match(/^\(\?#[^)]*\)/);
      if (comment) {
        translated = true;
        index += comment[0].length;
        afterQuantifier = false;
        continue;
      }
      if (rest.startsWith("(?>")) {
        // Atomic groups cannot be faithfully reproduced in JS and stripping them can both alter matches and create ReDoS.
        return fail();
      }
      const pythonNamed = rest.match(/^\(\?P<([^>]+)>/);
      if (pythonNamed) {
        out += `(?<${pythonNamed[1]}>`;
        translated = true;
        index += pythonNamed[0].length;
        afterQuantifier = false;
        continue;
      }
      const inlineFlags = index === 0 ? rest.match(/^\(\?([ims]+)\)/) : null;
      if (inlineFlags) {
        flags = inlineFlags[1];
        translated = true;
        index += inlineFlags[0].length;
        continue;
      }
      const inlineGroup = index === 0 ? rest.match(/^\(\?([ims]+):/) : null;
      if (inlineGroup) {
        // Only safe as global flags when the inline group spans the entire pattern.
        if (findMatchingParen(pattern, index) !== pattern.length - 1) return fail();
        flags = inlineGroup[1];
        out += "(?:";
        translated = true;
        index += inlineGroup[0].length;
        afterQuantifier = false;
        continue;
      }
      if (/^\(\?[\d(&+\-|CJnUx]/.test(rest) || /^\(\?[ims]+[:)]/.test(rest)) return fail();
      out += char;
      index += 1;
      afterQuantifier = false;
      continue;
    }

    if (char === "+" && afterQuantifier) {
      // Possessive quantifiers (`++`, `*+`, `?+`, `{m,n}+`) prevent backtracking; dropping them is unsound and risks ReDoS.
      return fail();
    }

    if (char === "*" || char === "+" || char === "?") {
      // Quantifiers stay quantifiers when made lazy (`+?`), so a following `+` is possessive.
      afterQuantifier = true;
    } else if (char === "{") {
      braceStart = index;
      afterQuantifier = false;
    } else if (char === "}" && braceStart >= 0) {
      afterQuantifier = /^\{\d+(,\d*)?\}$/.test(pattern.slice(braceStart, index + 1));
      braceStart = -1;
    } else {
      afterQuantifier = false;
    }

    out += char;
    index += 1;
  }

  return { source: out, flags, translated, unsupported: false };
}

function translateBackreference(
  pattern: string,
  index: number
): { text: string; length: number } | "unsupported" | null {
  const rest = pattern.slice(index);
  const braced = rest.match(/^\\[gk]\{([^}]+)\}/);
  if (braced) {
    const name = braced[1];
    if (name.startsWith("-")) return "unsupported";
    return { text: /^\d+$/.test(name) ? `\\${name}` : `\\k<${name}>`, length: braced[0].length };
  }
  const named = rest.match(/^\\k<([^>]+)>/);
  if (named) return { text: `\\k<${named[1]}>`, length: named[0].length };
  const quoted = rest.match(/^\\k'([^']+)'/);
  if (quoted) return { text: `\\k<${quoted[1]}>`, length: quoted[0].length };
  const numbered = rest.match(/^\\g(\d)/);
  if (numbered) return { text: `\\${numbered[1]}`, length: numbered[0].length };
  return null;
}

function translateEscape(letter: string, inClass: boolean): EscapeResult {
  const text = (value: string): EscapeResult => ({ kind: "text", text: value });

  switch (letter) {
    case "":
      return text("\\\\");
    case "A":
      return inClass ? UNSUPPORTED : text("^");
    case "z":
      return inClass ? UNSUPPORTED : text("$");
    case "Z":
      return inClass ? UNSUPPORTED : text("(?=\\n?$)");
    case "h":
      return text(inClass ? " \\t" : "[ \\t]");
    case "H":
      return inClass ? UNSUPPORTED : text("[^ \\t]");
    case "v":
      return text(inClass ? "\\n\\x0B\\x0C\\r\\x85" : "[\\n\\x0B\\x0C\\r\\x85]");
    case "V":
      return inClass ? UNSUPPORTED : text("[^\\n\\x0B\\x0C\\r\\x85]");
    case "R":
      return inClass ? UNSUPPORTED : text("(?:\\r\\n|[\\n\\x0B\\x0C\\r\\x85])");
    case "e":
      return text("\\x1B");
    case "a":
      return text("\\x07");
    case "u":
    case "U":
    case "l":
    case "L":
      // Literal letters in PCRE patterns; reserved escapes in JavaScript.
      return text(letter);
    default:
      // Escaped punctuation (`\.`, `\/`, `\-`) and backreferences (`\1`) mean the same in both engines.
      if (!/[a-zA-Z]/.test(letter)) return KEEP;
      return SHARED_LETTER_ESCAPES.has(letter) || "0xkpP".includes(letter) ? KEEP : UNSUPPORTED;
  }
}

function findMatchingParen(pattern: string, openIndex: number): number {
  let depth = 0;
  for (let index = openIndex; index < pattern.length; index += 1) {
    const char = pattern[index];
    if (char === "\\") {
      index += 1;
      continue;
    }
    if (char === "[") {
      index = skipClass(pattern, index);
      continue;
    }
    if (char === "(") depth += 1;
    else if (char === ")") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function translateClass(
  pattern: string,
  start: number
): { source: string; next: number; translated: boolean; unsupported: boolean; unicode: boolean } {
  let index = start + 1;
  let negated = false;
  let content = "";
  let translated = false;
  let unicode = false;

  if (pattern[index] === "^") {
    negated = true;
    index += 1;
  }
  // A `]` in first position is literal.
  if (pattern[index] === "]") {
    content += "\\]";
    translated = true;
    index += 1;
  }

  while (index < pattern.length) {
    const char = pattern[index];
    if (char === "]")
      return { source: `[${negated ? "^" : ""}${content}]`, next: index + 1, translated, unsupported: false, unicode };

    const posix = pattern.slice(index).match(/^\[:(\^?)([a-z]+):\]/);
    if (posix) {
      const body = POSIX_CLASSES[posix[2]];
      if (!body || (posix[1] && (negated || content)))
        return { source: "", next: index, translated, unsupported: true, unicode };
      if (posix[1]) negated = true;
      content += body;
      translated = true;
      index += posix[0].length;
      continue;
    }

    if (char === "\\") {
      const next = pattern[index + 1] ?? "";
      if (next === "p" || next === "P") unicode = true;
      const escape = translateEscape(next, true);
      if (escape.kind === "unsupported") return { source: "", next: index, translated, unsupported: true, unicode };
      if (escape.kind === "keep") {
        content += `\\${next}`;
      } else {
        content += escape.text;
        translated = true;
      }
      index += next ? 2 : 1;
      continue;
    }

    content += char;
    index += 1;
  }

  return { source: "", next: index, translated, unsupported: true, unicode };
}

/**
 * Heuristic for nested unbounded quantifiers such as `(.+)+`, the shape
 * behind most catastrophic backtracking incidents. Deliberately narrow so
 * that bounded repetitions like `(\d{1,3}\.){3}` are not flagged.
 */
export function detectRiskyRegex(source: string): boolean {
  const open: number[] = [];

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (char === "\\") {
      index += 1;
      continue;
    }
    if (char === "[") {
      index = skipClass(source, index);
      continue;
    }
    if (char === "(") {
      open.push(index);
      continue;
    }
    if (char !== ")" || open.length === 0) continue;

    const start = open.pop() as number;
    const body = source.slice(start + 1, index);
    if (isUnboundedQuantifier(source, index + 1)) {
      if (hasUnboundedQuantifier(body) || hasOverlappingAlternation(body)) return true;
    }
  }

  // Multiple adjacent unbounded wildcards (e.g. `.*.*=`, `.+.+`) can backtrack quadratically.
  if (hasAdjacentWildcards(source)) return true;

  return false;
}

function skipClass(source: string, start: number) {
  let index = start + 1;
  if (source[index] === "^") index += 1;
  if (source[index] === "]") index += 1;
  while (index < source.length && source[index] !== "]") {
    index += source[index] === "\\" ? 2 : 1;
  }
  return index;
}

function isUnboundedQuantifier(source: string, index: number) {
  if (source[index] === "*" || source[index] === "+") return true;
  const bounded = source.slice(index).match(/^\{(\d+)(,(\d*))?\}/);
  // `{m,}` has an open upper bound; `{m}` and `{m,n}` are bounded.
  return Boolean(bounded && bounded[2] !== undefined && !bounded[3]);
}

function hasOverlappingAlternation(body: string): boolean {
  const cleaned = body.replace(/^\?(?::|<[^>]+>|P<[^>]+>)/, "");
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (let index = 0; index < cleaned.length; index += 1) {
    const char = cleaned[index];
    if (char === "\\") {
      current += char + (cleaned[index + 1] ?? "");
      index += 1;
      continue;
    }
    if (char === "[") {
      const end = skipClass(cleaned, index);
      current += cleaned.slice(index, end + 1);
      index = end;
      continue;
    }
    if (char === "(") depth += 1;
    else if (char === ")") depth = Math.max(0, depth - 1);
    else if (char === "|" && depth === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  parts.push(current);
  if (parts.length < 2) return false;
  for (let i = 0; i < parts.length; i += 1) {
    const a = parts[i].replace(/\?$/, "");
    if (!a) return true;
    for (let j = i + 1; j < parts.length; j += 1) {
      const b = parts[j].replace(/\?$/, "");
      if (!b) return true;
      if (
        a === b ||
        a.startsWith(b) ||
        b.startsWith(a) ||
        (a === "\\w" && b === "\\d") ||
        (a === "\\d" && b === "\\w") ||
        a === "." ||
        b === "."
      )
        return true;
    }
  }
  return false;
}

function hasAdjacentWildcards(source: string): boolean {
  let sawWildcard = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (char === "\\") {
      sawWildcard = false;
      index += 1;
      continue;
    }
    if (char === "[") {
      sawWildcard = false;
      index = skipClass(source, index);
      continue;
    }
    if (char === "." && (source[index + 1] === "*" || source[index + 1] === "+")) {
      if (sawWildcard) return true;
      sawWildcard = true;
      index += 1;
      if (source[index + 1] === "?") index += 1;
      continue;
    }
    sawWildcard = false;
  }
  return false;
}

function hasUnboundedQuantifier(body: string) {
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index];
    if (char === "\\") {
      index += 1;
      continue;
    }
    if (char === "[") {
      index = skipClass(body, index);
      continue;
    }
    if (char === "*" || char === "+" || (char === "{" && isUnboundedQuantifier(body, index))) return true;
  }
  return false;
}
