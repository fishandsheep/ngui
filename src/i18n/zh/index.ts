import { engineEn } from "../en/engine";
import { uiEn } from "../en/ui";
import { engineZh } from "./engine";
import { uiZh } from "./ui";

/** Falls back to English for any message a locale has not translated yet. */
export const zh = { ...uiEn, ...engineEn, ...uiZh, ...engineZh };
