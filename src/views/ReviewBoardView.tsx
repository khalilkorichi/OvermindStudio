import React, { useEffect, useState, useMemo, useCallback } from "react";
import {
  ClipboardCheck,
  RefreshCw,
  CheckCircle2,
  Eye,
  Tag,
  FolderOpen,
  ChevronDown,
  ChevronLeft,
  Search,
} from "lucide-react";
import { api, formatBytes } from "../api";
import type { ReviewDesignItem } from "../types";
import { Modal } from "../components/Modal";
import { ThumbImage } from "../components/ThumbImage";

const TAG_PRESETS = [
  "بوست سوشيال ميديا",
  "ستوري / ريلز",
  "إعلان ممول",
  "تصميم مطبوعات",
  "هوية بصرية",
  "غلاف / بنر",
  "موشن جرافيك",
  "تعديل عميل",
];

export const ReviewBoardView: React.FC<{
  onNotify: (msg: string, level?: "info" | "success" | "warning" | "error") => void;
}> = ({ onNotify }) => {
  const [items, setItems] = useState<ReviewDesignItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [clientFilter, setClientFilter] = useState("ALL");
  const [tagFilter, setTagFilter] = useState("ALL");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [tagTarget, setTagTarget] = useState<ReviewDesignItem | null>(null);
  const [customTagInput, setCustomTagInput] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const list = await api.scanReviews();
      setItems(list);
    } catch (e) {
      onNotify(`فشل فحص المراجعات: ${e}`, "error");
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    load();
  }, [load]);

  const clientsList = useMemo(
    () => Array.from(new Set(items.map((i) => i.client_name))).sort(),
    [items]
  );
  const tagsList = useMemo(
    () => Array.from(new Set(items.map((i) => i.display_tag))).sort(),
    [items]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((i) => {
      if (clientFilter !== "ALL" && i.client_name !== clientFilter) return false;
      if (tagFilter !== "ALL" && i.display_tag !== tagFilter) return false;
      if (
        q &&
        !i.filename.toLowerCase().includes(q) &&
        !i.client_name.toLowerCase().includes(q) &&
        !i.display_tag.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [items, query, clientFilter, tagFilter]);

  const grouped = useMemo(() => {
    const map = new Map<string, { clientRoot: string; items: ReviewDesignItem[] }>();
    for (const it of filtered) {
      const entry = map.get(it.client_name) ?? { clientRoot: it.client_root, items: [] };
      entry.items.push(it);
      map.set(it.client_name, entry);
    }
    return Array.from(map.entries());
  }, [filtered]);

  const handleApproveSingle = async (item: ReviewDesignItem) => {
    try {
      await api.approveReviewFile(item.filepath);
      onNotify(`تم اعتماد "${item.filename}" ونقله إلى 03_Approved`, "success");
      await load();
    } catch (e) {
      onNotify(`فشل الاعتماد: ${e}`, "error");
    }
  };

  const handleApproveBatch = async (paths: string[], label: string) => {
    if (paths.length === 0) return;
    try {
      const res = await api.approveReviewBatch(paths);
      onNotify(
        `تم اعتماد ${res.approved_count} تصميم (${label})${res.failed_count ? ` | فشل ${res.failed_count}` : ""}`,
        res.failed_count ? "warning" : "success"
      );
      await load();
    } catch (e) {
      onNotify(`فشل الاعتماد الجماعي: ${e}`, "error");
    }
  };

  const handleSaveTag = async (val: string | null) => {
    if (!tagTarget) return;
    try {
      await api.setReviewTag(tagTarget.filepath, val);
      setTagTarget(null);
      await load();
      onNotify(val ? "تم تحديث الوسم المخصص" : "تمت استعادة الوسم التلقائي", "success");
    } catch (e) {
      onNotify(`فشل تحديث الوسم: ${e}`, "error");
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <ClipboardCheck className="w-6 h-6 text-amber-400" />
            لوحة اعتماد التصاميم
          </h1>
          <p className="text-sm text-[var(--text-muted)] mt-0.5">
            تصنيف تلقائي لأبعاد التصاميم واعتمادها بنقرة واحدة من <code>02_In_Review</code> إلى <code>03_Approved</code>
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={load} disabled={loading} className="btn-secondary">
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
            إعادة الفحص
          </button>
          {filtered.length > 0 && (
            <button
              onClick={() =>
                handleApproveBatch(
                  filtered.map((f) => f.filepath),
                  "الكل"
                )
              }
              className="btn-success"
            >
              <CheckCircle2 className="w-4 h-4" />
              اعتماد الكل ({filtered.length})
            </button>
          )}
        </div>
      </div>

      {/* Filters */}
      <div className="card p-3.5 grid grid-cols-1 md:grid-cols-4 gap-3">
        <div className="md:col-span-2 relative flex items-center">
          <Search className="w-4 h-4 text-[var(--text-muted)] absolute right-3" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="بحث باسم الملف أو العميل أو الوسم..."
            className="input-field w-full !pr-9"
          />
        </div>
        <select
          value={clientFilter}
          onChange={(e) => setClientFilter(e.target.value)}
          className="input-field"
        >
          <option value="ALL">كل العملاء ({clientsList.length})</option>
          {clientsList.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
        <select
          value={tagFilter}
          onChange={(e) => setTagFilter(e.target.value)}
          className="input-field"
        >
          <option value="ALL">كل الوسوم</option>
          {tagsList.map((t) => (
            <option key={t} value={t}>{t}</option>
          ))}
        </select>
      </div>

      {/* Client Accordions */}
      {loading && items.length === 0 ? (
        <div className="card p-12 text-center text-[var(--text-muted)]">جاري فحص مجلدات المراجعة...</div>
      ) : grouped.length === 0 ? (
        <div className="card p-12 text-center text-[var(--text-muted)]">
          لا توجد تصاميم بانتظار المراجعة حالياً 🎉
        </div>
      ) : (
        <div className="space-y-3">
          {grouped.map(([clientName, group]) => {
            const isOpen = expanded[clientName] ?? grouped.length <= 2;
            return (
              <div key={clientName} className="card overflow-hidden">
                <div className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-2 bg-[var(--bg-elevated)]/60">
                  <button
                    onClick={() =>
                      setExpanded((prev) => ({ ...prev, [clientName]: !isOpen }))
                    }
                    className="flex items-center gap-2.5 font-bold text-sm cursor-pointer"
                  >
                    {isOpen ? (
                      <ChevronDown className="w-4 h-4 text-indigo-400" />
                    ) : (
                      <ChevronLeft className="w-4 h-4 text-[var(--text-muted)]" />
                    )}
                    <span>{clientName}</span>
                    <span className="px-2 py-0.5 rounded-full text-xs bg-amber-500/20 text-amber-400">
                      {group.items.length} تصميم
                    </span>
                  </button>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => api.openPath(group.clientRoot).catch((e) => onNotify(String(e), "error"))}
                      className="btn-secondary !py-1 !px-2.5 text-xs"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      مجلد العميل
                    </button>
                    <button
                      onClick={() =>
                        handleApproveBatch(
                          group.items.map((x) => x.filepath),
                          clientName
                        )
                      }
                      className="btn-success !py-1 !px-2.5 text-xs"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      اعتماد تصاميم العميل ({group.items.length})
                    </button>
                  </div>
                </div>

                {isOpen && (
                  <div className="p-3.5 grid grid-cols-1 xl:grid-cols-2 gap-3">
                    {group.items.map((item) => (
                      <div
                        key={item.id}
                        className="elevated rounded-xl p-3 flex items-center gap-3"
                      >
                        <ThumbImage
                          filepath={item.filepath}
                          isImage={item.is_image}
                          extension={item.extension}
                          sizeClass="w-16 h-16"
                          maxSize={144}
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="font-semibold text-sm truncate" title={item.filename}>
                            {item.filename}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                            <span
                              className="px-2 py-0.5 rounded-md font-semibold text-white"
                              style={{ backgroundColor: item.display_tag_color }}
                            >
                              {item.display_tag}
                            </span>
                            {item.width && item.height && (
                              <span className="text-[var(--text-muted)]">
                                {item.width}×{item.height}
                              </span>
                            )}
                            <span className="text-[var(--text-muted)]">
                              • {formatBytes(item.size_bytes)}
                            </span>
                          </div>
                          <div className="text-[11px] text-[var(--text-muted)] truncate" dir="ltr">
                            {item.relative_folder}
                          </div>
                        </div>

                        <div className="flex flex-col gap-1.5 shrink-0">
                          <button
                            onClick={() => handleApproveSingle(item)}
                            className="btn-success !py-1 !px-2.5 text-xs"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            اعتماد
                          </button>
                          <div className="flex gap-1">
                            <button
                              onClick={() =>
                                api.openPath(item.filepath).catch((e) => onNotify(String(e), "error"))
                              }
                              className="btn-secondary !p-1.5 flex-1"
                              title="معاينة"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => {
                                setTagTarget(item);
                                setCustomTagInput(item.custom_tag ?? "");
                              }}
                              className="btn-secondary !p-1.5 flex-1"
                              title="تعديل الوسم"
                            >
                              <Tag className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Tag Editor Modal */}
      <Modal
        open={!!tagTarget}
        title="تعديل وسم التصميم"
        subtitle={tagTarget?.filename}
        onClose={() => setTagTarget(null)}
      >
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {TAG_PRESETS.map((preset) => (
              <button
                key={preset}
                onClick={() => handleSaveTag(preset)}
                className="btn-secondary !py-1.5 !px-3 text-xs"
              >
                {preset}
              </button>
            ))}
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">أو اكتب وسماً مخصصاً</label>
            <div className="flex gap-2">
              <input
                value={customTagInput}
                onChange={(e) => setCustomTagInput(e.target.value)}
                className="input-field flex-1"
                placeholder="مثال: إعلان عيد الأضحى"
              />
              <button
                onClick={() => handleSaveTag(customTagInput)}
                className="btn-primary"
              >
                حفظ
              </button>
            </div>
          </div>
          <div className="flex justify-between pt-2 border-t border-[var(--border-subtle)]">
            <button
              onClick={() => handleSaveTag(null)}
              className="btn-secondary text-xs text-amber-400"
            >
              استعادة الوسم التلقائي ({tagTarget?.auto_tag})
            </button>
            <button onClick={() => setTagTarget(null)} className="btn-secondary text-xs">
              إغلاق
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
