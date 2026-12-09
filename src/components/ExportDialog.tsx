import { useEffect, useRef } from "react";
import { useI18n } from "../i18n/useI18n";
import type { ExportFormat } from "../lib/export";
import { MessageText } from "../lib/format";

interface ExportDialogProps {
  open: boolean;
  format: ExportFormat;
  secretWarning: boolean;
  includeDirectives: boolean;
  includeTrace: boolean;
  redact: boolean;
  onFormatChange: (format: ExportFormat) => void;
  onToggleDirectives: () => void;
  onToggleTrace: () => void;
  onToggleRedact: () => void;
  onConfirm: () => void;
  onClose: () => void;
}

/**
 * Export is explicit about what leaves the browser: format selection, opt-in
 * directives and trace, optional hostname/IP/credential redaction, and a
 * credential scan warning before anything is written to disk.
 */
export function ExportDialog({
  open,
  format,
  secretWarning,
  includeDirectives,
  includeTrace,
  redact,
  onFormatChange,
  onToggleDirectives,
  onToggleTrace,
  onToggleRedact,
  onConfirm,
  onClose
}: ExportDialogProps) {
  const { t } = useI18n();
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const onBackdrop = (event: MouseEvent) => {
      if (event.target === dialog) onClose();
    };
    dialog.addEventListener("click", onBackdrop);
    return () => dialog.removeEventListener("click", onBackdrop);
  }, [onClose]);

  return (
    <dialog
      ref={dialogRef}
      className="export-dialog"
      aria-label={t("export.title")}
      onClose={onClose}
      onCancel={(event) => {
        event.stopPropagation();
      }}
    >
      <h2>{t("export.title")}</h2>
      <div className="export-dialog__formats" role="radiogroup" aria-label={t("export.format")}>
        {(
          [
            ["json", "export.formatJson"],
            ["png", "export.formatPng"],
            ["markdown", "export.formatMarkdown"],
            ["mermaid", "export.formatMermaid"]
          ] as const
        ).map(([id, labelKey]) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={format === id}
            className={format === id ? "is-active" : ""}
            onClick={() => onFormatChange(id)}
          >
            {t(labelKey)}
          </button>
        ))}
      </div>
      {format !== "png" ? (
        <fieldset>
          {format === "json" ? (
            <label>
              <input type="checkbox" checked={includeDirectives} onChange={onToggleDirectives} />
              <MessageText text={t("export.includeDirectives")} />
            </label>
          ) : null}
          {format === "json" || format === "markdown" ? (
            <label>
              <input type="checkbox" checked={includeTrace} onChange={onToggleTrace} />
              {t("export.includeTrace")}
            </label>
          ) : null}
          <label>
            <input type="checkbox" checked={redact} onChange={onToggleRedact} />
            {t("export.redact")}
          </label>
        </fieldset>
      ) : null}
      {secretWarning ? (
        <p className="export-dialog__warning" role="alert">
          {t("export.secretWarning")}
        </p>
      ) : null}
      <div className="export-dialog__actions">
        <button type="button" onClick={onClose}>
          {t("export.cancel")}
        </button>
        <button type="button" className="is-primary" onClick={onConfirm}>
          {t("export.download")}
        </button>
      </div>
    </dialog>
  );
}
