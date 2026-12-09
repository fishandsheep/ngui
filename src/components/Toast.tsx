import { X } from "lucide-react";
import { useEffect } from "react";
import { useI18n } from "../i18n/useI18n";

interface ToastProps {
  message: string;
  onDismiss: () => void;
}

const TOAST_DURATION_MS = 3800;

/** Visible, auto-dismissing status toast paired with an accessible live region. */
export function Toast({ message, onDismiss }: ToastProps) {
  const { t } = useI18n();

  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(onDismiss, TOAST_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [message, onDismiss]);

  if (!message) {
    return <div className="sr-only" role="status" aria-live="polite" />;
  }

  return (
    <div className="toast" role="status" aria-live="polite">
      <span>{message}</span>
      <button type="button" className="toast__close" aria-label={t("app.dismiss")} onClick={onDismiss}>
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  );
}
