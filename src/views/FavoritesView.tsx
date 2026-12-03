import React, { useEffect, useState, useCallback } from "react";
import { Star, FolderPlus, FilePlus, FolderOpen, Trash2, UploadCloud } from "lucide-react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { api } from "../api";
import type { FavoriteRecord } from "../types";
import { Modal } from "../components/Modal";
import { Pagination } from "../components/Pagination";

export const FavoritesView: React.FC<{
  onNotify: (msg: string, level?: "info" | "success" | "warning" | "error") => void;
}> = ({ onNotify }) => {
  const [items, setItems] = useState<FavoriteRecord[]>([]);
  const [page, setPage] = useState(1);
  const [dragging, setDragging] = useState(false);
  const [delTarget, setDelTarget] = useState<FavoriteRecord | null>(null);
  const [delConfirmName, setDelConfirmName] = useState("");

  const load = useCallback(async () => {
    try {
      setItems(await api.listFavorites());
    } catch (e) {
      onNotify(`فشل تحميل المفضلة: ${e}`, "error");
    }
  }, [onNotify]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    getCurrentWebview()
      .onDragDropEvent(async (event) => {
        if (event.payload.type === "over") setDragging(true);
        else if (event.payload.type === "leave") setDragging(false);
        else if (event.payload.type === "drop") {
          setDragging(false);
          let count = 0;
          for (const p of event.payload.paths) {
            try {
              await api.addFavoritePath(p);
              count++;
            } catch {}
          }
          if (count > 0) {
            onNotify(`تمت إضافة ${count} عنصر إلى المفضلة`, "success");
            load();
          }
        }
      })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      if (unlisten) unlisten();
    };
  }, [load, onNotify]);

  const addManual = async (kind: "folder" | "file") => {
    const p =
      kind === "folder"
        ? await api.pickFolder("اختر مجلداً لإضافته للمفضلة")
        : await api.pickFile("اختر ملفاً لإضافته للمفضلة");
    if (!p) return;
    try {
      await api.addFavoritePath(p);
      onNotify("تمت الإضافة إلى المفضلة", "success");
      load();
    } catch (e) {
      onNotify(`فشلت الإضافة: ${e}`, "error");
    }
  };

  const handleDelete = async (mode: "app" | "recycle" | "permanent") => {
    if (!delTarget) return;
    try {
      await api.deleteFavorite(delTarget.id, mode !== "app", mode === "permanent");
      onNotify("تم الحذف بنجاح", "success");
      setDelTarget(null);
      load();
    } catch (e) {
      onNotify(`فشل الحذف: ${e}`, "error");
    }
  };

  const pageSize = 12;
  const pageItems = items.slice((page - 1) * pageSize, page * pageSize);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Star className="w-6 h-6 text-amber-400" />
            المفضلة والوصول السريع
          </h1>
          <p className="text-sm text-[var(--text-muted)] mt-0.5">
            ثبّت الملفات والمجلدات التي تعمل عليها باستمرار لفتحها بضغطة واحدة
          </p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => addManual("file")} className="btn-secondary">
            <FilePlus className="w-4 h-4 text-blue-400" />
            + إضافة ملف
          </button>
          <button onClick={() => addManual("folder")} className="btn-primary">
            <FolderPlus className="w-4 h-4" />
            + إضافة مجلد
          </button>
        </div>
      </div>

      <div
        className={`rounded-xl border-2 border-dashed p-4 text-center text-xs flex items-center justify-center gap-2 transition-colors ${
          dragging
            ? "border-indigo-500 bg-indigo-500/15 text-indigo-300"
            : "border-[var(--border-strong)] text-[var(--text-muted)]"
        }`}
      >
        <UploadCloud className="w-4 h-4" />
        اسحب وأفلت أي ملف أو مجلد هنا لإضافته مباشرة إلى المفضلة
      </div>

      {pageItems.length === 0 ? (
        <div className="card p-12 text-center text-[var(--text-muted)]">
          لا توجد عناصر مفضلة حتى الآن
        </div>
      ) : (
        <div className="space-y-2.5">
          {pageItems.map((item) => (
            <div key={item.id} className="card p-3.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-xs px-2 py-0.5 rounded-md elevated font-semibold">
                    {item.type === "folder" ? "📁 مجلد" : "📄 ملف"}
                  </span>
                  <span className="font-semibold text-sm truncate">{item.title}</span>
                </div>
                <div className="text-xs text-[var(--text-muted)] truncate mt-1" dir="ltr">
                  {item.path}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={() => api.openPath(item.path).catch((e) => onNotify(String(e), "error"))}
                  className="btn-primary !py-1.5 !px-3 text-xs"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  فتح الآن
                </button>
                <button
                  onClick={() => setDelTarget(item)}
                  className="p-2 rounded-lg text-[var(--text-muted)] hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <Pagination page={page} pageSize={pageSize} total={items.length} onChange={setPage} />

      <Modal
        open={!!delTarget}
        title={`حذف: ${delTarget?.title ?? ""}`}
        onClose={() => {
          setDelTarget(null);
          setDelConfirmName("");
        }}
      >
        <div className="space-y-3">
          <button onClick={() => handleDelete("app")} className="btn-secondary w-full">
            إزالة من المفضلة فقط
          </button>
          <button
            onClick={() => handleDelete("recycle")}
            className="btn-secondary w-full !border-amber-500/40 text-amber-500"
          >
            نقل إلى سلة المحذوفات
          </button>
          <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2">
            <label className="block text-xs text-rose-500 font-semibold">
              للحذف النهائي من القرص، اكتب اسم العنصر للتأكيد:{" "}
              <code className="px-1.5 py-0.5 rounded elevated">{delTarget?.title}</code>
            </label>
            <input
              value={delConfirmName}
              onChange={(e) => setDelConfirmName(e.target.value)}
              className="input-field w-full text-xs"
              placeholder={delTarget?.title}
            />
            <button
              disabled={delConfirmName.trim() !== (delTarget?.title ?? "").trim()}
              onClick={() => handleDelete("permanent")}
              className="btn-danger w-full"
            >
              حذف نهائي من القرص
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
