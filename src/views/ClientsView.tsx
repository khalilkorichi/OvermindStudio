import React, { useEffect, useState, useMemo, useCallback } from "react";
import {
  Search,
  Plus,
  ArrowUpDown,
  ArrowUpNarrowWide,
  ArrowDownWideNarrow,
  FolderOpen,
  FolderPlus,
  CalendarPlus,
  Sparkles,
  Palette,
  Trash2,
  UploadCloud,
  LayoutGrid,
  List,
  Star,
  Copy,
  X,
  Users,
  Clock,
  Info,
} from "lucide-react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { api, ARABIC_MONTHS } from "../api";
import type { ClientRecord, ToastAction } from "../types";
import { Modal } from "../components/Modal";
import { Pagination } from "../components/Pagination";
import { ThumbImage } from "../components/ThumbImage";
import { ClientDetailModal } from "../components/ClientDetailModal";

type SortBy = "name" | "created_at" | "last_accessed" | "code";
type SortDir = "asc" | "desc";
type ViewLayout = "grid" | "list";

function formatShortDate(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("ar-EG", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export const ClientsView: React.FC<{
  onOpenRenamer: () => void;
  onNotify: (
    msg: string,
    level?: "info" | "success" | "warning" | "error",
    action?: ToastAction
  ) => void;
  openNewSignal?: number;
}> = ({ onOpenRenamer, onNotify, openNewSignal = 0 }) => {
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [query, setQuery] = useState("");
  const [sortBy, setSortBy] = useState<SortBy>(
    () => (localStorage.getItem("clients_sort_by") as SortBy) || "last_accessed"
  );
  const [sortDir, setSortDir] = useState<SortDir>(
    () => (localStorage.getItem("clients_sort_dir") as SortDir) || "desc"
  );
  const [layout, setLayout] = useState<ViewLayout>(
    () => (localStorage.getItem("clients_layout") as ViewLayout) || "grid"
  );
  const [pageSize, setPageSize] = useState<number>(
    () => Number(localStorage.getItem("clients_page_size")) || 12
  );
  const [page, setPage] = useState(1);
  const [isDragging, setIsDragging] = useState(false);

  // Modals
  const [addOpen, setAddOpen] = useState(false);
  const [baseDir, setBaseDir] = useState("");
  const [newName, setNewName] = useState("");
  const [newCode, setNewCode] = useState("");
  const [newLogo, setNewLogo] = useState("");
  const [createBrand, setCreateBrand] = useState(true);

  const [monthTarget, setMonthTarget] = useState<ClientRecord | null>(null);
  const [selYear, setSelYear] = useState(new Date().getFullYear());
  const [selMonth, setSelMonth] = useState(new Date().getMonth() + 1);

  const [projTarget, setProjTarget] = useState<ClientRecord | null>(null);
  const [projName, setProjName] = useState("");

  const [deleteTarget, setDeleteTarget] = useState<ClientRecord | null>(null);
  const [deleteConfirmName, setDeleteConfirmName] = useState("");
  const [detailTarget, setDetailTarget] = useState<ClientRecord | null>(null);

  useEffect(() => {
    if (openNewSignal > 0) setAddOpen(true);
  }, [openNewSignal]);

  // Persist user sort/layout preferences
  useEffect(() => {
    localStorage.setItem("clients_sort_by", sortBy);
    localStorage.setItem("clients_sort_dir", sortDir);
    localStorage.setItem("clients_layout", layout);
    localStorage.setItem("clients_page_size", String(pageSize));
  }, [sortBy, sortDir, layout, pageSize]);

  const loadClients = useCallback(async () => {
    try {
      const list = await api.listClients();
      setClients(list);
      const settings = await api.getSettings();
      if (settings.master_clients_path && !baseDir) {
        setBaseDir(settings.master_clients_path);
      }
    } catch (e) {
      onNotify(`فشل تحميل العملاء: ${e}`, "error");
    }
  }, [baseDir, onNotify]);

  useEffect(() => {
    loadClients();
  }, [loadClients]);

  // Native Windows Drag-and-Drop listener via Tauri v2
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    getCurrentWebview()
      .onDragDropEvent(async (event) => {
        if (event.payload.type === "over") {
          setIsDragging(true);
        } else if (event.payload.type === "leave") {
          setIsDragging(false);
        } else if (event.payload.type === "drop") {
          setIsDragging(false);
          const paths = event.payload.paths;
          let added = 0;
          for (const p of paths) {
            try {
              await api.registerExistingClientFolder(p);
              added++;
            } catch (e) {
              onNotify(`${p}: ${e}`, "warning");
            }
          }
          if (added > 0) {
            onNotify(`تم تسجيل ${added} عميل بنجاح عبر السحب والإفلات`, "success");
            loadClients();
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
  }, [loadClients, onNotify]);

  // Filter + Natural Sort
  const filteredAndSorted = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? clients.filter(
          (c) =>
            c.name.toLowerCase().includes(q) ||
            c.code.toLowerCase().includes(q) ||
            c.root_path.toLowerCase().includes(q)
        )
      : [...clients];

    const factor = sortDir === "asc" ? 1 : -1;
    list.sort((a, b) => {
      let cmp = 0;
      if (sortBy === "name") {
        cmp = a.name.localeCompare(b.name, ["ar", "en"], {
          numeric: true,
          sensitivity: "base",
        });
      } else if (sortBy === "code") {
        cmp = (a.code || "").localeCompare(b.code || "", ["ar", "en"], {
          numeric: true,
          sensitivity: "base",
        });
      } else if (sortBy === "created_at") {
        cmp = new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
      } else {
        cmp = new Date(a.last_accessed).getTime() - new Date(b.last_accessed).getTime();
      }
      if (cmp === 0) {
        cmp = a.name.localeCompare(b.name, ["ar", "en"], { numeric: true });
      }
      return cmp * factor;
    });

    return list;
  }, [clients, query, sortBy, sortDir]);

  const effectivePageSize = pageSize === 0 ? Math.max(1, filteredAndSorted.length) : pageSize;
  const pageItems = filteredAndSorted.slice(
    (page - 1) * effectivePageSize,
    page * effectivePageSize
  );

  const handleSortSelect = (nextBy: SortBy) => {
    setSortBy(nextBy);
    // Smart sensible default direction when switching sort field
    if (nextBy === "name" || nextBy === "code") {
      setSortDir("asc");
    } else {
      setSortDir("desc");
    }
    setPage(1);
  };

  const handleRegisterExistingFolder = async () => {
    const dir = await api.pickFolder("اختر مجلد عميل موجود لإضافته للبرنامج");
    if (!dir) return;
    try {
      const c = await api.registerExistingClientFolder(dir);
      onNotify(`تم ربط العميل "${c.name}" بنجاح`, "success");
      loadClients();
    } catch (e) {
      onNotify(`${e}`, "warning");
    }
  };

  const handleAddClient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!baseDir.trim() || !newName.trim()) {
      onNotify("يرجى تحديد المجلد الأساسي واسم العميل", "warning");
      return;
    }
    try {
      await api.createClient({
        baseDir,
        name: newName,
        code: newCode,
        logoPath: newLogo,
        createBrand,
      });
      onNotify(`تم إنشاء العميل "${newName}" بنجاح`, "success");
      setAddOpen(false);
      setNewName("");
      setNewCode("");
      setNewLogo("");
      loadClients();
    } catch (err) {
      onNotify(`فشل إنشاء العميل: ${err}`, "error");
    }
  };

  const handleOpenClient = async (c: ClientRecord) => {
    try {
      await api.openClientFolder(c.id, c.name, c.root_path);
      loadClients();
    } catch (e) {
      onNotify(String(e), "error");
    }
  };

  const handlePinFavorite = async (c: ClientRecord) => {
    try {
      await api.addFavoritePath(c.root_path, c.name);
      onNotify(`تم تثبيت "${c.name}" في المفضلة ⭐`, "success");
    } catch (e) {
      onNotify(String(e), "error");
    }
  };

  const handleCopyPath = async (path: string) => {
    try {
      await navigator.clipboard.writeText(path);
      onNotify("تم نسخ مسار المجلد إلى الحافظة", "info");
    } catch {
      onNotify("تعذر نسخ المسار", "warning");
    }
  };

  const handleCreateMonth = async () => {
    if (!monthTarget) return;
    try {
      const path = await api.createClientMonth({
        clientId: monthTarget.id,
        clientRoot: monthTarget.root_path,
        clientName: monthTarget.name,
        year: selYear,
        month: selMonth,
      });
      onNotify(`تم إنشاء هيكلة الشهر بنجاح`, "success");
      setMonthTarget(null);
      loadClients();
      await api.openPath(path).catch(() => {});
    } catch (e) {
      onNotify(`فشل إنشاء الشهر: ${e}`, "error");
    }
  };

  const handleCreateProject = async () => {
    if (!projTarget || !projName.trim()) {
      onNotify("يرجى إدخال اسم المشروع / البوست", "warning");
      return;
    }
    try {
      const path = await api.createClientProject({
        clientId: projTarget.id,
        clientRoot: projTarget.root_path,
        clientName: projTarget.name,
        year: selYear,
        month: selMonth,
        projectName: projName,
      });
      onNotify(`تم إنشاء مشروع "${projName}" بنجاح`, "success");
      setProjTarget(null);
      setProjName("");
      loadClients();
      await api.openPath(path).catch(() => {});
    } catch (e) {
      onNotify(`فشل إنشاء المشروع: ${e}`, "error");
    }
  };

  const handleDelete = async (mode: "app" | "recycle" | "permanent") => {
    if (!deleteTarget) return;
    try {
      await api.deleteClient(deleteTarget.id, mode !== "app", mode === "permanent");
      onNotify(`تم حذف العميل "${deleteTarget.name}"`, "success");
      setDeleteTarget(null);
      loadClients();
    } catch (e) {
      onNotify(`فشل الحذف: ${e}`, "error");
    }
  };

  const years = [
    new Date().getFullYear() - 2,
    new Date().getFullYear() - 1,
    new Date().getFullYear(),
    new Date().getFullYear() + 1,
    new Date().getFullYear() + 2,
  ];

  const sortLabel =
    sortBy === "name"
      ? sortDir === "asc"
        ? "أ ← ي"
        : "ي ← أ"
      : sortBy === "code"
      ? sortDir === "asc"
        ? "تصاعدي"
        : "تنازلي"
      : sortDir === "desc"
      ? "الأحدث أولاً"
      : "الأقدم أولاً";

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-bold flex items-center gap-2">
              <Users className="w-6 h-6 text-[var(--accent-1)]" />
              مركز ملفات العملاء
            </h1>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-bold elevated text-[var(--text-secondary)]">
              {clients.length} عميل
            </span>
          </div>
          <p className="text-sm text-[var(--text-muted)] mt-0.5">
            إدارة، فرز، وتنظيم مجلدات عملائك وإنشاء الأشهر والمشاريع والهوية البصرية بسهولة
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button onClick={onOpenRenamer} className="btn-secondary">
            <ArrowUpDown className="w-4 h-4 text-cyan-400" />
            ترقيم زمني
          </button>
          <button onClick={handleRegisterExistingFolder} className="btn-secondary">
            <FolderPlus className="w-4 h-4 text-emerald-400" />
            ربط مجلد موجود
          </button>
          <button onClick={() => setAddOpen(true)} className="btn-primary">
            <Plus className="w-4 h-4" />
            عميل جديد
          </button>
        </div>
      </div>

      {/* Unified Search, Sort, Filter & View Mode Toolbar */}
      <div className="card p-3.5 space-y-3">
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Search Input */}
          <div className="relative flex-1 min-w-[230px] flex items-center">
            <Search className="w-4 h-4 text-[var(--text-muted)] absolute right-3.5 pointer-events-none" />
            <input
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
              placeholder="ابحث باسم العميل، الرمز، أو المسار..."
              className="input-field w-full !pr-10 !pl-9"
            />
            {query && (
              <button
                onClick={() => {
                  setQuery("");
                  setPage(1);
                }}
                className="absolute left-2.5 p-1 rounded hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] cursor-pointer"
                title="مسح البحث"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Sort Field Select */}
          <div className="flex items-center gap-1.5">
            <select
              value={sortBy}
              onChange={(e) => handleSortSelect(e.target.value as SortBy)}
              className="input-field !py-2 text-xs font-semibold"
              title="ترتيب العملاء حسب"
            >
              <option value="last_accessed">الفرز: الأحدث نشاطاً</option>
              <option value="created_at">الفرز: تاريخ الإضافة</option>
              <option value="name">الفرز: الاسم (أبجدي ورقمي)</option>
              <option value="code">الفرز: رمز العميل</option>
            </select>

            {/* Asc / Desc Toggle */}
            <button
              onClick={() => {
                setSortDir((d) => (d === "asc" ? "desc" : "asc"));
                setPage(1);
              }}
              className="btn-secondary !py-2 !px-3 text-xs shrink-0"
              title="عكس اتجاه الفرز"
            >
              {sortDir === "asc" ? (
                <ArrowUpNarrowWide className="w-4 h-4 text-[var(--accent-1)]" />
              ) : (
                <ArrowDownWideNarrow className="w-4 h-4 text-[var(--accent-1)]" />
              )}
              <span>{sortLabel}</span>
            </button>
          </div>

          {/* Page Size */}
          <select
            value={pageSize}
            onChange={(e) => {
              setPageSize(Number(e.target.value));
              setPage(1);
            }}
            className="input-field !py-2 text-xs"
            title="عدد العملاء في الصفحة"
          >
            <option value={12}>12 / صفحة</option>
            <option value={24}>24 / صفحة</option>
            <option value={50}>50 / صفحة</option>
            <option value={0}>عرض الكل</option>
          </select>

          {/* Grid / List View Switcher */}
          <div className="flex rounded-xl overflow-hidden border border-[var(--border-subtle)] p-0.5 elevated">
            <button
              onClick={() => setLayout("grid")}
              className={`p-1.5 rounded-lg cursor-pointer transition-colors ${
                layout === "grid"
                  ? "accent-gradient text-white"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
              title="عرض البطاقات (Grid)"
            >
              <LayoutGrid className="w-4 h-4" />
            </button>
            <button
              onClick={() => setLayout("list")}
              className={`p-1.5 rounded-lg cursor-pointer transition-colors ${
                layout === "list"
                  ? "accent-gradient text-white"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
              title="عرض القائمة المدمجة (List)"
            >
              <List className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Quick Sort Shortcuts + Drag-and-Drop Status Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)] text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[var(--text-muted)] ml-1">فرز سريع:</span>
            {[
              { label: "أ ← ي", by: "name" as SortBy, dir: "asc" as SortDir },
              { label: "ي ← أ", by: "name" as SortBy, dir: "desc" as SortDir },
              { label: "الأحدث ← الأقدم", by: "created_at" as SortBy, dir: "desc" as SortDir },
              { label: "الأقدم ← الأحدث", by: "created_at" as SortBy, dir: "asc" as SortDir },
              { label: "الأكثر نشاطاً مؤخراً", by: "last_accessed" as SortBy, dir: "desc" as SortDir },
            ].map((pill) => {
              const active = sortBy === pill.by && sortDir === pill.dir;
              return (
                <button
                  key={pill.label}
                  onClick={() => {
                    setSortBy(pill.by);
                    setSortDir(pill.dir);
                    setPage(1);
                  }}
                  className={`px-2.5 py-1 rounded-lg font-medium cursor-pointer transition-all ${
                    active
                      ? "accent-gradient text-white shadow-sm"
                      : "elevated text-[var(--text-secondary)] hover:border-[var(--accent-1)]"
                  }`}
                >
                  {pill.label}
                </button>
              );
            })}
          </div>

          <div
            className={`px-3 py-1 rounded-lg border border-dashed flex items-center gap-1.5 transition-colors ${
              isDragging
                ? "border-[var(--accent-1)] bg-[var(--accent-ring)] text-[var(--text-primary)] font-semibold"
                : "border-[var(--border-strong)] text-[var(--text-muted)]"
            }`}
          >
            <UploadCloud className="w-3.5 h-3.5 shrink-0" />
            <span>
              {isDragging
                ? "أفلت المجلدات الآن لتسجيلها كعملاء!"
                : "اسحب وأفلت مجلد عميل هنا للتسجيل الفوري"}
            </span>
          </div>
        </div>
      </div>

      {/* Empty State */}
      {pageItems.length === 0 ? (
        <div className="card p-14 text-center space-y-3">
          <Users className="w-10 h-10 mx-auto text-[var(--text-muted)] opacity-60" />
          <p className="text-[var(--text-muted)] text-sm">
            {query ? "لا توجد نتائج مطابقة للبحث الحالي" : "لا يوجد عملاء مسجلون بعد"}
          </p>
          {!query && (
            <div className="flex justify-center gap-2 pt-1">
              <button onClick={() => setAddOpen(true)} className="btn-primary">
                <Plus className="w-4 h-4" />
                إنشاء أول عميل
              </button>
              <button onClick={handleRegisterExistingFolder} className="btn-secondary">
                <FolderPlus className="w-4 h-4" />
                ربط مجلد موجود
              </button>
            </div>
          )}
        </div>
      ) : layout === "grid" ? (
        /* Grid Card Layout */
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {pageItems.map((c) => (
            <div
              key={c.id}
              className="card p-4 flex flex-col gap-3.5 hover:border-[var(--accent-1)]/60 transition-all group"
            >
              <div className="flex items-start gap-3.5">
                {c.logo_path ? (
                  <ThumbImage
                    filepath={c.logo_path}
                    isImage={true}
                    sizeClass="w-12 h-12"
                    maxSize={96}
                  />
                ) : (
                  <div className="w-12 h-12 rounded-xl accent-gradient text-white flex items-center justify-center font-bold text-sm shrink-0 shadow-sm">
                    {(c.code || c.name).slice(0, 2).toUpperCase()}
                  </div>
                )}

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <h3 className="font-bold text-base truncate">{c.name}</h3>
                    {c.code && (
                      <span className="px-2 py-0.5 rounded-md text-[11px] font-bold elevated text-[var(--accent-1)] shrink-0">
                        {c.code}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 mt-0.5">
                    <p
                      className="text-xs text-[var(--text-muted)] truncate flex-1"
                      dir="ltr"
                      title={c.root_path}
                    >
                      {c.root_path}
                    </p>
                    <button
                      onClick={() => handleCopyPath(c.root_path)}
                      className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                      title="نسخ المسار"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="flex items-center gap-3 mt-1.5 text-[11px] text-[var(--text-muted)]">
                    <span className="flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      أُضيف: {formatShortDate(c.created_at)}
                    </span>
                    {c.last_accessed && c.last_accessed !== c.created_at && (
                      <span>• آخر نشاط: {formatShortDate(c.last_accessed)}</span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    onClick={() => handlePinFavorite(c)}
                    className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-amber-400 hover:bg-amber-500/10 cursor-pointer"
                    title="تثبيت في المفضلة"
                  >
                    <Star className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => setDeleteTarget(c)}
                    className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                    title="حذف العميل"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap gap-2 pt-2.5 border-t border-[var(--border-subtle)]">
                <button
                  onClick={() => handleOpenClient(c)}
                  className="btn-primary !py-1.5 !px-3.5 text-xs"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  فتح المجلد
                </button>
                <button
                  onClick={() => setDetailTarget(c)}
                  className="btn-secondary !py-1.5 !px-3 text-xs"
                >
                  <Info className="w-3.5 h-3.5 text-indigo-400" />
                  التفاصيل والهوية
                </button>
                <button
                  onClick={() => setMonthTarget(c)}
                  className="btn-secondary !py-1.5 !px-3 text-xs"
                >
                  <CalendarPlus className="w-3.5 h-3.5 text-emerald-400" />
                  + شهر
                </button>
                <button
                  onClick={() => setProjTarget(c)}
                  className="btn-secondary !py-1.5 !px-3 text-xs"
                >
                  <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                  + بوست / مشروع
                </button>
                <button
                  onClick={() =>
                    api
                      .ensureClientBrandAssets(c.id, c.root_path)
                      .then(() => {
                        onNotify("تم فتح مجلد الهوية البصرية", "success");
                        loadClients();
                      })
                      .catch((e) => onNotify(String(e), "error"))
                  }
                  className="btn-secondary !py-1.5 !px-3 text-xs"
                >
                  <Palette className="w-3.5 h-3.5 text-purple-400" />
                  الهوية البصرية
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : (
        /* Compact List Layout */
        <div className="card overflow-hidden divide-y divide-[var(--border-subtle)]">
          {pageItems.map((c) => (
            <div
              key={c.id}
              className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 hover:bg-[var(--bg-elevated)]/50 transition-colors"
            >
              <div className="flex items-center gap-3 min-w-0 flex-1">
                {c.logo_path ? (
                  <ThumbImage
                    filepath={c.logo_path}
                    isImage={true}
                    sizeClass="w-9 h-9"
                    maxSize={72}
                  />
                ) : (
                  <div className="w-9 h-9 rounded-lg accent-gradient text-white flex items-center justify-center font-bold text-xs shrink-0">
                    {(c.code || c.name).slice(0, 2).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-sm truncate">{c.name}</span>
                    {c.code && (
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-bold elevated text-[var(--accent-1)]">
                        {c.code}
                      </span>
                    )}
                    <span className="text-[11px] text-[var(--text-muted)] hidden sm:inline">
                      • {formatShortDate(c.created_at)}
                    </span>
                  </div>
                  <div className="text-xs text-[var(--text-muted)] truncate" dir="ltr">
                    {c.root_path}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  onClick={() => handleOpenClient(c)}
                  className="btn-primary !py-1.5 !px-3 text-xs"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  فتح
                </button>
                <button
                  onClick={() => setDetailTarget(c)}
                  className="btn-secondary !py-1.5 !px-2.5 text-xs"
                  title="تفاصيل العميل والهوية البصرية"
                >
                  <Info className="w-3.5 h-3.5 text-indigo-400" />
                  التفاصيل
                </button>
                <button
                  onClick={() => setMonthTarget(c)}
                  className="btn-secondary !py-1.5 !px-2.5 text-xs"
                  title="إنشاء شهر جديد"
                >
                  <CalendarPlus className="w-3.5 h-3.5 text-emerald-400" />
                  شهر
                </button>
                <button
                  onClick={() => setProjTarget(c)}
                  className="btn-secondary !py-1.5 !px-2.5 text-xs"
                  title="إنشاء بوست أو مشروع"
                >
                  <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                  بوست
                </button>
                <button
                  onClick={() =>
                    api
                      .ensureClientBrandAssets(c.id, c.root_path)
                      .then(() => {
                        onNotify("تم فتح مجلد الهوية البصرية", "success");
                        loadClients();
                      })
                      .catch((e) => onNotify(String(e), "error"))
                  }
                  className="btn-secondary !p-1.5"
                  title="الهوية البصرية"
                >
                  <Palette className="w-3.5 h-3.5 text-purple-400" />
                </button>
                <button
                  onClick={() => handlePinFavorite(c)}
                  className="btn-secondary !p-1.5"
                  title="تثبيت في المفضلة"
                >
                  <Star className="w-3.5 h-3.5 text-amber-400" />
                </button>
                <button
                  onClick={() => setDeleteTarget(c)}
                  className="btn-secondary !p-1.5 hover:!border-rose-500/50 text-rose-400"
                  title="حذف العميل"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {pageSize > 0 && (
        <Pagination
          page={page}
          pageSize={effectivePageSize}
          total={filteredAndSorted.length}
          onChange={setPage}
        />
      )}

      {/* Add Client Modal */}
      <Modal open={addOpen} title="إضافة عميل جديد" onClose={() => setAddOpen(false)}>
        <form onSubmit={handleAddClient} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold mb-1.5">المجلد الرئيسي للعملاء</label>
            <div className="flex gap-2">
              <input
                value={baseDir}
                onChange={(e) => setBaseDir(e.target.value)}
                className="input-field flex-1"
                dir="ltr"
                placeholder="D:\Clients"
              />
              <button
                type="button"
                onClick={async () => {
                  const p = await api.pickFolder("اختر المجلد الرئيسي للعملاء");
                  if (p) setBaseDir(p);
                }}
                className="btn-secondary"
              >
                استعراض
              </button>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <label className="block text-xs font-semibold mb-1.5">اسم العميل</label>
              <input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                className="input-field w-full"
                placeholder="مثال: شركة النخبة"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1.5">الرمز (اختياري)</label>
              <input
                value={newCode}
                onChange={(e) => setNewCode(e.target.value)}
                className="input-field w-full"
                placeholder="ELITE"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1.5">شعار العميل (اختياري)</label>
            <div className="flex gap-2">
              <input
                value={newLogo}
                onChange={(e) => setNewLogo(e.target.value)}
                className="input-field flex-1"
                dir="ltr"
                placeholder="مسار صورة الشعار..."
              />
              <button
                type="button"
                onClick={async () => {
                  const p = await api.pickFile("اختر شعار العميل", [
                    { name: "Images", extensions: ["png", "jpg", "jpeg", "webp"] },
                  ]);
                  if (p) setNewLogo(p);
                }}
                className="btn-secondary"
              >
                اختيار
              </button>
            </div>
          </div>

          <label className="flex items-center gap-2.5 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={createBrand}
              onChange={(e) => setCreateBrand(e.target.checked)}
              className="accent-indigo-500 w-4 h-4"
            />
            <span>
              إنشاء مجلدات الهوية البصرية (<code className="text-xs">_Brand_Assets</code>) تلقائياً
            </span>
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setAddOpen(false)} className="btn-secondary">
              إلغاء
            </button>
            <button type="submit" className="btn-primary">
              إنشاء وحفظ العميل
            </button>
          </div>
        </form>
      </Modal>

      {/* Create Month Modal */}
      <Modal
        open={!!monthTarget}
        title={`إنشاء شهر عمل جديد - ${monthTarget?.name ?? ""}`}
        subtitle="سيتم إنشاء: 00_Resources, 01_Sources_PSD, 01_Sources_AI, 02_In_Review, 03_Approved, _TEMP"
        onClose={() => setMonthTarget(null)}
      >
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1.5">السنة</label>
              <select
                value={selYear}
                onChange={(e) => setSelYear(Number(e.target.value))}
                className="input-field w-full"
              >
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1.5">الشهر</label>
              <select
                value={selMonth}
                onChange={(e) => setSelMonth(Number(e.target.value))}
                className="input-field w-full"
              >
                {ARABIC_MONTHS.map((m) => (
                  <option key={m.num} value={m.num}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button onClick={() => setMonthTarget(null)} className="btn-secondary">
              إلغاء
            </button>
            <button onClick={handleCreateMonth} className="btn-primary">
              إنشاء وفتح المجلد
            </button>
          </div>
        </div>
      </Modal>

      {/* Create Project / Post Modal */}
      <Modal
        open={!!projTarget}
        title={`إنشاء بوست / مشروع جديد - ${projTarget?.name ?? ""}`}
        onClose={() => setProjTarget(null)}
      >
        <div className="space-y-4">
          <div>
            <label className="block text-xs font-semibold mb-1.5">اسم البوست أو الحملة</label>
            <input
              value={projName}
              onChange={(e) => setProjName(e.target.value)}
              className="input-field w-full"
              placeholder="مثال: حملة_رمضان_01"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1.5">السنة</label>
              <select
                value={selYear}
                onChange={(e) => setSelYear(Number(e.target.value))}
                className="input-field w-full"
              >
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1.5">الشهر</label>
              <select
                value={selMonth}
                onChange={(e) => setSelMonth(Number(e.target.value))}
                className="input-field w-full"
              >
                {ARABIC_MONTHS.map((m) => (
                  <option key={m.num} value={m.num}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button onClick={() => setProjTarget(null)} className="btn-secondary">
              إلغاء
            </button>
            <button onClick={handleCreateProject} className="btn-primary">
              إنشاء المشروع
            </button>
          </div>
        </div>
      </Modal>

      {/* Safe Delete Client Modal (Typed Name Confirmation for Permanent Delete) */}
      <Modal
        open={!!deleteTarget}
        title={`حذف العميل: ${deleteTarget?.name ?? ""}`}
        subtitle={deleteTarget?.root_path}
        onClose={() => {
          setDeleteTarget(null);
          setDeleteConfirmName("");
        }}
      >
        <div className="space-y-3">
          <p className="text-sm text-[var(--text-secondary)]">اختر طريقة الحذف المطلوبة:</p>
          <div className="flex flex-col gap-2">
            <button onClick={() => handleDelete("app")} className="btn-secondary justify-between">
              <span>إزالة من البرنامج فقط (إبقاء الملفات على القرص)</span>
            </button>
            <button
              onClick={() => handleDelete("recycle")}
              className="btn-secondary justify-between !border-amber-500/40 text-amber-500"
            >
              <span>نقل مجلد العميل إلى سلة المحذوفات (آمن)</span>
            </button>
            <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2">
              <label className="block text-xs font-semibold text-rose-500">
                للحذف النهائي من القرص (لا يمكن التراجع)، اكتب اسم العميل بالضبط:{" "}
                <code className="px-1.5 py-0.5 rounded elevated">{deleteTarget?.name}</code>
              </label>
              <input
                value={deleteConfirmName}
                onChange={(e) => setDeleteConfirmName(e.target.value)}
                className="input-field w-full text-xs"
                placeholder={deleteTarget?.name}
              />
              <button
                disabled={deleteConfirmName.trim() !== (deleteTarget?.name ?? "").trim()}
                onClick={() => handleDelete("permanent")}
                className="btn-danger justify-center w-full"
              >
                حذف نهائي من القرص (لا يمكن التراجع)
              </button>
            </div>
          </div>
        </div>
      </Modal>

      <ClientDetailModal
        client={detailTarget}
        onClose={() => setDetailTarget(null)}
        onNotify={onNotify}
      />
    </div>
  );
};
