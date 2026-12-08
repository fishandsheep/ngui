import { useEffect, useRef } from "react";
import { useI18n } from "../i18n/react";
import { MessageText } from "../lib/format";

interface ExportDialogProps {
  open: boolean;
  secretWarning: boolean;
  includeDirectives: boolean;
  includeTrace: boolean;
  onToggleDirectives: () => void;
  onToggleTrace: () => void;
  onConfirm: () => void;
  onClose: () => void;
}

/**
 * Export is explicit about what leaves the browser: source directives and
 * the current trace are opt-in, and a credential scan warns before anything
 * is written to disk.
 */
export function ExportDialog({
  open,
  secretWarning,
  includeDirectives,
  includeTrace,
  onToggleDirectives,
  onToggleTrace,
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

  return (
    <dialog ref={dialogRef} className="export-dialog" aria-label={t("export.title")} onClose={onClose}>
      <h2>{t("export.title")}</h2>
      <fieldset>
        <label>
          <input type="checkbox" checked={includeDirectives} onChange={onToggleDirectives} />
          <MessageText text={t("export.includeDirectives")} />
        </label>
        <label>
          <input type="checkbox" checked={includeTrace} onChange={onToggleTrace} />
          {t("export.includeTrace")}
        </label>
      </fieldset>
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
