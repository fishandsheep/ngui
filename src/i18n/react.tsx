import { useCallback, useMemo, type ReactNode } from "react";
import { en, zh } from "./locale";
import { translate } from "./translate";
import { I18nContext } from "./useI18n";
import type { Language, Message, MessageKey, MessageParams, MessageTemplate } from "./types";

/**
 * Locale provider. Components render `MessageText` for engine messages and
 * `t("key")` for interface strings; nothing else in the app hardcodes language.
 */
const catalogs: Record<Language, Partial<Record<MessageKey, MessageTemplate>>> = { en, zh };

export function I18nProvider({ language, children }: { language: Language; children: ReactNode }) {
  const t = useCallback(
    (key: MessageKey, params?: MessageParams) => {
      const template = catalogs[language][key] ?? en[key];
      if (!template) return key;
      if (typeof template === "function") return template(params ?? {});
      return params ? template.replace(/\{(\w+)\}/g, (_, name: string) => String(params[name] ?? "")) : template;
    },
    [language]
  );

  const message = useCallback((value: Message) => translate(language, value), [language]);
  const value = useMemo(() => ({ language, t, message }), [language, t, message]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}
