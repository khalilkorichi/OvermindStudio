import React, { useEffect, useState } from "react";
import {
  ExternalLink,
  FolderSearch,
  FileText,
  MoveRight,
  Check,
  Sparkles,
  Image as ImageIcon,
} from "lucide-react";
import { api } from "../api";
import type { PlannedFileMove } from "../types";
import { Modal } from "./Modal";
import { getDesignTypeBadge } from "../utils/designTags";

export const FilePreviewModal: React.FC<{
  item: PlannedFileMove | null;
  foldersList: string[];
  onClose: () => void;
  onUpdateAction: (id: string, action: "COPY" | "MOVE" | "SKIP") => void;
  onMoveFolder: (ids: string[], targetFolder: string) => void;
  onRenameClean: (id: string, cleanName: string) => void;
  onNotify: (msg: string, level?: "info" | "success" | "warning" | "error") => void;
}> = ({
  item,
  foldersList,
  onClose,
  onUpdateAction,
  onMoveFolder,
  onRenameClean,
  onNotify,
}) => {
  const [previewSrc, setPreviewSrc] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [destFolder, setDestFolder] = useState("");
  const [cleanName, setCleanName] = useState("");

  useEffect(() => {
    if (!item) return;
    setDestFolder(item.target_rel_folder);
    setCleanName(item.clean_name);
    setPreviewSrc(null);

    if (item.is_image) {
      setLoading(true);
      api
        .getThumbnail(item.source_path, 960)
        .then(setPreviewSrc)
        .catch(() => setPreviewSrc(null))
        .finally(() => setLoading(false));
    }
  }, [item]);

  if (!item) return null;
  const badge = getDesignTypeBadge(item);

  return (
    <Modal
      open={!!item}
      title={item.clean_name}
      subtitle={item.source_path}
      onClose={onClose}
      widthClass="max-w-3xl"
    >
      <div className="space-y-4">
        {/* Visual Preview Stage */}
        <div className="rounded-xl elevated border border-[var(--border-subtle)] overflow-hidden flex items-center justify-center min-h-[260px] max-h-[420px] bg-black/25 relative">
          {item.is_image ? (
            loading ? (
              <div className="text-xs text-[var(--text-muted)] flex items-center gap-2">
                <ImageIcon className="w-4 h-4 animate-pulse" />
                جاري تحميل المعاينة عالية الدقة...
              </div>
            ) : previewSrc ? (
              <img
                src={previewSrc}
                alt={item.filename}
                className="max-h-[400px] max-w-full object-contain"
              />
            ) : (
              <div className="text-xs text-[var(--text-muted)]">تعذر عرض المعاينة المباشرة للصورة</div>
            )
          ) : (
            <div className="py-12 px-6 text-center space-y-3">
              <div className="w-16 h-16 rounded-2xl accent-gradient text-white mx-auto flex items-center justify-center shadow-lg">
                <FileText className="w-8 h-8" />
              </div>
              <div className="font-bold text-base uppercase tracking-wider">
                .{item.extension || "FILE"}
              </div>
              <p className="text-xs text-[var(--text-muted)]">
                ملف تصميم/مستند ({item.size_human}) — يمكنك فتحه مباشرة بالبرنامج الافتراضي على ويندوز
              </p>
              <button
                onClick={() => api.openPath(item.source_path).catch((e) => onNotify(String(e), "error"))}
                className="btn-primary !py-2 !px-4 text-xs"
              >
                <ExternalLink className="w-4 h-4" />
                فتح بالبرنامج الافتراضي
              </button>
            </div>
          )}

          {/* Top-left floating badges */}
          <div className="absolute top-3 left-3 flex items-center gap-2">
            <span
              className={`px-2.5 py-1 rounded-lg text-xs font-bold border backdrop-blur-md ${badge.bg} ${badge.text} ${badge.border}`}
            >
              {badge.label}
            </span>
            <span className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-black/60 text-white backdrop-blur-md">
              {item.size_human}
            </span>
          </div>
        </div>

        {/* AI Semantic Note */}
        {item.semantic_meaning && (
          <div className="p-3 rounded-xl bg-indigo-500/10 border border-indigo-500/25 text-xs flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-indigo-400 shrink-0" />
            <span>
              <strong>التصنيف الذكي:</strong> {item.semantic_meaning}
            </span>
          </div>
        )}

        {/* Quick Controls Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold mb-1 text-[var(--text-muted)]">
              اسم الملف بعد التنظيم
            </label>
            <div className="flex gap-1.5">
              <input
                value={cleanName}
                onChange={(e) => setCleanName(e.target.value)}
                className="input-field flex-1 text-xs"
                dir="ltr"
              />
              <button
                onClick={() => {
                  if (cleanName.trim()) {
                    onRenameClean(item.id, cleanName.trim());
                    onNotify("تم تحديث الاسم المقترح في الخطة", "success");
                  }
                }}
                className="btn-secondary !px-2.5"
                title="تأكيد الاسم"
              >
                <Check className="w-4 h-4 text-emerald-400" />
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1 text-[var(--text-muted)]">
              المجلد الوجهة في الشجرة
            </label>
            <div className="flex gap-1.5">
              <select
                value={destFolder}
                onChange={(e) => setDestFolder(e.target.value)}
                className="input-field flex-1 text-xs"
                dir="ltr"
              >
                {foldersList.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
              <button
                onClick={() => {
                  onMoveFolder([item.id], destFolder);
                  onClose();
                }}
                className="btn-primary !px-3 text-xs"
              >
                <MoveRight className="w-3.5 h-3.5" />
                نقل
              </button>
            </div>
          </div>
        </div>

        {/* Bottom Action Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[var(--border-subtle)]">
          <div className="flex items-center gap-2">
            <span className="text-xs text-[var(--text-muted)]">الإجراء:</span>
            {(["COPY", "MOVE", "SKIP"] as const).map((act) => (
              <button
                key={act}
                onClick={() => onUpdateAction(item.id, act)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                  item.action === act
                    ? act === "SKIP"
                      ? "bg-slate-600 text-white"
                      : act === "MOVE"
                      ? "bg-amber-600 text-white"
                      : "accent-gradient text-white"
                    : "elevated text-[var(--text-muted)]"
                }`}
              >
                {act}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => api.revealPath(item.source_path).catch((e) => onNotify(String(e), "error"))}
              className="btn-secondary !py-1.5 !px-3 text-xs"
            >
              <FolderSearch className="w-3.5 h-3.5" />
              إظهار في المستكشف
            </button>
            <button
              onClick={() => api.openPath(item.source_path).catch((e) => onNotify(String(e), "error"))}
              className="btn-secondary !py-1.5 !px-3 text-xs"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              فتح خارجي
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
};
