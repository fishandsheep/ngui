/**
 * Message descriptors are the single contract between the static-inference
 * engine and the interface. The engine never produces display language; it
 * returns `{ key, params }` and the locale layer renders it. `en` is the
 * source of truth for keys, so a missing translation is a type error.
 */

export type Language = "en" | "zh";

export interface MessageParams {
  [key: string]: string | number;
}

export type MessageTemplate = string | ((params: Record<string, string | number>) => string);

export interface Message {
  key: MessageKey;
  params?: MessageParams;
}

/** Populated by `src/i18n/en/index.ts`; declared here so the engine can stay type-only. */
export type MessageKey = import("./en/index").MessageKey;
