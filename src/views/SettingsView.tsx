import React, { useEffect, useState, useCallback } from "react";
import {
  Settings,
  Palette,
  Sparkles,
  DatabaseBackup,
  RefreshCw,
  Download,
  ShieldCheck,
  FolderOpen,
  Sun,
  Moon,
  Monitor,
  CheckCircle2,
  RotateCcw,
  Trash2,
  KeyRound,
  GitBranch,
  AlertTriangle,
  Plus,
} from "lucide-react";
import { listen } from "@tauri-apps/api/event";
import { api, formatBytes } from "../api";
import type {
  AccentColor,
  AppLanguage,
  BackupManifest,
  BackupSchedule,
  DataStats,
  PublicSettings,
  ThemeMode,
  UiScale,
  UpdateCheckResult,
  UpdateProgressPayload,
} from "../types";
import { Modal } from "../components/Modal";
import { MarkdownView } from "../components/MarkdownView";

type SettingsTab = "general" | "ai" | "backups" | "updates";

const ACCENT_OPTIONS: { key: AccentColor; label: string; swatch: string }[] = [
  { key: "indigo", label: "نيلي", swatch: "linear-gradient(135deg,#4f46e5,#3b82f6)" },
  { key: "blue", label: "أزرق سماوي", swatch: "linear-gradient(135deg,#2563eb,#0ea5e9)" },
  { key: "emerald", label: "زمردي", swatch: "linear-gradient(135deg,#059669,#14b8a6)" },
  { key: "violet", label: "بنفسجي", swatch: "linear-gradient(135deg,#7c3aed,#a855f7)" },
  { key: "rose", label: "وردي", swatch: "linear-gradient(135deg,#e11d48,#f43f5e)" },
  { key: "amber", label: "كهرماني", swatch: "linear-gradient(135deg,#d97706,#f59e0b)" },
];

export const SettingsView: React.FC<{
  settings: PublicSettings;
  onSettingsUpdated: (next: PublicSettings) => void;
  latestUpdate: UpdateCheckResult | null;
  onUpdateChecked: (res: UpdateCheckResult | null) => void;
  initialTab?: SettingsTab;
  onNotify: (msg: string, level?: "info" | "success" | "warning" | "error") => void;
}> = ({
  settings,
  onSettingsUpdated,
  latestUpdate,
  onUpdateChecked,
  initialTab = "general",
  onNotify,
}) => {
  const [tab, setTab] = useState<SettingsTab>(initialTab);

  // General & Paths
  const [masterPath, setMasterPath] = useState(settings.master_clients_path);
  const [tplPath, setTplPath] = useState(settings.default_template_path);

  // AI
  const [models, setModels] = useState<string[]>([]);
  const [geminiKey, setGeminiKey] = useState("");
  const [geminiModel, setGeminiModel] = useState(settings.gemini_model);
  const [testingAi, setTestingAi] = useState(false);

  // Backups & Data
  const [stats, setStats] = useState<DataStats | null>(null);
  const [backups, setBackups] = useState<BackupManifest[]>([]);
  const [backupReason, setBackupReason] = useState("");
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [restoreConfirm, setRestoreConfirm] = useState<BackupManifest | null>(null);

  // Updates
  const [updateRepo, setUpdateRepo] = useState(settings.update_repo);
  const [ghToken, setGhToken] = useState("");
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<UpdateProgressPayload | null>(null);

  useEffect(() => {
    setMasterPath(settings.master_clients_path);
    setTplPath(settings.default_template_path);
    setGeminiModel(settings.gemini_model);
    setUpdateRepo(settings.update_repo);
  }, [settings]);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const loadBackupsAndStats = useCallback(async () => {
    try {
      const [s, b] = await Promise.all([api.getDataStats(), api.getBackups()]);
      setStats(s);
      setBackups(b);
    } catch {}
  }, []);

  useEffect(() => {
    api.getGeminiModels().then(setModels).catch(() => {});
    loadBackupsAndStats();

    let unlisten: (() => void) | undefined;
    listen<UpdateProgressPayload>("update-progress", (e) => {
      setUpdateProgress(e.payload);
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, [loadBackupsAndStats]);

  const patchSettings = async (patch: Parameters<typeof api.saveSettings>[0], toastMsg?: string) => {
    try {
      const updated = await api.saveSettings(patch);
      onSettingsUpdated(updated);
      if (toastMsg) onNotify(toastMsg, "success");
    } catch (e) {
      onNotify(`فشل حفظ الإعدادات: ${e}`, "error");
    }
  };

  const handleTestAi = async () => {
    setTestingAi(true);
    try {
      const msg = await api.testGeminiApi(geminiKey || undefined, geminiModel);
      onNotify(msg, "success");
    } catch (e) {
      onNotify(`${e}`, "error");
    } finally {
      setTestingAi(false);
    }
  };

  const handleCreateBackup = async () => {
    setCreatingBackup(true);
    try {
      const b = await api.createBackupNow(backupReason.trim() || "نسخة احتياطية يدوية");
      setBackupReason("");
      onNotify(`تم إنشاء النسخة الاحتياطية (${b.id}) بنجاح`, "success");
      await loadBackupsAndStats();
    } catch (e) {
      onNotify(`فشل إنشاء النسخة الاحتياطية: ${e}`, "error");
    } finally {
      setCreatingBackup(false);
    }
  };

  const handleRestoreBackup = async () => {
    if (!restoreConfirm) return;
    try {
      const msg = await api.restoreBackupById(restoreConfirm.id);
      setRestoreConfirm(null);
      const refreshed = await api.getSettings();
      onSettingsUpdated(refreshed);
      await loadBackupsAndStats();
      onNotify(msg, "success");
    } catch (e) {
      onNotify(`فشلت الاستعادة: ${e}`, "error");
    }
  };

  const handleDeleteBackup = async (id: string) => {
    try {
      await api.deleteBackupById(id);
      await loadBackupsAndStats();
      onNotify("تم حذف النسخة الاحتياطية", "info");
    } catch (e) {
      onNotify(`فشل الحذف: ${e}`, "error");
    }
  };

  const handleSaveUpdateConfig = async () => {
    await patchSettings(
      {
        update_repo: updateRepo.trim(),
        github_token: ghToken.trim() ? ghToken.trim() : undefined,
      },
      "تم حفظ إعدادات مستودع التحديثات بأمان 🔒"
    );
    setGhToken("");
  };

  const handleCheckUpdates = async () => {
    setCheckingUpdate(true);
    try {
      if (updateRepo.trim() !== settings.update_repo) {
        const saved = await api.saveSettings({
          update_repo: updateRepo.trim(),
          github_token: ghToken.trim() ? ghToken.trim() : undefined,
        });
        onSettingsUpdated(saved);
        setGhToken("");
      }
      const res = await api.checkAppUpdates(updateRepo.trim() || undefined);
      onUpdateChecked(res);
      const refreshed = await api.getSettings();
      onSettingsUpdated(refreshed);
      if (res.update_available) {
        onNotify(`يتوفر إصدار جديد v${res.latest_version}! يمكنك التحديث مباشرة الآن`, "success");
      } else {
        onNotify(`أنت تستخدم أحدث إصدار بالفعل (v${res.current_version}) ✅`, "info");
      }
    } catch (e) {
      onNotify(`${e}`, "warning");
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleInstallUpdate = async () => {
    if (!latestUpdate) return;
    setInstallingUpdate(true);
    setUpdateProgress({
      stage: "backing_up",
      percent: 5,
      downloaded_bytes: 0,
      total_bytes: latestUpdate.asset_size_bytes,
      message: "جاري بدء عملية التحديث الآمن...",
    });
    try {
      await api.installAppUpdate(latestUpdate);
      onNotify("تم تجهيز التحديث وإنشاء نسخة احتياطية — جاري إعادة تشغيل البرنامج...", "success");
    } catch (e) {
      onNotify(`تعذر إتمام التحديث (بياناتك آمنة): ${e}`, "error");
      setInstallingUpdate(false);
      setUpdateProgress(null);
      await loadBackupsAndStats();
    }
  };

  const tabs: { key: SettingsTab; label: string; icon: React.FC<{ className?: string }>; badge?: boolean }[] = [
    { key: "general", label: "المظهر ومساحة العمل", icon: Palette },
    { key: "ai", label: "الذكاء الاصطناعي (AI)", icon: Sparkles },
    { key: "backups", label: "النسخ الاحتياطي والبيانات", icon: DatabaseBackup },
    {
      key: "updates",
      label: "التحديثات والمستودع",
      icon: RefreshCw,
      badge: !!latestUpdate?.update_available,
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Settings className="w-6 h-6 text-[var(--accent-1)]" />
            مركز الإعدادات والتحديثات
          </h1>
          <p className="text-sm text-[var(--text-muted)] mt-0.5">
            تحكم كامل بالمظهر، المسارات الافتراضية، مفاتيح الذكاء الاصطناعي، النسخ الاحتياطي، والتحديث المباشر
          </p>
        </div>
        <span className="px-3 py-1.5 rounded-xl elevated text-xs font-bold">
          الإصدار الحالي: v{settings.app_version}
        </span>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="card p-1.5 flex flex-wrap gap-1.5">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = tab === t.key;
          return (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              className={`flex-1 min-w-[160px] flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold transition-all cursor-pointer relative ${
                active
                  ? "accent-gradient text-white shadow-md"
                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]"
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{t.label}</span>
              {t.badge && (
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
              )}
            </button>
          );
        })}
      </div>

      {/* TAB 1: General & Appearance */}
      {tab === "general" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Theme & Accent */}
          <div className="card p-5 space-y-5">
            <h2 className="font-bold text-base flex items-center gap-2">
              <Palette className="w-5 h-5 text-[var(--accent-1)]" />
              المظهر وتخصيص الواجهة
            </h2>

            <div>
              <label className="block text-xs font-semibold text-[var(--text-muted)] mb-2">
                وضع الإضاءة
              </label>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { k: "dark", label: "داكن", icon: Moon },
                    { k: "light", label: "فاتح", icon: Sun },
                    { k: "system", label: "تلقائي النظام", icon: Monitor },
                  ] as const
                ).map((m) => {
                  const Icon = m.icon;
                  const active = settings.theme === m.k;
                  return (
                    <button
                      key={m.k}
                      onClick={() => patchSettings({ theme: m.k as ThemeMode })}
                      className={`p-3 rounded-xl border flex flex-col items-center gap-1.5 text-xs font-semibold cursor-pointer transition-all ${
                        active
                          ? "border-[var(--accent-1)] bg-[var(--accent-ring)]"
                          : "border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                      {m.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[var(--text-muted)] mb-2">
                اللون الرئيسي للواجهة (Accent Color)
              </label>
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                {ACCENT_OPTIONS.map((opt) => {
                  const active = settings.accent_color === opt.key;
                  return (
                    <button
                      key={opt.key}
                      onClick={() => patchSettings({ accent_color: opt.key })}
                      className={`p-2 rounded-xl border flex flex-col items-center gap-1.5 text-[11px] font-medium cursor-pointer transition-all ${
                        active
                          ? "border-[var(--accent-1)] bg-[var(--accent-ring)]"
                          : "border-[var(--border-subtle)]"
                      }`}
                    >
                      <span
                        className="w-6 h-6 rounded-full shadow-sm"
                        style={{ background: opt.swatch }}
                      />
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[var(--text-muted)] mb-2">
                حجم الخط وكثافة العرض
              </label>
                <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { k: "compact", label: "مدمج (Compact)" },
                    { k: "normal", label: "قياسي (Normal)" },
                    { k: "comfortable", label: "مريح (Large)" },
                  ] as const
                ).map((s) => (
                  <button
                    key={s.k}
                    onClick={() => patchSettings({ ui_scale: s.k as UiScale })}
                    className={`py-2 px-3 rounded-xl border text-xs font-semibold cursor-pointer ${
                      settings.ui_scale === s.k
                        ? "border-[var(--accent-1)] bg-[var(--accent-ring)]"
                        : "border-[var(--border-subtle)]"
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[var(--text-muted)] mb-2">
                لغة الواجهة (Language)
              </label>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    { k: "ar", label: "العربية (RTL)" },
                    { k: "en", label: "English (LTR)" },
                  ] as const
                ).map((l) => (
                  <button
                    key={l.k}
                    onClick={() =>
                      patchSettings(
                        { language: l.k as AppLanguage },
                        l.k === "en" ? "Language switched to English" : "تم التبديل إلى العربية"
                      )
                    }
                    className={`py-2 px-3 rounded-xl border text-xs font-semibold cursor-pointer ${
                      (settings.language || "ar") === l.k
                        ? "border-[var(--accent-1)] bg-[var(--accent-ring)]"
                        : "border-[var(--border-subtle)]"
                    }`}
                  >
                    {l.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Paths & Safety */}
          <div className="card p-5 space-y-5">
            <h2 className="font-bold text-base flex items-center gap-2">
              <FolderOpen className="w-5 h-5 text-[var(--accent-1)]" />
              المسارات الافتراضية والأمان
            </h2>

            <div>
              <label className="block text-xs font-semibold mb-1.5">
                المجلد الرئيسي للعملاء (Master Clients Folder)
              </label>
              <div className="flex gap-2">
                <input
                  value={masterPath}
                  onChange={(e) => setMasterPath(e.target.value)}
                  className="input-field flex-1"
                  dir="ltr"
                  placeholder="D:\Clients"
                />
                <button
                  onClick={async () => {
                    const p = await api.pickFolder("اختر المجلد الرئيسي للعملاء");
                    if (p) setMasterPath(p);
                  }}
                  className="btn-secondary"
                >
                  استعراض
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1.5">
                المسار الافتراضي لمنشئ القوالب (Templates Output)
              </label>
              <div className="flex gap-2">
                <input
                  value={tplPath}
                  onChange={(e) => setTplPath(e.target.value)}
                  className="input-field flex-1"
                  dir="ltr"
                  placeholder="D:\Projects"
                />
                <button
                  onClick={async () => {
                    const p = await api.pickFolder("اختر المسار الافتراضي للقوالب");
                    if (p) setTplPath(p);
                  }}
                  className="btn-secondary"
                >
                  استعراض
                </button>
              </div>
            </div>

            <div className="pt-2 space-y-3 border-t border-[var(--border-subtle)]">
              <label className="flex items-center justify-between gap-3 cursor-pointer">
                <div>
                  <div className="text-sm font-semibold">الحذف الآمن عبر سلة المحذوفات افتراضياً</div>
                  <div className="text-xs text-[var(--text-muted)]">
                    تفعيل النقل لسلة المحذوفات تلقائياً في منظف المؤقتات وعمليات الحذف
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.safe_delete_default}
                  onChange={(e) =>
                    patchSettings({ safe_delete_default: e.target.checked })
                  }
                  className="accent-indigo-500 w-4 h-4"
                />
              </label>
            </div>

            <div className="flex justify-end pt-2">
              <button
                onClick={() =>
                  patchSettings(
                    {
                      master_clients_path: masterPath,
                      default_template_path: tplPath,
                    },
                    "تم حفظ المسارات الافتراضية بنجاح"
                  )
                }
                className="btn-primary"
              >
                حفظ المسارات
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: AI API Settings */}
      {tab === "ai" && (
        <div className="card p-6 max-w-3xl space-y-5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-bold text-base flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-indigo-400" />
                إعدادات Gemini AI API
              </h2>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                مفتاح الـ API يُشفّر محلياً عبر <strong>Windows DPAPI</strong> ولا يُحفظ أبداً كنص صريح
              </p>
            </div>
            {settings.has_gemini_api_key ? (
              <span className="px-3 py-1 rounded-full text-xs font-bold bg-emerald-500/15 text-emerald-400 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4" />
                مفعّل ومشفر ({settings.gemini_api_key_masked})
              </span>
            ) : (
              <span className="px-3 py-1 rounded-full text-xs font-bold bg-amber-500/15 text-amber-400">
                غير مضبوط
              </span>
            )}
          </div>

          <div className="space-y-4">
            <div>
              <label className="block text-xs font-semibold mb-1.5">
                مفتاح Gemini API الجديد (اتركه فارغاً للإبقاء على المفتاح الحالي)
              </label>
              <div className="flex gap-2">
                <input
                  type="password"
                  value={geminiKey}
                  onChange={(e) => setGeminiKey(e.target.value)}
                  className="input-field flex-1"
                  dir="ltr"
                  placeholder="AIzaSy..."
                />
                {settings.has_gemini_api_key && (
                  <button
                    onClick={() =>
                      patchSettings({ clear_gemini_api_key: true }, "تم مسح مفتاح Gemini API")
                    }
                    className="btn-secondary text-rose-400"
                  >
                    مسح المفتاح
                  </button>
                )}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1.5">
                نموذج Gemini المستخدم في المنظم الذكي
              </label>
              <select
                value={geminiModel}
                onChange={(e) => setGeminiModel(e.target.value)}
                className="input-field w-full"
                dir="ltr"
              >
                {models.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[var(--border-subtle)]">
            <button onClick={handleTestAi} disabled={testingAi} className="btn-secondary">
              <KeyRound className="w-4 h-4 text-indigo-400" />
              {testingAi ? "جاري اختبار الاتصال..." : "اختبار الاتصال مع Gemini"}
            </button>
            <button
              onClick={async () => {
                await patchSettings(
                  {
                    gemini_api_key: geminiKey.trim() || undefined,
                    gemini_model: geminiModel,
                  },
                  "تم حفظ إعدادات الذكاء الاصطناعي وتشفيرها بنجاح 🔒"
                );
                setGeminiKey("");
              }}
              className="btn-primary"
            >
              حفظ الإعدادات
            </button>
          </div>
        </div>
      )}

      {/* TAB 3: Backups & User Data */}
      {tab === "backups" && (
        <div className="space-y-5">
          {/* Stats & Create Backup */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="card p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-sm">ملخص بيانات المستخدم</h3>
                <button
                  onClick={() =>
                    api.openPath(settings.data_dir).catch((e) => onNotify(String(e), "error"))
                  }
                  className="btn-secondary !py-1 !px-2.5 text-xs"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  فتح المجلد
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="elevated p-3 rounded-xl">
                  <div className="text-[var(--text-muted)]">العملاء</div>
                  <div className="text-lg font-bold mt-0.5">{stats?.clients_count ?? 0}</div>
                </div>
                <div className="elevated p-3 rounded-xl">
                  <div className="text-[var(--text-muted)]">المفضلة</div>
                  <div className="text-lg font-bold mt-0.5">{stats?.favorites_count ?? 0}</div>
                </div>
                <div className="elevated p-3 rounded-xl">
                  <div className="text-[var(--text-muted)]">الوسوم</div>
                  <div className="text-lg font-bold mt-0.5">{stats?.tags_count ?? 0}</div>
                </div>
                <div className="elevated p-3 rounded-xl">
                  <div className="text-[var(--text-muted)]">حجم القاعدة</div>
                  <div className="text-lg font-bold mt-0.5">
                    {formatBytes(stats?.db_size_bytes ?? 0)}
                  </div>
                </div>
              </div>
              <div className="text-[11px] text-[var(--text-muted)] truncate" dir="ltr">
                {settings.data_dir}
              </div>
            </div>

            <div className="lg:col-span-2 card p-5 flex flex-col justify-between gap-4">
              <div>
                <h3 className="font-bold text-base flex items-center gap-2">
                  <DatabaseBackup className="w-5 h-5 text-emerald-400" />
                  إنشاء نسخة احتياطية فورية
                </h3>
                <p className="text-xs text-[var(--text-muted)] mt-1">
                  يحفظ نسخة كاملة من قاعدة البيانات (<code>app_data.json</code>) وجميع قوالب YAML المخصصة، بحيث يمكنك استعادتها بنقرة واحدة في أي وقت أو في حال فشل أي تحديث.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <input
                  value={backupReason}
                  onChange={(e) => setBackupReason(e.target.value)}
                  className="input-field flex-1 min-w-[200px]"
                  placeholder="وصف النسخة الاحتياطية (اختياري، مثال: قبل إعادة ترتيب العملاء)"
                />
                <button
                  onClick={handleCreateBackup}
                  disabled={creatingBackup}
                  className="btn-success"
                >
                  <Plus className="w-4 h-4" />
                  {creatingBackup ? "جاري الحفظ..." : "إنشاء نسخة احتياطية الآن"}
                </button>
              </div>
            </div>
          </div>

          {/* Scheduled Backup & External Disk Mirror */}
          <div className="card p-5 space-y-4">
            <h3 className="font-bold text-sm flex items-center gap-2">
              <DatabaseBackup className="w-4 h-4 text-[var(--accent-1)]" />
              النسخ الاحتياطي المجدول والنسخ إلى قرص خارجي
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div>
                <label className="block font-semibold mb-1.5">جدول النسخ التلقائي</label>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { k: "off", label: "معطّل" },
                      { k: "daily", label: "يومياً" },
                      { k: "weekly", label: "أسبوعياً" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.k}
                      onClick={() =>
                        patchSettings(
                          { backup_schedule: opt.k as BackupSchedule },
                          "تم تحديث جدول النسخ الاحتياطي"
                        )
                      }
                      className={`py-2 rounded-xl border font-semibold cursor-pointer ${
                        (settings.backup_schedule || "off") === opt.k
                          ? "border-[var(--accent-1)] bg-[var(--accent-ring)]"
                          : "border-[var(--border-subtle)]"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="block font-semibold mb-1.5">
                  مجلد النسخ الإضافي على قرص آخر (اختياري)
                </label>
                <div className="flex gap-2">
                  <input
                    value={settings.backup_external_dir || ""}
                    onChange={(e) => patchSettings({ backup_external_dir: e.target.value })}
                    className="input-field flex-1"
                    dir="ltr"
                    placeholder="E:\Overmind_Backups"
                  />
                  <button
                    onClick={async () => {
                      const p = await api.pickFolder("اختر مجلداً على قرص آخر للنسخ الاحتياطي");
                      if (p)
                        patchSettings(
                          { backup_external_dir: p },
                          "تم حفظ مسار النسخ الاحتياطي الإضافي"
                        );
                    }}
                    className="btn-secondary"
                  >
                    استعراض
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Backups List */}
          <div className="card p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm">
                النسخ الاحتياطية المتاحة ({backups.length})
              </h3>
              <button onClick={loadBackupsAndStats} className="btn-secondary !py-1 !px-2.5 text-xs">
                <RefreshCw className="w-3.5 h-3.5" />
                تحديث القائمة
              </button>
            </div>

            {backups.length === 0 ? (
              <div className="py-8 text-center text-sm text-[var(--text-muted)]">
                لا توجد نسخ احتياطية بعد. يتم إنشاء نسخة تلقائياً قبل كل تحديث للبرنامج.
              </div>
            ) : (
              <div className="space-y-2">
                {backups.map((b) => (
                  <div
                    key={b.id}
                    className="elevated rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-sm">{b.reason}</span>
                        <span className="px-2 py-0.5 rounded text-[11px] bg-indigo-500/15 text-indigo-400 font-semibold">
                          v{b.app_version}
                        </span>
                        <span className="text-xs text-[var(--text-muted)]">
                          • {b.templates_count} قوالب • {b.size_human}
                        </span>
                      </div>
                      <div className="text-xs text-[var(--text-muted)] mt-1">
                        {new Date(b.created_at).toLocaleString("ar-EG")} • <code>{b.id}</code>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        onClick={() => setRestoreConfirm(b)}
                        className="btn-primary !py-1.5 !px-3 text-xs"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        استعادة البيانات
                      </button>
                      <button
                        onClick={() => handleDeleteBackup(b.id)}
                        className="p-2 rounded-lg text-[var(--text-muted)] hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                        title="حذف النسخة"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: Direct Repository Updates */}
      {tab === "updates" && (
        <div className="space-y-5">
          {/* Update Status Banner Card */}
          <div className="card p-6 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2.5">
                <h2 className="text-lg font-bold">مركز التحديثات المباشر</h2>
                {latestUpdate?.update_available ? (
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-500/20 text-emerald-400">
                    تحديث جديد متاح: v{latestUpdate.latest_version}
                  </span>
                ) : (
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold elevated text-[var(--text-muted)]">
                    الإصدار الحالي: v{settings.app_version}
                  </span>
                )}
              </div>
              <p className="text-xs text-[var(--text-muted)]">
                آخر فحص:{" "}
                {settings.last_update_check
                  ? new Date(settings.last_update_check).toLocaleString("ar-EG")
                  : "لم يتم الفحص بعد"}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={handleCheckUpdates}
                disabled={checkingUpdate || installingUpdate}
                className="btn-secondary"
              >
                <RefreshCw className={`w-4 h-4 ${checkingUpdate ? "animate-spin" : ""}`} />
                {checkingUpdate ? "جاري الفحص..." : "فحص التحديثات الآن"}
              </button>
              {latestUpdate?.update_available && (
                <button
                  onClick={handleInstallUpdate}
                  disabled={installingUpdate}
                  className="btn-success"
                >
                  <Download className="w-4 h-4" />
                  تحديث الآن إلى v{latestUpdate.latest_version}
                </button>
              )}
            </div>
          </div>

          {/* Live Download / Install Progress */}
          {installingUpdate && updateProgress && (
            <div className="card p-5 border-emerald-500/40 bg-emerald-500/5 space-y-3">
              <div className="flex items-center justify-between text-sm font-semibold">
                <span>{updateProgress.message}</span>
                <span className="text-emerald-400">{updateProgress.percent}%</span>
              </div>
              <div className="w-full h-3 rounded-full elevated overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-indigo-500 to-emerald-500 transition-all duration-150"
                  style={{ width: `${updateProgress.percent}%` }}
                />
              </div>
            </div>
          )}

          {/* Available Release Details */}
          {latestUpdate && (
            <div className="card p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {latestUpdate.update_available ? (
                    <Download className="w-5 h-5 text-emerald-400" />
                  ) : (
                    <CheckCircle2 className="w-5 h-5 text-emerald-400" />
                  )}
                  <h3 className="font-bold text-base">
                    {latestUpdate.release_name} (v{latestUpdate.latest_version})
                  </h3>
                </div>
                <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
                  {latestUpdate.asset_name && (
                    <span className="px-2 py-0.5 rounded elevated">
                      {latestUpdate.asset_name} ({latestUpdate.asset_size_human})
                    </span>
                  )}
                  {latestUpdate.expected_sha256 && (
                    <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-400 font-semibold">
                      SHA-256 Verified
                    </span>
                  )}
                </div>
              </div>
              {latestUpdate.release_notes && (
                <div className="elevated rounded-xl p-4 max-h-56 overflow-y-auto">
                  <MarkdownView content={latestUpdate.release_notes} />
                </div>
              )}
            </div>
          )}

          {/* Repository Connection Status & Toggles (Zero-Config Built-In) */}
          <div className="card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-bold text-base flex items-center gap-2">
                <GitBranch className="w-5 h-5 text-[var(--accent-1)]" />
                الربط المباشر بالمستودع الرسمي
              </h3>
              <span className="px-3 py-1 rounded-full text-xs font-bold bg-emerald-500/15 text-emerald-400 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5" />
                متصل تلقائياً ({settings.update_repo || "khalilkorichi/OvermindStudio"})
              </span>
            </div>

            <p className="text-xs text-[var(--text-muted)]">
              البرنامج مرتبط بشكل مباشر وتلقائي بالمستودع الرسمي على GitHub — لا حاجة لإدخال أي روابط يدوياً. عند إصدار نسخة جديدة سيقوم البرنامج بإشعارك وتحديث نفسه مع حفظ نسخة احتياطية كاملة لبياناتك.
            </p>

            <div className="space-y-3 pt-2 border-t border-[var(--border-subtle)]">
              <label className="flex items-center justify-between gap-3 cursor-pointer">
                <div>
                  <div className="text-sm font-semibold">الفحص الدائم والتلقائي للتحديثات</div>
                  <div className="text-xs text-[var(--text-muted)]">
                    يفحص المستودع تلقائياً عند فتح البرنامج وكل 4 ساعات في الخلفية بدون التأثير على الأداء
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.auto_check_updates}
                  onChange={(e) =>
                    patchSettings({ auto_check_updates: e.target.checked })
                  }
                  className="accent-indigo-500 w-4 h-4"
                />
              </label>

              <label className="flex items-center justify-between gap-3 cursor-pointer">
                <div>
                  <div className="text-sm font-semibold">إنشاء نسخة احتياطية تلقائية قبل كل تحديث (موصى به)</div>
                  <div className="text-xs text-[var(--text-muted)]">
                    يحفظ بياناتك وقوالبك بالكامل قبل استبدال الملف التنفيذي لضمان الاستعادة الفورية عند أي طارئ
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.auto_backup_before_update}
                  onChange={(e) =>
                    patchSettings({ auto_backup_before_update: e.target.checked })
                  }
                  className="accent-indigo-500 w-4 h-4"
                />
              </label>
            </div>

            {/* Optional Advanced Developer Override (Collapsed by default) */}
            <details className="pt-3 border-t border-[var(--border-subtle)]">
              <summary className="text-xs font-semibold text-[var(--text-muted)] cursor-pointer select-none hover:text-[var(--text-primary)]">
                خيارات متقدمة للمطورين (تغيير مصدر التحديث أو إضافة Token لمستودع خاص)
              </summary>
              <div className="mt-4 space-y-3">
                <div>
                  <label className="block text-xs font-semibold mb-1.5">
                    مصدر التحديث المخصص (اتركه على المستودع الرسمي افتراضياً)
                  </label>
                  <div className="flex gap-2">
                    <input
                      value={updateRepo}
                      onChange={(e) => setUpdateRepo(e.target.value)}
                      className="input-field flex-1"
                      dir="ltr"
                      placeholder="khalilkorichi/OvermindStudio"
                    />
                    <button
                      onClick={async () => {
                        const p = await api.pickFolder("اختر مجلد إصدارات محلي يحتوي على latest.json");
                        if (p) setUpdateRepo(p);
                      }}
                      className="btn-secondary"
                    >
                      مجلد محلي
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold mb-1.5">
                    رمز GitHub Token (اختياري للمستودعات الخاصة — مشفر عبر DPAPI)
                    {settings.has_github_token && (
                      <span className="mr-2 text-emerald-400">
                        محفوظ: {settings.github_token_masked}
                      </span>
                    )}
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="password"
                      value={ghToken}
                      onChange={(e) => setGhToken(e.target.value)}
                      className="input-field flex-1"
                      dir="ltr"
                      placeholder="github_pat_..."
                    />
                    {settings.has_github_token && (
                      <button
                        onClick={() =>
                          patchSettings({ clear_github_token: true }, "تم مسح رمز GitHub")
                        }
                        className="btn-secondary text-rose-400"
                      >
                        مسح
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex justify-between pt-1">
                  <button
                    onClick={() => {
                      setUpdateRepo("khalilkorichi/OvermindStudio");
                      patchSettings(
                        { update_repo: "khalilkorichi/OvermindStudio", clear_github_token: true },
                        "تمت استعادة المستودع الرسمي الافتراضي"
                      );
                    }}
                    className="btn-secondary text-xs"
                  >
                    استعادة المستودع الرسمي
                  </button>
                  <button onClick={handleSaveUpdateConfig} className="btn-primary text-xs">
                    حفظ التخصيص
                  </button>
                </div>
              </div>
            </details>
          </div>
        </div>
      )}

      {/* Confirm Restore Modal */}
      <Modal
        open={!!restoreConfirm}
        title="تأكيد استعادة النسخة الاحتياطية"
        subtitle={restoreConfirm ? `${restoreConfirm.reason} (${restoreConfirm.id})` : ""}
        onClose={() => setRestoreConfirm(null)}
      >
        <div className="space-y-4">
          <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-start gap-2.5 text-xs text-amber-300">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              سيتم استعادة قاعدة البيانات والقوالب من هذه النسخة، كما سيقوم البرنامج تلقائياً بأخذ نسخة أمان لحالتك الحالية قبل الاستعادة.
            </span>
          </div>
          <div className="flex justify-end gap-2">
            <button onClick={() => setRestoreConfirm(null)} className="btn-secondary">
              إلغاء
            </button>
            <button onClick={handleRestoreBackup} className="btn-primary">
              <RotateCcw className="w-4 h-4" />
              تأكيد الاستعادة الآن
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
