import { useEffect, useRef } from "react";
import { useI18n } from "../i18n/useI18n";
import type { MessageKey } from "../i18n/types";

interface ShortcutsDialogProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUTS: Array<{ keys: string[]; label: MessageKey }> = [
  { keys: ["/"], label: "app.shortcut.search" },
  { keys: ["R"], label: "app.shortcut.request" },
  { keys: ["F"], label: "app.shortcut.fit" },
  { keys: ["[", "]"], label: "app.shortcut.issues" },
  { keys: ["Ctrl", "F"], label: "app.shortcut.find" },
  { keys: ["?"], label: "app.shortcut.help" },
  { keys: ["Esc"], label: "app.shortcut.clear" }
];

export function ShortcutsDialog({ open, onClose }: ShortcutsDialogProps) {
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
      className="export-dialog shortcuts-dialog"
      aria-label={t("app.shortcutsTitle")}
      onClose={onClose}
    >
      <h2>{t("app.shortcutsTitle")}</h2>
      <dl className="shortcuts-list">
        {SHORTCUTS.map((item) => (
          <div key={item.label} className="shortcuts-list__row">
            <dt>
              {item.keys.map((key) => (
                <kbd key={key}>{key}</kbd>
              ))}
            </dt>
            <dd>{t(item.label)}</dd>
          </div>
        ))}
      </dl>
      <div className="export-dialog__actions">
        <button type="button" className="is-primary" onClick={onClose}>
          {t("app.shortcutsClose")}
        </button>
      </div>
    </dialog>
  );
}
