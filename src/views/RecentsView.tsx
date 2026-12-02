import React, { useEffect, useState, useCallback } from "react";
import { Clock, FolderOpen, Trash2 } from "lucide-react";
import { api } from "../api";
import type { RecentRecord } from "../types";
import { Pagination } from "../components/Pagination";

export const RecentsView: React.FC<{
  onNotify: (msg: string, level?: "info" | "success" | "warning" | "error") => void;
}> = ({ onNotify }) => {
  const [items, setItems] = useState<RecentRecord[]>([]);
  const [page, setPage] = useState(1);

  const load = useCallback(async () => {
    try {
      setItems(await api.listRecents());
    } catch (e) {
      onNotify(`فشل تحميل السجل: ${e}`, "error");
    }
  }, [onNotify]);

  useEffect(() => {
    load();
  }, [load]);

  const handleClear = async () => {
    await api.clearRecents();
    setItems([]);
    onNotify("تم مسح سجل النشاط الأخير", "info");
  };

  const pageSize = 15;
  const pageItems = items.slice((page - 1) * pageSize, page * pageSize);

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Clock className="w-6 h-6 text-indigo-400" />
            النشاط الأخير
          </h1>
          <p className="text-sm text-[var(--text-muted)] mt-0.5">
            آخر 50 عملية إنشاء أو وصول إلى مجلدات العملاء والمشاريع
          </p>
        </div>
        {items.length > 0 && (
          <button onClick={handleClear} className="btn-secondary text-rose-400">
            <Trash2 className="w-4 h-4" />
            مسح السجل
          </button>
        )}
      </div>

      {pageItems.length === 0 ? (
        <div className="card p-12 text-center text-[var(--text-muted)]">
          لا يوجد نشاط مسجل بعد
        </div>
      ) : (
        <div className="space-y-2">
          {pageItems.map((rec, i) => (
            <div key={`${rec.path}-${i}`} className="card p-3.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-indigo-500/15 text-indigo-400">
                    {rec.type}
                  </span>
                  <span className="font-semibold text-sm truncate">{rec.title}</span>
                </div>
                <div className="text-xs text-[var(--text-muted)] mt-1 flex items-center gap-2">
                  <span className="truncate" dir="ltr">{rec.path}</span>
                  <span>•</span>
                  <span className="shrink-0">{new Date(rec.timestamp).toLocaleString("ar-EG")}</span>
                </div>
              </div>
              <button
                onClick={() => api.openPath(rec.path).catch((e) => onNotify(String(e), "error"))}
                className="btn-secondary !py-1.5 !px-3 text-xs shrink-0"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                فتح
              </button>
            </div>
          ))}
        </div>
      )}

      <Pagination page={page} pageSize={pageSize} total={items.length} onChange={setPage} />
    </div>
  );
};
