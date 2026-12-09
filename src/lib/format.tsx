import type { ReactNode } from "react";
import { splitCodeSpans } from "../i18n";
import { useI18n } from "../i18n/useI18n";
import type { SourceLocation } from "../engine";
import { locationText } from "./formatHelpers";

/**
 * Small formatting components shared by every panel. Messages render `code`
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
  const { t } = useI18n();
  const label = children ?? locationText(location, t);
  if (!onJump) return <span className="source-chip">{label}</span>;
  return (
    <button
      type="button"
      className="source-chip"
      title={t("issues.jump", { line: location.line })}
      onClick={() => onJump(location.line)}
    >
      {label}
    </button>
  );
}
