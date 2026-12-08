import type { MessageTemplate } from "../types";

/**
 * Interface strings. Keys mirror the engine catalog's shape so that the
 * whole application is covered by the same completeness check.
 */
export const uiEn = {} satisfies Record<string, MessageTemplate>;

export type UiMessageKey = keyof typeof uiEn;
