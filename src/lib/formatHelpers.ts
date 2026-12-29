import type { ResponseHeaderEntry } from "../engine/types";
import type { Message } from "../i18n/types";
import type { Confidence, SourceLocation } from "../engine";
import type { MessageKey, MessageParams } from "../i18n/types";

export type TranslateFn = (key: MessageKey, params?: MessageParams) => string;

export function locationText(location: SourceLocation, t?: TranslateFn): string {
  if (location.file) return `${location.file}:${location.fileLine ?? location.line}`;
  return t ? t("common.line", { line: location.line }) : `line ${location.line}`;
}

export const CONFIDENCE_KEYS: Record<Confidence, MessageKey> = {
  high: "route.confidence.high",
  medium: "route.confidence.medium",
  low: "route.confidence.low"
};

export const CONFIDENCE_HELP_KEYS: Record<Confidence, MessageKey> = {
  high: "route.confidenceHelp.high",
  medium: "route.confidenceHelp.medium",
  low: "route.confidenceHelp.low"
};

export function responseHeaderFlag(entry: ResponseHeaderEntry, status?: number): Message | undefined {
  if (entry.always) return { key: "route.responseHeaderAlways" };
  if (status === undefined) return { key: "route.responseHeader2xx3xx" };
  if (entry.omittedForStatus) return { key: "route.responseHeaderOmitted", params: { status } };
}
