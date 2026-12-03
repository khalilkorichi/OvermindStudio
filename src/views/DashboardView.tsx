import React, { useEffect, useState, useCallback } from "react";
import {
  Users,
  ClipboardCheck,
  Star,
  Trash2,
  RefreshCw,
  Plus,
  FolderKanban,
  ArrowUpDown,
  CheckCircle2,
  Eye,
  FolderOpen,
  Clock,
} from "lucide-react";
import { api, formatBytes } from "../api";
import type { DashboardSummary, ToastAction, ViewKey } from "../types";
import { ThumbImage } from "../components/ThumbImage";

export const DashboardView: React.FC<{
  onNavigate: (view: ViewKey) => void;
  onOpenRenamer: () => void;
  onNotify: (
    msg: string,
    level?: "info" | "success" | "warning" | "error",
    action?: ToastAction
  ) => void;
}> = ({ onNavigate, onOpenRenamer, onNotify }) => {
  const [data, setData] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [approvingPath, setApprovingPath] = useState<string | null>(null);

  const load = useCallback(
    async (force = false) => {
      setLoading(true);
      try {
        const res = await api.getDashboardSummary(force);
        setData(res);
      } catch (e) {
        onNotify(`فشل تحميل لوحة التحكم: ${e}`, "error");
      } finally {
        setLoading(false);
      }
    },
    [onNotify]
  );

  useEffect(() => {
    load(false);
  }, [load]);

  const handleQuickApprove = async (filepath: string, filename: string) => {
    setApprovingPath(filepath);
    try {
      const approvedPath = await api.approveReviewFile(filepath);
      onNotify(`تم اعتماد ونقل "${filename}" إلى 03_Approved`, "success", {
        label: "تراجع",
        onClick: () => {
          api
            .undoApproveReviewFile(approvedPath, filepath)
            .then(() => {
              onNotify(`تم التراجع واستعادة "${filename}" إلى المراجعة`, "info");
              load(true);
            })
            .catch((e) => onNotify(`تعذر التراجع: ${e}`, "error"));
        },
      });
      await load(true);
    } catch (e) {
      onNotify(`فشل الاعتماد: ${e}`, "error");
    } finally {
      setApprovingPath(null);
    }
  };

  const kpis = [
    {
      label: "العملاء المسجلون",
      value: data?.clients_count ?? 0,
      icon: Users,
      accent: "from-indigo-500 to-blue-500",
      view: "clients" as ViewKey,
    },
    {
      label: "تصاميم بانتظار الاعتماد",
      value: data?.pending_reviews_count ?? 0,
      icon: ClipboardCheck,
      accent: "from-amber-500 to-orange-500",
      view: "reviews" as ViewKey,
    },
    {
      label: "العناصر المفضلة",
      value: data?.favorites_count ?? 0,
      icon: Star,
      accent: "from-emerald-500 to-teal-500",
      view: "favorites" as ViewKey,
    },
    {
      label: "حجم الملفات المؤقتة",
      value: data ? formatBytes(data.temp_total_bytes) : "0 B",
      icon: Trash2,
      accent: "from-rose-500 to-pink-500",
      view: "cleaner" as ViewKey,
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">لوحة القيادة التنفيذية</h1>
          <p className="text-sm text-[var(--text-muted)] mt-0.5">
            نظرة فورية على عملائك، التصاميم الجاهزة للاعتماد، ومساحة العمل
          </p>
        </div>
        <button onClick={() => load(true)} disabled={loading} className="btn-secondary">
          <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
          تحديث البيانات
        </button>
      </div>

      {/* KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {kpis.map((k) => {
          const Icon = k.icon;
          return (
            <button
              key={k.label}
              onClick={() => onNavigate(k.view)}
              className="card p-4 text-right hover:border-indigo-500/60 transition-all cursor-pointer group flex items-center justify-between"
            >
              <div>
                <div className="text-xs text-[var(--text-muted)] font-medium">{k.label}</div>
                {loading && !data ? (
                  <div className="skeleton h-7 w-16 mt-2" />
                ) : (
                  <div className="text-2xl font-bold mt-1.5">{k.value}</div>
                )}
              </div>
              <div
                className={`w-12 h-12 rounded-xl bg-gradient-to-br ${k.accent} text-white flex items-center justify-center shadow-lg group-hover:scale-105 transition-transform`}
              >
                <Icon className="w-6 h-6" />
              </div>
            </button>
          );
        })}
      </div>

      {/* Quick Actions */}
      <div className="card p-4">
        <div className="text-xs font-semibold text-[var(--text-muted)] mb-3">إجراءات سريعة</div>
        <div className="flex flex-wrap gap-2.5">
          <button onClick={() => onNavigate("clients")} className="btn-primary">
            <Plus className="w-4 h-4" />
            عميل جديد
          </button>
          <button onClick={() => onNavigate("reviews")} className="btn-secondary">
            <ClipboardCheck className="w-4 h-4 text-amber-400" />
            فحص المراجعات
          </button>
          <button onClick={() => onNavigate("favorites")} className="btn-secondary">
            <Star className="w-4 h-4 text-emerald-400" />
            فتح المفضلة
          </button>
          <button onClick={() => onNavigate("cleaner")} className="btn-secondary">
            <Trash2 className="w-4 h-4 text-rose-400" />
            فحص المؤقتات
          </button>
          <button onClick={() => onNavigate("templates")} className="btn-secondary">
            <FolderKanban className="w-4 h-4 text-indigo-400" />
            منشئ القوالب
          </button>
          <button onClick={onOpenRenamer} className="btn-secondary">
            <ArrowUpDown className="w-4 h-4 text-cyan-400" />
            ترقيم المجلدات زمنياً
          </button>
        </div>
      </div>

      {/* Dual Column Panels */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Pending Reviews */}
        <div className="card p-5 flex flex-col">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-bold text-base flex items-center gap-2">
              <ClipboardCheck className="w-5 h-5 text-amber-400" />
              أحدث التصاميم بانتظار الاعتماد
            </h2>
            <button
              onClick={() => onNavigate("reviews")}
              className="text-xs text-indigo-400 hover:underline cursor-pointer"
            >
              عرض الكل
            </button>
          </div>

          {!data || data.pending_reviews.length === 0 ? (
            <div className="py-10 text-center text-sm text-[var(--text-muted)]">
              لا توجد تصاميم معلقة في مجلدات <code className="px-1.5 py-0.5 rounded elevated">02_In_Review</code>
            </div>
          ) : (
            <div className="space-y-2.5">
              {data.pending_reviews.map((item) => (
                <div
                  key={item.id}
                  className="elevated rounded-xl p-3 flex items-center gap-3"
                >
                  <ThumbImage
                    filepath={item.filepath}
                    isImage={item.is_image}
                    extension={item.extension}
                    sizeClass="w-11 h-11"
                    maxSize={96}
                  />
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-semibold truncate">{item.filename}</div>
                    <div className="text-xs text-[var(--text-muted)] flex items-center gap-2 mt-0.5">
                      <span>{item.client_name}</span>
                      <span>•</span>
                      <span
                        className="px-1.5 py-0.5 rounded text-[10px] font-semibold text-white"
                        style={{ backgroundColor: item.display_tag_color }}
                      >
                        {item.display_tag}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      onClick={() => api.openPath(item.filepath).catch((e) => onNotify(String(e), "error"))}
                      className="btn-secondary !px-2.5 !py-1.5"
                      title="معاينة"
                    >
                      <Eye className="w-4 h-4" />
                    </button>
                    <button
                      disabled={approvingPath === item.filepath}
                      onClick={() => handleQuickApprove(item.filepath, item.filename)}
                      className="btn-success !px-2.5 !py-1.5 text-xs"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      اعتماد
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Recent Activities */}
        <div className="card p-5 flex flex-col">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-bold text-base flex items-center gap-2">
              <Clock className="w-5 h-5 text-indigo-400" />
              النشاط الأخير
            </h2>
            <button
              onClick={() => onNavigate("recents")}
              className="text-xs text-indigo-400 hover:underline cursor-pointer"
            >
              السجل الكامل
            </button>
          </div>

          {!data || data.recents.length === 0 ? (
            <div className="py-10 text-center text-sm text-[var(--text-muted)]">
              لم يتم تسجيل أي نشاط بعد. ابدأ بإضافة عميل أو توليد قالب.
            </div>
          ) : (
            <div className="space-y-2">
              {data.recents.map((rec, idx) => (
                <div
                  key={`${rec.path}-${idx}`}
                  className="elevated rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium truncate">{rec.title}</div>
                    <div className="text-[11px] text-[var(--text-muted)] truncate mt-0.5" dir="ltr">
                      {rec.path}
                    </div>
                  </div>
                  <button
                    onClick={() => api.openPath(rec.path).catch((e) => onNotify(String(e), "error"))}
                    className="btn-secondary !px-2.5 !py-1.5 text-xs shrink-0"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    فتح
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
