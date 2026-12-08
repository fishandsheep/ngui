import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";
import { en, zh } from "./locale";
import { translate } from "./translate";
import type { Language, Message, MessageKey, MessageParams } from "./types";

/**
 * Locale context. Components render `MessageText` for engine messages and
 * `t("key")` for interface strings; nothing else in the app hardcodes
 * language.
 */

interface I18n {
  language: Language;
  t: (key: MessageKey, params?: MessageParams) => string;
  message: (value: Message) => string;
}

const I18nContext = createContext<I18n | null>(null);

const catalogs = { en, zh } as Record<string, unknown>;

export function I18nProvider({ language, children }: { language: Language; children: ReactNode }) {
  const t = useCallback(
    (key: MessageKey, params?: MessageParams) => {
      const catalog = catalogs[language] as Record<string, string | undefined>;
      const text = catalog[key] ?? (en as unknown as Record<string, string>)[key] ?? key;
      return params ? text.replace(/\{(\w+)\}/g, (_, name: string) => String(params[name] ?? "")) : text;
    },
    [language]
  );

  const message = useCallback((value: Message) => translate(language, value), [language]);
  const value = useMemo(() => ({ language, t, message }), [language, t, message]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18n {
  const context = useContext(I18nContext);
  if (!context) throw new Error("useI18n must be used inside I18nProvider");
  return context;
}

export type { Language, Message, MessageKey, MessageParams } from "./types";
