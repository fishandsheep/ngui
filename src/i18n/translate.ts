import { en, zh } from "./locale";
import type { Language, Message, MessageTemplate } from "./types";

const catalogs = { en, zh } as unknown as Record<string, Record<string, MessageTemplate>>;

/** Renders a message descriptor in a locale, falling back to English. */
export function translate(language: Language, message: Message): string {
  const template = catalogs[language]?.[message.key] ?? (en as Record<string, MessageTemplate>)[message.key];
  if (template === undefined) return message.key;
  const text = typeof template === "function" ? template(message.params ?? {}) : template;
  return message.params ? text.replace(/\{(\w+)\}/g, (_, name: string) => String(message.params?.[name] ?? "")) : text;
}

/** Splits a translated message into text and `code` spans written between backticks. */
export function splitCodeSpans(text: string): Array<{ code: boolean; text: string }> {
  const parts: Array<{ code: boolean; text: string }> = [];
  let rest = text;
  while (rest.length > 0) {
    const start = rest.indexOf("`");
    if (start < 0) {
      parts.push({ code: false, text: rest });
      break;
    }
    const end = rest.indexOf("`", start + 1);
    if (end < 0) {
      parts.push({ code: false, text: rest });
      break;
    }
    if (start > 0) parts.push({ code: false, text: rest.slice(0, start) });
    parts.push({ code: true, text: rest.slice(start + 1, end) });
    rest = rest.slice(end + 1);
  }
  return parts;
}

export function isLanguage(value: unknown): value is Language {
  return value === "en" || value === "zh";
}
