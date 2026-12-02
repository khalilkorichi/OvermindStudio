import React from "react";
import { ChevronRight, ChevronLeft } from "lucide-react";

export const Pagination: React.FC<{
  page: number;
  pageSize: number;
  total: number;
  onChange: (page: number) => void;
}> = ({ page, pageSize, total, onChange }) => {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize) return null;

  return (
    <div className="flex items-center justify-between pt-3 border-t border-[var(--border-subtle)] text-xs text-[var(--text-muted)]">
      <span>
        عرض {(page - 1) * pageSize + 1} - {Math.min(page * pageSize, total)} من {total}
      </span>
      <div className="flex items-center gap-1.5">
        <button
          disabled={page <= 1}
          onClick={() => onChange(page - 1)}
          className="btn-secondary !px-2.5 !py-1.5"
        >
          <ChevronRight className="w-4 h-4" />
          السابق
        </button>
        <span className="px-2.5 font-semibold text-[var(--text-primary)]">
          {page} / {totalPages}
        </span>
        <button
          disabled={page >= totalPages}
          onClick={() => onChange(page + 1)}
          className="btn-secondary !px-2.5 !py-1.5"
        >
          التالي
          <ChevronLeft className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
