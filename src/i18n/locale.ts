import { engineEn } from "./en/engine";
import { uiEn } from "./en/ui";
import { engineZh } from "./zh/engine";
import { uiZh } from "./zh/ui";

export const en = { ...uiEn, ...engineEn };

/** Falls back to English wherever a locale has not caught up yet. */
export const zh = { ...uiEn, ...engineEn, ...uiZh, ...engineZh };
