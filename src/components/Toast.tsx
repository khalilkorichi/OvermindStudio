import React from "react";
import { CheckCircle2, AlertTriangle, XCircle, Info, X } from "lucide-react";
import type { ToastMessage } from "../types";

export const ToastContainer: React.FC<{
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}> = ({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;
  return (
    <div className="fixed bottom-5 left-5 z-50 flex flex-col gap-2 max-w-md">
      {toasts.map((t) => {
        const colors =
          t.level === "success"
            ? "border-emerald-500/40 bg-emerald-950/90 text-emerald-100"
            : t.level === "error"
            ? "border-red-500/40 bg-red-950/90 text-red-100"
            : t.level === "warning"
            ? "border-amber-500/40 bg-amber-950/90 text-amber-100"
            : "border-indigo-500/40 bg-slate-900/95 text-slate-100";

        const Icon =
          t.level === "success"
            ? CheckCircle2
            : t.level === "error"
            ? XCircle
            : t.level === "warning"
            ? AlertTriangle
            : Info;

        return (
          <div
            key={t.id}
            className={`flex items-center gap-3 px-4 py-3 rounded-xl border shadow-xl backdrop-blur-md text-sm ${colors}`}
          >
            <Icon className="w-5 h-5 shrink-0" />
            <span className="flex-1 leading-relaxed">{t.message}</span>
            <button
              onClick={() => onDismiss(t.id)}
              className="opacity-70 hover:opacity-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
