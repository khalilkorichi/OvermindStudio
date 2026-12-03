import React from "react";
import { CheckCircle2, AlertTriangle, XCircle, Info, X } from "lucide-react";
import type { ToastMessage } from "../types";

export const ToastContainer: React.FC<{
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}> = ({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;

  const styles = {
    success: "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-200",
    warning: "border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-200",
    error: "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-200",
    info: "border-indigo-500/40 bg-indigo-500/15 text-indigo-700 dark:text-indigo-200",
  };

  const icons = {
    success: <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />,
    warning: <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />,
    error: <XCircle className="w-4 h-4 text-rose-500 shrink-0" />,
    info: <Info className="w-4 h-4 text-indigo-500 shrink-0" />,
  };

  return (
    <div className="fixed bottom-5 left-5 z-50 flex flex-col gap-2.5 max-w-md pointer-events-none">
      {toasts.map((t) => (
        <div
          key={t.id}
          role="status"
          className={`pointer-events-auto flex items-center gap-3 px-4 py-3 rounded-xl border backdrop-blur-md shadow-xl text-sm font-medium ${styles[t.level]}`}
        >
          {icons[t.level]}
          <span className="flex-1 leading-snug">{t.message}</span>
          {t.action && (
            <button
              onClick={() => {
                t.action?.onClick();
                onDismiss(t.id);
              }}
              className="px-2.5 py-1 rounded-lg bg-[var(--bg-card)]/90 border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-primary)] hover:border-[var(--accent-1)] cursor-pointer shrink-0"
            >
              {t.action.label}
            </button>
          )}
          <button
            onClick={() => onDismiss(t.id)}
            aria-label="إغلاق الإشعار"
            className="opacity-70 hover:opacity-100 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      ))}
    </div>
  );
};
