import { useCallback, useEffect, useState } from "react";
import { isLanguage, type Language } from "../i18n";

/**
 * Non-sensitive interface preferences only. Configuration text never touches
 * storage; that promise is what makes the tool safe to point at production
 * dumps, and it is why this module stays tiny and auditable.
 */

const THEME_KEY = "ngui-theme";
const LANGUAGE_KEY = "ngui-language";
const TOUR_KEY = "ngui-tour-done";

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Private browsing must not break the workspace.
  }
}

export type Theme = "dark" | "light";

export function usePreferences() {
  const [theme, setTheme] = useState<Theme>(readTheme);
  const [language, setLanguage] = useState<Language>(readLanguage);
  const [tourDone, setTourDone] = useState(() => read(TOUR_KEY) === "1");

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    write(THEME_KEY, theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = language === "zh" ? "zh-CN" : "en";
    write(LANGUAGE_KEY, language);
  }, [language]);

  const markTourDone = useCallback(() => {
    write(TOUR_KEY, "1");
    setTourDone(true);
  }, []);

  return { theme, setTheme, language, setLanguage, tourDone, markTourDone };
}

function readTheme(): Theme {
  const stored = read(THEME_KEY);
  if (stored === "light" || stored === "dark") return stored;
  return window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

function readLanguage(): Language {
  const stored = read(LANGUAGE_KEY);
  if (isLanguage(stored)) return stored;
  return navigator.language.toLowerCase().startsWith("zh") ? "zh" : "en";
}
