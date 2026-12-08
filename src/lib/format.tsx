import type { ReactNode } from "react";
import { splitCodeSpans } from "../i18n";
import type { Confidence, SourceLocation } from "../engine";
import type { MessageKey } from "../i18n/types";

/**
 * Small formatting helpers shared by every panel. Messages render `code`
 * spans between backticks; source locations render the way nginx reports
 * them (file:line) plus the line in the pasted text for editor jumps.
 */

export function MessageText({ text, className }: { text: string; className?: string }) {
  const parts = splitCodeSpans(text);
  if (parts.length === 1 && !parts[0].code) return <span className={className}>{text}</span>;
  return (
    <span className={className}>
      {parts.map((part, index) =>
        part.code ? (
          <code key={index} className="code-span">
            {part.text}
          </code>
        ) : (
          <span key={index}>{part.text}</span>
        )
      )}
    </span>
  );
}

export function locationText(location: SourceLocation): string {
  return location.file ? `${location.file}:${location.fileLine ?? location.line}` : `line ${location.line}`;
}

export function locationTitle(location: SourceLocation): string {
  return location.file
    ? `${location.file}:${location.fileLine ?? location.line} (output line ${location.line})`
    : `line ${location.line}`;
}

/** Non-interactive when no jump handler is given (e.g. inside an already clickable row). */
export function SourceChip({
  location,
  onJump,
  children
}: {
  location: SourceLocation;
  onJump?: (line: number) => void;
  children?: ReactNode;
}) {
  if (!onJump) return <span className="source-chip">{children ?? locationText(location)}</span>;
  return (
    <button
      type="button"
      className="source-chip"
      title="Jump to the configuration line"
      onClick={() => onJump(location.line)}
    >
      {children ?? locationText(location)}
    </button>
  );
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
