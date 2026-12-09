import { createContext, useContext } from "react";
import type { Language, Message, MessageKey, MessageParams } from "./types";

export interface I18n {
  language: Language;
  t: (key: MessageKey, params?: MessageParams) => string;
  message: (value: Message) => string;
}

export const I18nContext = createContext<I18n | null>(null);

export function useI18n(): I18n {
  const context = useContext(I18nContext);
  if (!context) throw new Error("useI18n must be used inside I18nProvider");
  return context;
}

export function useOptionalI18n(): I18n | null {
  return useContext(I18nContext);
}

export type { Language, Message, MessageKey, MessageParams } from "./types";
