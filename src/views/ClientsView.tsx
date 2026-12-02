import React, { useEffect, useState, useMemo, useCallback } from "react";
import {
  Search,
  Plus,
  ArrowUpDown,
  FolderOpen,
  CalendarPlus,
  Sparkles,
  Palette,
  Trash2,
  UploadCloud,
} from "lucide-react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { api, ARABIC_MONTHS } from "../api";
import type { ClientRecord } from "../types";
import { Modal } from "../components/Modal";
import { Pagination } from "../components/Pagination";
import { ThumbImage } from "../components/ThumbImage";

export const ClientsView: React.FC<{
  onOpenRenamer: () => void;
  onNotify: (msg: string, level?: "info" | "success" | "warning" | "error") => void;
}> = ({ onOpenRenamer, onNotify }) => {
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [query, setQuery] = useState("");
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

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return clients;
    return clients.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.code.toLowerCase().includes(q) ||
        c.root_path.toLowerCase().includes(q)
    );
  }, [clients, query]);

  const pageSize = 10;
  const pageItems = filtered.slice((page - 1) * pageSize, page * pageSize);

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
      await api.openPath(path).catch(() => {});
    } catch (e) {
      onNotify(`فشل إنشاء المشروع: ${e}`, "error");
    }
  };

  const handleDelete = async (mode: "app" | "recycle" | "permanent") => {
    if (!deleteTarget) return;
    try {
      await api.deleteClient(
        deleteTarget.id,
        mode !== "app",
        mode === "permanent"
      );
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

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">مركز ملفات العملاء</h1>
          <p className="text-sm text-[var(--text-muted)] mt-0.5">
            إدارة العملاء، إنشاء الأشهر والمشاريع، والوصول السريع لهوية العلامة
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={onOpenRenamer} className="btn-secondary">
            <ArrowUpDown className="w-4 h-4 text-cyan-400" />
            ترقيم المجلدات زمنياً
          </button>
          <button onClick={() => setAddOpen(true)} className="btn-primary">
            <Plus className="w-4 h-4" />
            إضافة عميل جديد
          </button>
        </div>
      </div>

      {/* Search + Drop Zone */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 relative flex items-center">
          <Search className="w-4 h-4 text-[var(--text-muted)] absolute right-3.5" />
          <input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
            placeholder="ابحث باسم العميل، الرمز، أو المسار..."
            className="input-field w-full !pr-10"
          />
        </div>
        <div
          className={`rounded-xl border-2 border-dashed px-4 py-2.5 flex items-center justify-center gap-2.5 text-xs transition-colors ${
            isDragging
              ? "border-indigo-500 bg-indigo-500/15 text-indigo-300"
              : "border-[var(--border-strong)] text-[var(--text-muted)]"
          }`}
        >
          <UploadCloud className="w-4 h-4 shrink-0" />
          <span>اسحب وأفلت مجلد عميل هنا لتسجيله فوراً</span>
        </div>
      </div>

      {/* Client Cards Grid */}
      {pageItems.length === 0 ? (
        <div className="card p-12 text-center space-y-3">
          <p className="text-[var(--text-muted)]">
            {query ? "لا توجد نتائج مطابقة للبحث" : "لا يوجد عملاء مسجلون بعد"}
          </p>
          {!query && (
            <button onClick={() => setAddOpen(true)} className="btn-primary">
              <Plus className="w-4 h-4" />
              إضافة أول عميل
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {pageItems.map((c) => (
            <div key={c.id} className="card p-4 flex flex-col gap-3.5 hover:border-indigo-500/40 transition-colors">
              <div className="flex items-center gap-3.5">
                {c.logo_path ? (
                  <ThumbImage filepath={c.logo_path} isImage={true} sizeClass="w-12 h-12" maxSize={96} />
                ) : (
                  <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-indigo-500/20 to-blue-500/20 border border-indigo-500/30 flex items-center justify-center font-bold text-indigo-400 shrink-0">
                    {(c.code || c.name).slice(0, 2).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <h3 className="font-bold text-base truncate">{c.name}</h3>
                    {c.code && (
                      <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-indigo-500/15 text-indigo-400">
                        {c.code}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-[var(--text-muted)] truncate mt-0.5" dir="ltr">
                    {c.root_path}
                  </p>
                </div>
                <button
                  onClick={() => setDeleteTarget(c)}
                  className="p-2 rounded-lg text-[var(--text-muted)] hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                  title="حذف العميل"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>

              <div className="flex flex-wrap gap-2 pt-2 border-t border-[var(--border-subtle)]">
                <button
                  onClick={() => api.openPath(c.root_path).catch((e) => onNotify(String(e), "error"))}
                  className="btn-secondary !py-1.5 !px-3 text-xs"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-blue-400" />
                  فتح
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
                      .then(() => onNotify("تم فتح مجلد الهوية البصرية", "success"))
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
      )}

      <Pagination page={page} pageSize={pageSize} total={filtered.length} onChange={setPage} />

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
            <span>إنشاء مجلدات الهوية البصرية (<code className="text-xs">_Brand_Assets</code>) تلقائياً</span>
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
                  <option key={y} value={y}>{y}</option>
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
                  <option key={m.num} value={m.num}>{m.label}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button onClick={() => setMonthTarget(null)} className="btn-secondary">إلغاء</button>
            <button onClick={handleCreateMonth} className="btn-primary">إنشاء وفتح المجلد</button>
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
                  <option key={y} value={y}>{y}</option>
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
                  <option key={m.num} value={m.num}>{m.label}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button onClick={() => setProjTarget(null)} className="btn-secondary">إلغاء</button>
            <button onClick={handleCreateProject} className="btn-primary">إنشاء المشروع</button>
          </div>
        </div>
      </Modal>

      {/* Safe Delete Client Modal */}
      <Modal
        open={!!deleteTarget}
        title={`حذف العميل: ${deleteTarget?.name ?? ""}`}
        subtitle={deleteTarget?.root_path}
        onClose={() => setDeleteTarget(null)}
      >
        <div className="space-y-3">
          <p className="text-sm text-[var(--text-secondary)]">
            اختر طريقة الحذف المطلوبة:
          </p>
          <div className="flex flex-col gap-2">
            <button onClick={() => handleDelete("app")} className="btn-secondary justify-between">
              <span>إزالة من البرنامج فقط (إبقاء الملفات على القرص)</span>
            </button>
            <button
              onClick={() => handleDelete("recycle")}
              className="btn-secondary justify-between !border-amber-500/40 text-amber-400"
            >
              <span>نقل مجلد العميل إلى سلة المحذوفات (آمن)</span>
            </button>
            <button onClick={() => handleDelete("permanent")} className="btn-danger justify-center">
              حذف نهائي من القرص (لا يمكن التراجع)
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
