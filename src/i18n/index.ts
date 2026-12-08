import { en } from "./en";
import { zh } from "./zh";
import type { Message, MessageParams } from "./types";

export type { Message, MessageKey, MessageParams, MessageTemplate } from "./types";

export type Language = "en" | "zh";

export const languages: readonly Language[] = ["en", "zh"];

const catalogs: Record<Language, Record<string, string | ((params: MessageParams) => string)>> = { en, zh };

export function translate(language: Language, message: Message): string {
  const template = catalogs[language][message.key] ?? en[message.key];
  if (template === undefined) return message.key;
  const text = typeof template === "function" ? template(message.params ?? {}) : template;
  return text.replace(/\{(\w+)\}/g, (_, name: string) => String(message.params?.[name] ?? ""));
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
