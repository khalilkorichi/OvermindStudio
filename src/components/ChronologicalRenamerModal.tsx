import React, { useState, useEffect } from "react";
import { FolderOpen, RefreshCw, Play, CheckCircle2, AlertTriangle, MinusCircle } from "lucide-react";
import { api } from "../api";
import type { RenamerItem, RenamerOptions } from "../types";
import { Modal } from "./Modal";

export const ChronologicalRenamerModal: React.FC<{
  open: boolean;
  onClose: () => void;
  onNotify: (msg: string, level?: "info" | "success" | "warning" | "error") => void;
}> = ({ open, onClose, onNotify }) => {
  const [opts, setOpts] = useState<RenamerOptions>({
    master_dir: "",
    strip_prefix: true,
    separator: "_",
    padding: "auto",
    sort_order: "oldest",
    start_number: 1,
  });
  const [items, setItems] = useState<RenamerItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    if (!open) return;
    api.getSettings().then((s) => {
      if (s.master_clients_path && !opts.master_dir) {
        setOpts((prev) => ({ ...prev, master_dir: s.master_clients_path }));
      }
    });
  }, [open, opts.master_dir]);

  const scan = async (nextOpts = opts) => {
    if (!nextOpts.master_dir.trim()) {
      onNotify("يرجى اختيار المجلد الرئيسي أولاً", "warning");
      return;
    }
    setLoading(true);
    try {
      const planned = await api.planChronologicalRenames(nextOpts);
      setItems(planned);
    } catch (e) {
      onNotify(`فشل الفحص: ${e}`, "error");
    } finally {
      setLoading(false);
    }
  };

  const updateItem = async (id: string, patch: Partial<RenamerItem>) => {
    const next = items.map((it) => (it.id === id ? { ...it, ...patch } : it));
    try {
      const validated = await api.validateRenamerItems(next);
      setItems(validated);
    } catch {
      setItems(next);
    }
  };

  const handleApply = async () => {
    const readyCount = items.filter((i) => i.selected && i.status === "pending").length;
    if (readyCount === 0) {
      onNotify("لا توجد مجلدات جاهزة لإعادة التسمية", "warning");
      return;
    }
    setRunning(true);
    try {
      const res = await api.runChronologicalRenames(items);
      onNotify(
        `تم ترقيم ${res.renamed_count} مجلد بأمان وتحديث ${res.synced_records} سجل في قاعدة البيانات`,
        res.errors.length ? "warning" : "success"
      );
      await scan();
    } catch (e) {
      onNotify(`${e}`, "error");
    } finally {
      setRunning(false);
    }
  };

  const pendingCount = items.filter((i) => i.selected && i.status === "pending").length;
  const conflictCount = items.filter((i) => i.selected && i.status === "conflict").length;

  return (
    <Modal
      open={open}
      title="معالج الترقيم الزمني للمجلدات"
      subtitle="إعادة تسمية ذرية من مرحلتين (Two-Phase Atomic Rename) مع مزامنة تلقائية لجميع مسارات البرنامج"
      onClose={onClose}
      widthClass="max-w-4xl"
    >
      <div className="space-y-4">
        {/* Path & Scan */}
        <div className="flex flex-wrap gap-2">
          <input
            value={opts.master_dir}
            onChange={(e) => setOpts({ ...opts, master_dir: e.target.value })}
            className="input-field flex-1"
            dir="ltr"
            placeholder="مسار المجلد الذي يحتوي على مجلدات العملاء..."
          />
          <button
            onClick={async () => {
              const p = await api.pickFolder("اختر المجلد الرئيسي");
              if (p) {
                const next = { ...opts, master_dir: p };
                setOpts(next);
                scan(next);
              }
            }}
            className="btn-secondary"
          >
            <FolderOpen className="w-4 h-4" />
            استعراض
          </button>
          <button onClick={() => scan()} disabled={loading} className="btn-primary">
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
            فحص ومعاينة
          </button>
        </div>

        {/* Options Bar */}
        <div className="elevated rounded-xl p-3 grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
          <div>
            <label className="block text-[var(--text-muted)] mb-1">الفاصل</label>
            <select
              value={opts.separator}
              onChange={(e) => setOpts({ ...opts, separator: e.target.value })}
              className="input-field w-full !py-1.5"
            >
              <option value="_">01_الاسم</option>
              <option value="-">01-الاسم</option>
              <option value=". ">01. الاسم</option>
              <option value=" ">01 الاسم</option>
            </select>
          </div>
          <div>
            <label className="block text-[var(--text-muted)] mb-1">عدد الخانات</label>
            <select
              value={opts.padding}
              onChange={(e) => setOpts({ ...opts, padding: e.target.value })}
              className="input-field w-full !py-1.5"
            >
              <option value="auto">تلقائي</option>
              <option value="2">خانتان (01)</option>
              <option value="3">3 خانات (001)</option>
            </select>
          </div>
          <div>
            <label className="block text-[var(--text-muted)] mb-1">الترتيب الزمني</label>
            <select
              value={opts.sort_order}
              onChange={(e) => setOpts({ ...opts, sort_order: e.target.value as "oldest" | "newest" })}
              className="input-field w-full !py-1.5"
            >
              <option value="oldest">الأقدم أولاً</option>
              <option value="newest">الأحدث أولاً</option>
            </select>
          </div>
          <div>
            <label className="block text-[var(--text-muted)] mb-1">يبدأ من الرقم</label>
            <input
              type="number"
              min={0}
              value={opts.start_number}
              onChange={(e) => setOpts({ ...opts, start_number: Math.max(0, Number(e.target.value)) })}
              className="input-field w-full !py-1.5"
            />
          </div>
          <label className="flex items-center gap-2 cursor-pointer self-end pb-1.5">
            <input
              type="checkbox"
              checked={opts.strip_prefix}
              onChange={(e) => setOpts({ ...opts, strip_prefix: e.target.checked })}
              className="accent-indigo-500"
            />
            <span>إزالة الأرقام السابقة</span>
          </label>
        </div>

        {/* Table */}
        <div className="border border-[var(--border-subtle)] rounded-xl overflow-hidden max-h-[42vh] overflow-y-auto">
          <table className="w-full text-xs text-right">
            <thead className="elevated sticky top-0">
              <tr>
                <th className="p-2.5 w-8"></th>
                <th className="p-2.5">الاسم الحالي</th>
                <th className="p-2.5">أقدم تاريخ</th>
                <th className="p-2.5">الاسم المقترح (قابل للتعديل)</th>
                <th className="p-2.5 w-24">الحالة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {items.length === 0 ? (
                <tr>
                  <td colSpan={5} className="p-8 text-center text-[var(--text-muted)]">
                    اضغط على "فحص ومعاينة" لعرض المجلدات
                  </td>
                </tr>
              ) : (
                items.map((it) => (
                  <tr key={it.id} className="hover:bg-[var(--bg-elevated)]/40">
                    <td className="p-2.5">
                      <input
                        type="checkbox"
                        checked={it.selected}
                        onChange={(e) => updateItem(it.id, { selected: e.target.checked })}
                        className="accent-indigo-500"
                      />
                    </td>
                    <td className="p-2.5 font-medium">{it.original_name}</td>
                    <td className="p-2.5 text-[var(--text-muted)]">{it.earliest_date_str}</td>
                    <td className="p-2.5">
                      <input
                        value={it.proposed_name}
                        onChange={(e) => updateItem(it.id, { proposed_name: e.target.value })}
                        className="input-field w-full !py-1 !px-2 text-xs"
                      />
                    </td>
                    <td className="p-2.5">
                      {it.status === "pending" && (
                        <span className="inline-flex items-center gap-1 text-emerald-400 font-semibold">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          جاهز
                        </span>
                      )}
                      {it.status === "same" && (
                        <span className="inline-flex items-center gap-1 text-[var(--text-muted)]">
                          <MinusCircle className="w-3.5 h-3.5" />
                          مطابق
                        </span>
                      )}
                      {it.status === "conflict" && (
                        <span className="inline-flex items-center gap-1 text-rose-400 font-semibold">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          تعارض
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between pt-2">
          <div className="text-xs text-[var(--text-muted)]">
            جاهز للتنفيذ: <strong className="text-emerald-400">{pendingCount}</strong>
            {conflictCount > 0 && (
              <span className="mr-3 text-rose-400">تعارضات: {conflictCount}</span>
            )}
          </div>
          <div className="flex gap-2">
            <button onClick={onClose} className="btn-secondary">إغلاق</button>
            <button
              onClick={handleApply}
              disabled={running || pendingCount === 0}
              className="btn-success"
            >
              <Play className="w-4 h-4" />
              {running ? "جاري الترقيم..." : `تطبيق الترقيم (${pendingCount})`}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
};
