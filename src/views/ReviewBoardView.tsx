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
  ChevronRight,
  Search,
  MessageSquareWarning,
  XCircle,
  PackageCheck,
  Crop,
  ExternalLink,
} from "lucide-react";
import { api, formatBytes } from "../api";
import type { ReviewDesignItem, ToastAction } from "../types";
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
  onNotify: (
    msg: string,
    level?: "info" | "success" | "warning" | "error",
    action?: ToastAction
  ) => void;
}> = ({ onNotify }) => {
  const [items, setItems] = useState<ReviewDesignItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [clientFilter, setClientFilter] = useState("ALL");
  const [tagFilter, setTagFilter] = useState("ALL");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [tagTarget, setTagTarget] = useState<ReviewDesignItem | null>(null);
  const [customTagInput, setCustomTagInput] = useState("");

  // In-app Lightbox preview with ArrowLeft/ArrowRight + 'A' quick approve
  const [previewIdx, setPreviewIdx] = useState<number | null>(null);
  const [previewSrc, setPreviewSrc] = useState<string | null>(null);

  // Revision / Reject modal
  const [feedbackTarget, setFeedbackTarget] = useState<ReviewDesignItem | null>(null);
  const [feedbackStatus, setFeedbackStatus] = useState<"revision" | "rejected">("revision");
  const [feedbackNote, setFeedbackNote] = useState("");

  // Auto Social Variants modal
  const [socialTarget, setSocialTarget] = useState<ReviewDesignItem | null>(null);
  const [socialRatios, setSocialRatios] = useState<string[]>(["1:1", "4:5", "9:16"]);
  const [socialWatermark, setSocialWatermark] = useState(false);
  const [exportingSocial, setExportingSocial] = useState(false);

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

  const previewItem = previewIdx !== null ? filtered[previewIdx] ?? null : null;

  useEffect(() => {
    if (!previewItem) {
      setPreviewSrc(null);
      return;
    }
    setPreviewSrc(null);
    api
      .getThumbnail(previewItem.filepath, 1080)
      .then(setPreviewSrc)
      .catch(() => setPreviewSrc(null));
  }, [previewItem]);

  const handleApproveSingle = useCallback(
    async (item: ReviewDesignItem) => {
      try {
        const approvedPath = await api.approveReviewFile(item.filepath);
        onNotify(`تم اعتماد "${item.filename}" ونقله إلى 03_Approved`, "success", {
          label: "تراجع",
          onClick: () => {
            api
              .undoApproveReviewFile(approvedPath, item.filepath)
              .then(() => {
                onNotify(`تم التراجع واستعادة "${item.filename}"`, "info");
                load();
              })
              .catch((e) => onNotify(`تعذر التراجع: ${e}`, "error"));
          },
        });
        await load();
      } catch (e) {
        onNotify(`فشل الاعتماد: ${e}`, "error");
      }
    },
    [load, onNotify]
  );

  // Keyboard navigation inside Lightbox: ArrowLeft / ArrowRight / 'A' to approve
  useEffect(() => {
    if (previewIdx === null || !previewItem) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        setPreviewIdx((i) => (i === null ? null : Math.min(filtered.length - 1, i + 1)));
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        setPreviewIdx((i) => (i === null ? null : Math.max(0, i - 1)));
      } else if (e.key.toLowerCase() === "a") {
        e.preventDefault();
        handleApproveSingle(previewItem);
        if (previewIdx >= filtered.length - 1) {
          setPreviewIdx(filtered.length > 1 ? filtered.length - 2 : null);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [previewIdx, previewItem, filtered.length, handleApproveSingle]);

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

  const handleSaveFeedback = async () => {
    if (!feedbackTarget) return;
    try {
      await api.updateReviewStatus(feedbackTarget.filepath, feedbackStatus, feedbackNote);
      onNotify(
        feedbackStatus === "revision" ? "تم تسجيل طلب التعديل والملاحظة" : "تم رفض التصميم وتسجيل السبب",
        "info"
      );
      setFeedbackTarget(null);
      setFeedbackNote("");
      await load();
    } catch (e) {
      onNotify(`فشل حفظ الحالة: ${e}`, "error");
    }
  };

  const handleExportZip = async (clientName: string, clientRoot: string) => {
    try {
      const res = await api.exportClientDeliveryZip({
        clientRoot,
        clientCode: "",
        clientName,
      });
      onNotify(
        `تم تصدير حزمة التسليم (${res.files_count} ملف • ${res.size_human})`,
        "success",
        {
          label: "إظهار ZIP",
          onClick: () => api.revealPath(res.zip_path).catch(() => {}),
        }
      );
    } catch (e) {
      onNotify(`${e}`, "warning");
    }
  };

  const handleExportSocial = async () => {
    if (!socialTarget || socialRatios.length === 0) return;
    setExportingSocial(true);
    try {
      const res = await api.exportSocialVariants(
        socialTarget.filepath,
        socialRatios,
        socialWatermark
      );
      onNotify(`تم توليد ${res.generated_files.length} مقاسات سوشيال بنجاح ✨`, "success", {
        label: "فتح المجلد",
        onClick: () => api.openPath(res.output_dir).catch(() => {}),
      });
      setSocialTarget(null);
    } catch (e) {
      onNotify(`فشل توليد المقاسات: ${e}`, "error");
    } finally {
      setExportingSocial(false);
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
            معاينة داخلية سريعة (الأسهم ← → واختصار A للاعتماد)، طلب تعديل/رفض بملاحظات، توليد مقاسات السوشيال، وتصدير ZIP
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
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <select
          value={tagFilter}
          onChange={(e) => setTagFilter(e.target.value)}
          className="input-field"
        >
          <option value="ALL">كل الوسوم</option>
          {tagsList.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      </div>

      {/* Client Accordions */}
      {loading && items.length === 0 ? (
        <div className="space-y-3">
          {[1, 2].map((n) => (
            <div key={n} className="skeleton h-28" />
          ))}
        </div>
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
                    onClick={() => setExpanded((prev) => ({ ...prev, [clientName]: !isOpen }))}
                    className="flex items-center gap-2.5 font-bold text-sm cursor-pointer"
                  >
                    {isOpen ? (
                      <ChevronDown className="w-4 h-4 text-indigo-400" />
                    ) : (
                      <ChevronLeft className="w-4 h-4 text-[var(--text-muted)]" />
                    )}
                    <span>{clientName}</span>
                    <span className="px-2 py-0.5 rounded-full text-xs bg-amber-500/20 text-amber-700 dark:text-amber-300">
                      {group.items.length} تصميم
                    </span>
                  </button>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => handleExportZip(clientName, group.clientRoot)}
                      className="btn-secondary !py-1 !px-2.5 text-xs"
                      title="تصدير جميع الملفات المعتمدة في 03_Approved كملف ZIP"
                    >
                      <PackageCheck className="w-3.5 h-3.5 text-emerald-500" />
                      حزمة تسليم ZIP
                    </button>
                    <button
                      onClick={() =>
                        api.openPath(group.clientRoot).catch((e) => onNotify(String(e), "error"))
                      }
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
                      اعتماد الكل ({group.items.length})
                    </button>
                  </div>
                </div>

                {isOpen && (
                  <div className="p-3.5 grid grid-cols-1 xl:grid-cols-2 gap-3">
                    {group.items.map((item) => {
                      const flatIdx = filtered.findIndex((x) => x.id === item.id);
                      return (
                        <div
                          key={item.id}
                          className="elevated rounded-xl p-3 flex items-center gap-3"
                        >
                          <button
                            onClick={() => setPreviewIdx(flatIdx)}
                            className="cursor-pointer shrink-0"
                            aria-label={`معاينة ${item.filename}`}
                          >
                            <ThumbImage
                              filepath={item.filepath}
                              isImage={item.is_image}
                              extension={item.extension}
                              sizeClass="w-16 h-16"
                              maxSize={144}
                            />
                          </button>
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex items-center gap-1.5">
                              <button
                                onClick={() => setPreviewIdx(flatIdx)}
                                className="font-semibold text-sm truncate hover:text-[var(--accent-1)] cursor-pointer"
                                title={item.filename}
                              >
                                {item.filename}
                              </button>
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-[var(--bg-card)] border border-[var(--border-subtle)] shrink-0">
                                v{item.version_number || 1}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                              <span
                                className="px-2 py-0.5 rounded-md font-semibold text-white"
                                style={{ backgroundColor: item.display_tag_color }}
                              >
                                {item.display_tag}
                              </span>
                              {item.review_status === "revision" && (
                                <span className="px-2 py-0.5 rounded-md font-bold bg-amber-500/20 text-amber-700 dark:text-amber-300">
                                  مطلوب تعديل
                                </span>
                              )}
                              {item.review_status === "rejected" && (
                                <span className="px-2 py-0.5 rounded-md font-bold bg-rose-500/20 text-rose-700 dark:text-rose-300">
                                  مرفوض
                                </span>
                              )}
                              {item.width && item.height && (
                                <span className="text-[var(--text-muted)]">
                                  {item.width}×{item.height}
                                </span>
                              )}
                              <span className="text-[var(--text-muted)]">
                                • {formatBytes(item.size_bytes)}
                              </span>
                            </div>
                            {item.review_note && (
                              <div className="text-[11px] text-amber-700 dark:text-amber-300 truncate">
                                📝 {item.review_note}
                              </div>
                            )}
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
                                onClick={() => setPreviewIdx(flatIdx)}
                                aria-label="معاينة داخلية"
                                className="btn-secondary !p-1.5"
                                title="معاينة داخلية (← →)"
                              >
                                <Eye className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={() => {
                                  setFeedbackTarget(item);
                                  setFeedbackStatus(
                                    item.review_status === "rejected" ? "rejected" : "revision"
                                  );
                                  setFeedbackNote(item.review_note || "");
                                }}
                                aria-label="طلب تعديل أو رفض"
                                className="btn-secondary !p-1.5 text-amber-500"
                                title="طلب تعديل / رفض مع ملاحظة"
                              >
                                <MessageSquareWarning className="w-3.5 h-3.5" />
                              </button>
                              {item.is_image && (
                                <button
                                  onClick={() => setSocialTarget(item)}
                                  aria-label="توليد مقاسات السوشيال"
                                  className="btn-secondary !p-1.5 text-indigo-400"
                                  title="توليد مقاسات السوشيال (1:1, 4:5, 9:16)"
                                >
                                  <Crop className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                onClick={() => {
                                  setTagTarget(item);
                                  setCustomTagInput(item.custom_tag ?? "");
                                }}
                                aria-label="تعديل الوسم"
                                className="btn-secondary !p-1.5"
                                title="تعديل الوسم"
                              >
                                <Tag className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* In-App Preview Lightbox with Arrow Navigation & 'A' Approve */}
      <Modal
        open={!!previewItem}
        title={previewItem ? `${previewItem.filename} (v${previewItem.version_number || 1})` : ""}
        subtitle={
          previewItem
            ? `${previewItem.client_name} • ${previewItem.display_tag} • استخدم ← → للتنقل و A للاعتماد`
            : ""
        }
        onClose={() => setPreviewIdx(null)}
        widthClass="max-w-4xl"
      >
        {previewItem && (
          <div className="space-y-4">
            <div className="rounded-xl elevated border border-[var(--border-subtle)] min-h-[320px] max-h-[55vh] flex items-center justify-center overflow-hidden bg-black/20 relative">
              {previewSrc ? (
                <img
                  src={previewSrc}
                  alt={previewItem.filename}
                  className="max-h-[52vh] max-w-full object-contain"
                />
              ) : (
                <div className="text-xs text-[var(--text-muted)]">
                  لا تتوفر معاينة مباشرة — يمكنك فتح الملف خارجياً
                </div>
              )}
            </div>

            {previewItem.review_note && (
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs">
                <strong>ملاحظة المراجعة:</strong> {previewItem.review_note}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)]">
              <div className="flex items-center gap-2">
                <button
                  disabled={previewIdx === 0}
                  onClick={() => setPreviewIdx((i) => (i !== null ? Math.max(0, i - 1) : null))}
                  className="btn-secondary text-xs"
                >
                  <ChevronRight className="w-4 h-4" />
                  السابق
                </button>
                <span className="text-xs text-[var(--text-muted)]">
                  {(previewIdx ?? 0) + 1} / {filtered.length}
                </span>
                <button
                  disabled={previewIdx === null || previewIdx >= filtered.length - 1}
                  onClick={() =>
                    setPreviewIdx((i) =>
                      i !== null ? Math.min(filtered.length - 1, i + 1) : null
                    )
                  }
                  className="btn-secondary text-xs"
                >
                  التالي
                  <ChevronLeft className="w-4 h-4" />
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => {
                    setFeedbackTarget(previewItem);
                    setFeedbackNote(previewItem.review_note || "");
                  }}
                  className="btn-secondary text-xs text-amber-500"
                >
                  <MessageSquareWarning className="w-4 h-4" />
                  طلب تعديل / رفض
                </button>
                <button
                  onClick={() => api.openPath(previewItem.filepath).catch(() => {})}
                  className="btn-secondary text-xs"
                >
                  <ExternalLink className="w-4 h-4" />
                  فتح خارجي
                </button>
                <button
                  onClick={() => handleApproveSingle(previewItem)}
                  className="btn-success text-xs"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  اعتماد الآن (A)
                </button>
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Request Revision / Reject Modal */}
      <Modal
        open={!!feedbackTarget}
        title="مراجعة التصميم وتسجيل الملاحظات"
        subtitle={feedbackTarget?.filename}
        onClose={() => setFeedbackTarget(null)}
      >
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={() => setFeedbackStatus("revision")}
              className={`py-2.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer ${
                feedbackStatus === "revision"
                  ? "border-amber-500 bg-amber-500/15 text-amber-600 dark:text-amber-300"
                  : "border-[var(--border-subtle)]"
              }`}
            >
              <MessageSquareWarning className="w-4 h-4" />
              طلب تعديل (يرفع رقم النسخة)
            </button>
            <button
              onClick={() => setFeedbackStatus("rejected")}
              className={`py-2.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer ${
                feedbackStatus === "rejected"
                  ? "border-rose-500 bg-rose-500/15 text-rose-600 dark:text-rose-300"
                  : "border-[var(--border-subtle)]"
              }`}
            >
              <XCircle className="w-4 h-4" />
              رفض التصميم
            </button>
          </div>
          <textarea
            value={feedbackNote}
            onChange={(e) => setFeedbackNote(e.target.value)}
            rows={4}
            placeholder="اكتب ملاحظات التعديل أو سبب الرفض..."
            className="input-field w-full text-xs"
          />
          {feedbackTarget && feedbackTarget.review_history.length > 0 && (
            <div className="elevated rounded-xl p-3 space-y-1 text-[11px] max-h-28 overflow-y-auto">
              <div className="font-bold text-[var(--text-muted)]">سجل الملاحظات والنسخ:</div>
              {feedbackTarget.review_history.map((h, i) => (
                <div key={i}>{h}</div>
              ))}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button onClick={() => setFeedbackTarget(null)} className="btn-secondary text-xs">
              إلغاء
            </button>
            <button onClick={handleSaveFeedback} className="btn-primary text-xs">
              حفظ الحالة والملاحظة
            </button>
          </div>
        </div>
      </Modal>

      {/* Auto Social Variants Modal */}
      <Modal
        open={!!socialTarget}
        title="توليد مقاسات السوشيال ميديا تلقائياً"
        subtitle={socialTarget?.filename}
        onClose={() => setSocialTarget(null)}
      >
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2 text-xs">
            {[
              { id: "1:1", label: "مربع 1:1 (1080×1080)" },
              { id: "4:5", label: "عمودي 4:5 (1080×1350)" },
              { id: "9:16", label: "ستوري/ريلز 9:16 (1080×1920)" },
              { id: "16:9", label: "أفقي 16:9 (1920×1080)" },
            ].map((r) => {
              const checked = socialRatios.includes(r.id);
              return (
                <label
                  key={r.id}
                  className={`p-3 rounded-xl border flex items-center gap-2 cursor-pointer ${
                    checked
                      ? "border-[var(--accent-1)] bg-[var(--accent-ring)] font-semibold"
                      : "border-[var(--border-subtle)]"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) =>
                      setSocialRatios((prev) =>
                        e.target.checked ? [...prev, r.id] : prev.filter((x) => x !== r.id)
                      )
                    }
                    className="accent-indigo-500"
                  />
                  <span>{r.label}</span>
                </label>
              );
            })}
          </div>
          <label className="flex items-center gap-2 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={socialWatermark}
              onChange={(e) => setSocialWatermark(e.target.checked)}
              className="accent-indigo-500"
            />
            <span>إضافة شارة علامة مائية خفيفة في الزاوية (اختياري)</span>
          </label>
          <div className="flex justify-end gap-2">
            <button onClick={() => setSocialTarget(null)} className="btn-secondary text-xs">
              إلغاء
            </button>
            <button
              onClick={handleExportSocial}
              disabled={exportingSocial || socialRatios.length === 0}
              className="btn-primary text-xs"
            >
              <Crop className="w-3.5 h-3.5" />
              {exportingSocial ? "جاري التوليد..." : `توليد المقاسات (${socialRatios.length})`}
            </button>
          </div>
        </div>
      </Modal>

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
              <button onClick={() => handleSaveTag(customTagInput)} className="btn-primary">
                حفظ
              </button>
            </div>
          </div>
          <div className="flex justify-between pt-2 border-t border-[var(--border-subtle)]">
            <button
              onClick={() => handleSaveTag(null)}
              className="btn-secondary text-xs text-amber-500"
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
