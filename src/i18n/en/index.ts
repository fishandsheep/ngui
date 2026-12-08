import { engineEn } from "./engine";
import { uiEn } from "./ui";

/** The source of truth for message keys: every other locale must cover it completely. */
export const en = { ...uiEn, ...engineEn };

export type MessageKey = keyof typeof en;
