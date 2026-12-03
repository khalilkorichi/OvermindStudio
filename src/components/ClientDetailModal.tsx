import React, { useEffect, useState } from "react";
import {
  FolderOpen,
  Calendar,
  Palette,
  PackageCheck,
  FileText,
  Copy,
  RefreshCw,
  ClipboardCheck,
  CheckCircle2,
  Files,
} from "lucide-react";
import { api } from "../api";
import type { ClientDetails, ClientRecord, ToastAction } from "../types";
import { Modal } from "./Modal";
import { ThumbImage } from "./ThumbImage";

export const ClientDetailModal: React.FC<{
  client: ClientRecord | null;
  onClose: () => void;
  onNotify: (
    msg: string,
    level?: "info" | "success" | "warning" | "error",
    action?: ToastAction
  ) => void;
}> = ({ client, onClose, onNotify }) => {
  const [details, setDetails] = useState<ClientDetails | null>(null);
  const [loading, setLoading] = useState(false);
  const [exportingZip, setExportingZip] = useState(false);

  useEffect(() => {
    if (!client) {
      setDetails(null);
      return;
    }
    setLoading(true);
    api
      .getClientDetails(client.id)
      .then(setDetails)
      .catch((e) => onNotify(`فشل تحميل تفاصيل العميل: ${e}`, "error"))
      .finally(() => setLoading(false));
  }, [client, onNotify]);

  if (!client) return null;

  const handleExportZip = async () => {
    setExportingZip(true);
    try {
      const res = await api.exportClientDeliveryZip({
        clientRoot: client.root_path,
        clientCode: client.code,
        clientName: client.name,
      });
      onNotify(
        `تم تصدير حزمة التسليم (${res.files_count} ملف • ${res.size_human})`,
        "success",
        {
          label: "إظهار الملف",
          onClick: () => api.revealPath(res.zip_path).catch(() => {}),
        }
      );
    } catch (e) {
      onNotify(`${e}`, "warning");
    } finally {
      setExportingZip(false);
    }
  };

  return (
    <Modal
      open={!!client}
      title={client.name}
      subtitle={client.root_path}
      onClose={onClose}
      widthClass="max-w-4xl"
    >
      {loading || !details ? (
        <div className="space-y-3 py-6">
          <div className="grid grid-cols-4 gap-3">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="skeleton h-16" />
            ))}
          </div>
          <div className="skeleton h-32" />
          <div className="skeleton h-40" />
        </div>
      ) : (
        <div className="space-y-5">
          {/* Top Stats & Actions */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="elevated rounded-xl p-3">
              <div className="text-[var(--text-muted)] flex items-center gap-1.5">
                <Files className="w-3.5 h-3.5 text-indigo-400" />
                إجمالي الملفات
              </div>
              <div className="text-lg font-bold mt-1">
                {details.total_files}{" "}
                <span className="text-[11px] font-normal text-[var(--text-muted)]">
                  ({details.total_size_human})
                </span>
              </div>
            </div>
            <div className="elevated rounded-xl p-3">
              <div className="text-[var(--text-muted)] flex items-center gap-1.5">
                <ClipboardCheck className="w-3.5 h-3.5 text-amber-400" />
                بانتظار الاعتماد
              </div>
              <div className="text-lg font-bold mt-1 text-amber-500">
                {details.pending_reviews_count}
              </div>
            </div>
            <div className="elevated rounded-xl p-3">
              <div className="text-[var(--text-muted)] flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                تصاميم معتمدة
              </div>
              <div className="text-lg font-bold mt-1 text-emerald-500">
                {details.approved_count}
              </div>
            </div>
            <div className="elevated rounded-xl p-3 flex flex-col justify-between gap-1.5">
              <button
                onClick={handleExportZip}
                disabled={exportingZip || details.approved_count === 0}
                className="btn-success !py-1.5 !px-2.5 text-xs w-full"
              >
                <PackageCheck className="w-3.5 h-3.5" />
                {exportingZip ? "جاري الضغط..." : "تصدير حزمة ZIP"}
              </button>
              <button
                onClick={() => api.openPath(client.root_path).catch(() => {})}
                className="btn-secondary !py-1 !px-2 text-[11px] w-full"
              >
                <FolderOpen className="w-3 h-3" />
                فتح المجلد
              </button>
            </div>
          </div>

          {/* Brand Identity Card */}
          <div className="card p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm flex items-center gap-2">
                <Palette className="w-4 h-4 text-purple-400" />
                بطاقة الهوية البصرية (_Brand_Assets)
              </h3>
              <button
                onClick={() =>
                  api
                    .ensureClientBrandAssets(client.id, client.root_path)
                    .catch((e) => onNotify(String(e), "error"))
                }
                className="btn-secondary !py-1 !px-2.5 text-xs"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                فتح مجلد الهوية
              </button>
            </div>

            {!details.brand.exists ? (
              <p className="text-xs text-[var(--text-muted)]">
                لم يتم إنشاء مجلد <code>_Brand_Assets</code> لهذا العميل بعد.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                {/* Logos */}
                <div className="elevated rounded-xl p-3 space-y-2">
                  <div className="font-semibold text-[var(--text-muted)]">
                    الشعارات ({details.brand.logos.length})
                  </div>
                  {details.brand.logos.length === 0 ? (
                    <div className="text-[11px] text-[var(--text-muted)]">لا توجد شعارات</div>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {details.brand.logos.slice(0, 6).map((lp) => {
                        const ext = lp.split(".").pop()?.toLowerCase() ?? "";
                        return (
                          <button
                            key={lp}
                            onClick={() => api.openPath(lp).catch(() => {})}
                            className="cursor-pointer hover:scale-105 transition-transform"
                            title={lp}
                          >
                            <ThumbImage
                              filepath={lp}
                              isImage={["png", "jpg", "jpeg", "webp"].includes(ext)}
                              extension={ext}
                              sizeClass="w-12 h-12"
                              maxSize={96}
                            />
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Colors */}
                <div className="elevated rounded-xl p-3 space-y-2">
                  <div className="font-semibold text-[var(--text-muted)]">
                    ألوان الهوية ({details.brand.colors.length})
                  </div>
                  {details.brand.colors.length === 0 ? (
                    <div className="text-[11px] text-[var(--text-muted)]">
                      ضع ملف txt/md/css يحتوي أكواد Hex (#RRGGBB) داخل 03_Colors_Guidelines
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {details.brand.colors.map((hex) => (
                        <button
                          key={hex}
                          onClick={() => {
                            navigator.clipboard?.writeText(hex);
                            onNotify(`تم نسخ اللون ${hex}`, "info");
                          }}
                          className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-[var(--bg-card)] border border-[var(--border-subtle)] cursor-pointer hover:border-[var(--accent-1)]"
                          title="نسخ كود اللون"
                        >
                          <span
                            className="w-3.5 h-3.5 rounded-full border border-black/20"
                            style={{ backgroundColor: hex }}
                          />
                          <span className="font-mono text-[10px]">{hex}</span>
                          <Copy className="w-2.5 h-2.5 opacity-60" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Fonts */}
                <div className="elevated rounded-xl p-3 space-y-2">
                  <div className="font-semibold text-[var(--text-muted)]">
                    الخطوط ({details.brand.fonts.length})
                  </div>
                  {details.brand.fonts.length === 0 ? (
                    <div className="text-[11px] text-[var(--text-muted)]">لا توجد خطوط مسجلة</div>
                  ) : (
                    <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                      {details.brand.fonts.map((fn) => (
                        <span
                          key={fn}
                          className="px-2 py-0.5 rounded-md bg-[var(--bg-card)] border border-[var(--border-subtle)] text-[11px]"
                        >
                          {fn}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Years & Months Tree + Recent Files */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="card p-4 space-y-2.5">
              <h3 className="font-bold text-sm flex items-center gap-2">
                <Calendar className="w-4 h-4 text-emerald-400" />
                شجرة السنوات والأشهر
              </h3>
              {details.years_months.length === 0 ? (
                <div className="text-xs text-[var(--text-muted)] py-4 text-center">
                  لا توجد مجلدات سنوات/أشهر حتى الآن
                </div>
              ) : (
                <div className="space-y-2 max-h-56 overflow-y-auto">
                  {details.years_months.map((ym) => (
                    <div key={ym.year} className="elevated rounded-xl p-2.5 space-y-1.5">
                      <div className="font-bold text-xs text-[var(--accent-1)]">
                        📅 سنة {ym.year}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {ym.months.map((m) => (
                          <button
                            key={m}
                            onClick={() =>
                              api
                                .openPath(`${client.root_path}\\${ym.year}\\${m}`)
                                .catch((e) => onNotify(String(e), "error"))
                            }
                            className="px-2 py-1 rounded-lg bg-[var(--bg-card)] border border-[var(--border-subtle)] text-[11px] hover:border-[var(--accent-1)] cursor-pointer"
                            dir="ltr"
                          >
                            📁 {m}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="card p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-sm flex items-center gap-2">
                  <FileText className="w-4 h-4 text-blue-400" />
                  أحدث ملفات العميل
                </h3>
                <button
                  onClick={() => {
                    setLoading(true);
                    api
                      .getClientDetails(client.id)
                      .then(setDetails)
                      .finally(() => setLoading(false));
                  }}
                  aria-label="تحديث التفاصيل"
                  className="btn-secondary !p-1.5"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              </div>
              {details.recent_files.length === 0 ? (
                <div className="text-xs text-[var(--text-muted)] py-4 text-center">
                  لا توجد ملفات بعد
                </div>
              ) : (
                <div className="space-y-1.5 max-h-56 overflow-y-auto">
                  {details.recent_files.map((rf) => (
                    <button
                      key={rf.filepath}
                      onClick={() => api.openPath(rf.filepath).catch(() => {})}
                      className="w-full elevated rounded-lg px-2.5 py-2 flex items-center gap-2.5 text-right hover:border-[var(--accent-1)] border border-transparent cursor-pointer"
                    >
                      <ThumbImage
                        filepath={rf.filepath}
                        isImage={rf.is_image}
                        extension={rf.extension}
                        sizeClass="w-8 h-8"
                        maxSize={64}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold truncate">{rf.filename}</div>
                        <div className="text-[10px] text-[var(--text-muted)] truncate" dir="ltr">
                          {rf.relative_path} • {rf.size_human}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
};
