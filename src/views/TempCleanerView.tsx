import React, { useEffect, useState, useCallback } from "react";
import { Trash2, RefreshCw, FolderOpen, ShieldCheck } from "lucide-react";
import { api, formatBytes } from "../api";
import type { TempFolderItem } from "../types";
import { Pagination } from "../components/Pagination";

export const TempCleanerView: React.FC<{
  onNotify: (msg: string, level?: "info" | "success" | "warning" | "error") => void;
}> = ({ onNotify }) => {
  const [items, setItems] = useState<TempFolderItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [cleaning, setCleaning] = useState(false);
  const [useRecycleBin, setUseRecycleBin] = useState(true);
  const [page, setPage] = useState(1);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setItems(await api.scanTempFolders());
    } catch (e) {
      onNotify(`فشل فحص المؤقتات: ${e}`, "error");
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    api
      .getSettings()
      .then((s) => setUseRecycleBin(s.safe_delete_default))
      .catch(() => {});
    load();
  }, [load]);

  const totalBytes = items.reduce((s, x) => s + x.size_bytes, 0);
  const nonEmpty = items.filter((x) => x.file_count > 0);

  const handleCleanSingle = async (item: TempFolderItem) => {
    setCleaning(true);
    try {
      const res = await api.cleanSingleTemp(item.folder_path, useRecycleBin);
      onNotify(
        `تم تنظيف ${res.deleted_entries} عنصر (${formatBytes(res.freed_bytes)})${
          res.failed_entries ? ` | تعذر حذف ${res.failed_entries} ملف مقفل` : ""
        }`,
        res.failed_entries ? "warning" : "success"
      );
      await load();
    } catch (e) {
      onNotify(`فشل التنظيف: ${e}`, "error");
    } finally {
      setCleaning(false);
    }
  };

  const handleCleanAll = async () => {
    if (nonEmpty.length === 0) return;
    setCleaning(true);
    try {
      const res = await api.cleanAllTemps(
        nonEmpty.map((x) => x.folder_path),
        useRecycleBin
      );
      onNotify(
        `تم تحرير ${formatBytes(res.freed_bytes)} (${res.deleted_entries} عنصر)${
          res.failed_entries ? ` | تعذر حذف ${res.failed_entries}` : ""
        }`,
        res.failed_entries ? "warning" : "success"
      );
      await load();
    } catch (e) {
      onNotify(`فشل التنظيف الشامل: ${e}`, "error");
    } finally {
      setCleaning(false);
    }
  };

  const pageSize = 12;
  const pageItems = items.slice((page - 1) * pageSize, page * pageSize);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Trash2 className="w-6 h-6 text-rose-400" />
            منظف الملفات المؤقتة (_TEMP)
          </h1>
          <p className="text-sm text-[var(--text-muted)] mt-0.5">
            إجمالي المساحة القابلة للتحرير:{" "}
            <span className="font-bold text-rose-400">{formatBytes(totalBytes)}</span> عبر{" "}
            {items.length} مجلد
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={load} disabled={loading} className="btn-secondary">
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
            إعادة الفحص
          </button>
          {nonEmpty.length > 0 && (
            <button onClick={handleCleanAll} disabled={cleaning} className="btn-danger">
              <Trash2 className="w-4 h-4" />
              تنظيف الكل ({formatBytes(totalBytes)})
            </button>
          )}
        </div>
      </div>

      <div className="card p-3.5 flex items-center justify-between">
        <label className="flex items-center gap-2.5 text-sm cursor-pointer">
          <input
            type="checkbox"
            checked={useRecycleBin}
            onChange={(e) => setUseRecycleBin(e.target.checked)}
            className="accent-indigo-500 w-4 h-4"
          />
          <ShieldCheck className="w-4 h-4 text-emerald-400" />
          <span>النقل إلى سلة المحذوفات بدلاً من الحذف النهائي (موصى به)</span>
        </label>
      </div>

      {loading && items.length === 0 ? (
        <div className="card p-12 text-center text-[var(--text-muted)]">جاري فحص مجلدات _TEMP...</div>
      ) : pageItems.length === 0 ? (
        <div className="card p-12 text-center text-[var(--text-muted)]">
          لا توجد مجلدات <code>_TEMP</code> مسجلة لدى عملائك
        </div>
      ) : (
        <div className="space-y-2.5">
          {pageItems.map((item) => (
            <div key={item.folder_path} className="card p-3.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-sm">{item.client_name}</span>
                  <span className="px-2 py-0.5 rounded text-xs elevated">
                    {item.file_count} ملف
                  </span>
                  <span className="px-2 py-0.5 rounded text-xs font-bold bg-rose-500/15 text-rose-400">
                    {item.size_human}
                  </span>
                </div>
                <div className="text-xs text-[var(--text-muted)] truncate mt-1" dir="ltr">
                  {item.folder_path}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={() => api.openPath(item.folder_path).catch((e) => onNotify(String(e), "error"))}
                  className="btn-secondary !py-1.5 !px-3 text-xs"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  فتح
                </button>
                <button
                  disabled={cleaning || item.file_count === 0}
                  onClick={() => handleCleanSingle(item)}
                  className="btn-danger !py-1.5 !px-3 text-xs disabled:opacity-40"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  تفريغ
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <Pagination page={page} pageSize={pageSize} total={items.length} onChange={setPage} />
    </div>
  );
};
