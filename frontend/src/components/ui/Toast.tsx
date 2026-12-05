import React, { useEffect } from "react";

export interface ToastProps {
  message: string;
  tone?: "success" | "error" | "info";
  onDismiss: () => void;
  durationMs?: number;
}

export const Toast: React.FC<ToastProps> = ({
  message,
  tone = "info",
  onDismiss,
  durationMs = 5000,
}) => {
  useEffect(() => {
    if (!message || durationMs <= 0) return;
    const timer = window.setTimeout(onDismiss, durationMs);
    return () => window.clearTimeout(timer);
  }, [message, durationMs, onDismiss]);

  if (!message) return null;

  return (
    <div
      className={`ui-toast ui-toast-${tone}`}
      role={tone === "error" ? "alert" : "status"}
    >
      <span className="ui-toast-msg">{message}</span>
      <button
        type="button"
        className="ui-toast-close"
        onClick={onDismiss}
        aria-label="إغلاق التنبيه"
      >
        ✕
      </button>
    </div>
  );
};
