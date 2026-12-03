import React, { useState, useEffect, useCallback } from "react";
import {
  LayoutDashboard,
  Users,
  Sparkles,
  ClipboardCheck,
  Star,
  Clock,
  Trash2,
  FolderKanban,
  Settings,
  Sun,
  Moon,
  Monitor,
  Layers,
  Download,
  X,
} from "lucide-react";
import { api } from "./api";
import type {
  AccentColor,
  PublicSettings,
  ThemeMode,
  ToastMessage,
  UiScale,
  UpdateCheckResult,
  ViewKey,
} from "./types";
import { ToastContainer } from "./components/Toast";
import { ChronologicalRenamerModal } from "./components/ChronologicalRenamerModal";
import { DashboardView } from "./views/DashboardView";
import { ClientsView } from "./views/ClientsView";
import { OrganizerView } from "./views/OrganizerView";
import { ReviewBoardView } from "./views/ReviewBoardView";
import { FavoritesView } from "./views/FavoritesView";
import { RecentsView } from "./views/RecentsView";
import { TempCleanerView } from "./views/TempCleanerView";
import { TemplateGeneratorView } from "./views/TemplateGeneratorView";
import { SettingsView } from "./views/SettingsView";

const NAV_ITEMS: { key: ViewKey; label: string; sub: string; icon: React.FC<{ className?: string }> }[] = [
  { key: "dashboard", label: "الرئيسية", sub: "Dashboard", icon: LayoutDashboard },
  { key: "clients", label: "ملفات العملاء", sub: "Clients Hub", icon: Users },
  { key: "organizer", label: "المنظم الذكي", sub: "AI Organizer", icon: Sparkles },
  { key: "reviews", label: "اعتماد التصاميم", sub: "Review Board", icon: ClipboardCheck },
  { key: "favorites", label: "المفضلة", sub: "Favorites", icon: Star },
  { key: "recents", label: "الأخيرة", sub: "Recents", icon: Clock },
  { key: "cleaner", label: "منظف المؤقتات", sub: "Temp Cleaner", icon: Trash2 },
  { key: "templates", label: "منشئ القوالب", sub: "Templates", icon: FolderKanban },
  { key: "settings", label: "الإعدادات", sub: "Settings", icon: Settings },
];

const DEFAULT_SETTINGS: PublicSettings = {
  master_clients_path: "",
  default_template_path: "",
  has_gemini_api_key: false,
  gemini_api_key_masked: "",
  gemini_model: "gemini-2.5-flash",
  theme: "dark",
  accent_color: "indigo",
  ui_scale: "normal",
  safe_delete_default: true,
  auto_check_updates: true,
  auto_backup_before_update: true,
  update_repo: "khalilkorichi/OvermindStudio",
  has_github_token: false,
  github_token_masked: "",
  last_update_check: "",
  data_dir: "",
  app_version: "1.5.2",
};

function applyVisualSettings(theme: ThemeMode, accent: AccentColor, scale: UiScale) {
  const html = document.documentElement;
  if (theme === "dark") {
    html.classList.add("dark");
  } else if (theme === "light") {
    html.classList.remove("dark");
  } else {
    const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    html.classList.toggle("dark", prefersDark);
  }
  html.setAttribute("data-accent", accent || "indigo");
  html.setAttribute("data-scale", scale || "normal");
}

export const App: React.FC = () => {
  const [activeView, setActiveView] = useState<ViewKey>("dashboard");
  const [settingsTab, setSettingsTab] = useState<"general" | "ai" | "backups" | "updates">("general");
  const [settings, setSettings] = useState<PublicSettings>(DEFAULT_SETTINGS);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [renamerOpen, setRenamerOpen] = useState(false);

  const [latestUpdate, setLatestUpdate] = useState<UpdateCheckResult | null>(null);
  const [bannerDismissed, setBannerDismissed] = useState(false);

  const notify = useCallback(
    (message: string, level: "info" | "success" | "warning" | "error" = "info") => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev, { id, message, level }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4500);
    },
    []
  );

  const handleSettingsUpdated = useCallback((next: PublicSettings) => {
    setSettings(next);
    applyVisualSettings(next.theme, next.accent_color, next.ui_scale);
  }, []);

  // Load persisted settings & check post-update result on boot
  useEffect(() => {
    api
      .getSettings()
      .then((s) => {
        handleSettingsUpdated(s);
      })
      .catch(() => applyVisualSettings("dark", "indigo", "normal"));

    api
      .takeLastUpdateStatus()
      .then((res) => {
        if (!res) return;
        if (res.status === "success") {
          notify(`تم تحديث البرنامج بنجاح إلى الإصدار v${res.to_version} ✨`, "success");
        } else {
          notify(
            `تعذر إتمام التحديث وتمت استعادة الإصدار السابق بأمان: ${res.error ?? "خطأ غير معروف"}`,
            "warning"
          );
        }
      })
      .catch(() => {});
  }, [handleSettingsUpdated, notify]);

  // Automatic silent background update check on startup + every 4 hours
  useEffect(() => {
    if (!settings.auto_check_updates) return;

    const runSilentCheck = () => {
      api
        .checkAppUpdates()
        .then((res) => {
          setLatestUpdate(res);
          if (res.update_available) {
            setBannerDismissed(false);
          }
        })
        .catch(() => {});
    };

    const initTimer = setTimeout(runSilentCheck, 2500);
    const interval = setInterval(runSilentCheck, 4 * 60 * 60 * 1000);
    return () => {
      clearTimeout(initTimer);
      clearInterval(interval);
    };
  }, [settings.auto_check_updates]);

  const handleQuickThemeChange = (mode: ThemeMode) => {
    const next = { ...settings, theme: mode };
    handleSettingsUpdated(next);
    api.saveSettings({ theme: mode }).then(handleSettingsUpdated).catch(() => {});
  };

  const openUpdatesTab = () => {
    setSettingsTab("updates");
    setActiveView("settings");
  };

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[var(--bg-app)] text-[var(--text-primary)]">
      {/* RTL Right Sidebar */}
      <aside className="w-64 shrink-0 bg-[var(--bg-sidebar)] border-l border-[var(--border-subtle)] flex flex-col justify-between">
        <div className="overflow-y-auto">
          {/* Brand Header */}
          <div className="px-5 py-5 border-b border-[var(--border-subtle)] flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl accent-gradient text-white flex items-center justify-center shadow-lg">
              <Layers className="w-5 h-5" />
            </div>
            <div>
              <div className="font-bold text-sm leading-tight">إدارة مساحة العمل</div>
              <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                Overmind Studio • Rust
              </div>
            </div>
          </div>

          {/* Navigation */}
          <nav className="p-3 space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeView === item.key;
              const hasUpdateBadge = item.key === "settings" && !!latestUpdate?.update_available;
              return (
                <button
                  key={item.key}
                  onClick={() => {
                    if (item.key === "settings") setSettingsTab("general");
                    setActiveView(item.key);
                  }}
                  className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-all cursor-pointer ${
                    active
                      ? "accent-gradient text-white shadow-md"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="flex-1 text-right">{item.label}</span>
                  {hasUpdateBadge ? (
                    <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500 text-white animate-pulse">
                      تحديث
                    </span>
                  ) : (
                    <span
                      className={`text-[10px] ${
                        active ? "text-white/80" : "text-[var(--text-muted)]"
                      }`}
                    >
                      {item.sub}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Theme Switcher & Version Footer */}
        <div className="p-4 border-t border-[var(--border-subtle)] space-y-3">
          <div className="grid grid-cols-3 gap-1 p-1 rounded-xl elevated">
            {(
              [
                { k: "dark", label: "داكن", icon: Moon },
                { k: "light", label: "فاتح", icon: Sun },
                { k: "system", label: "النظام", icon: Monitor },
              ] as const
            ).map((opt) => {
              const Icon = opt.icon;
              const active = settings.theme === opt.k;
              return (
                <button
                  key={opt.k}
                  onClick={() => handleQuickThemeChange(opt.k)}
                  className={`flex items-center justify-center gap-1 py-1.5 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors ${
                    active
                      ? "accent-gradient text-white"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {opt.label}
                </button>
              );
            })}
          </div>
          <button
            onClick={openUpdatesTab}
            className="w-full text-[11px] text-center text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
          >
            v{settings.app_version} • Windows Native
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col overflow-hidden">
        {/* Dismissible Auto-Update Notification Banner */}
        {latestUpdate?.update_available && !bannerDismissed && (
          <div className="px-6 py-2.5 bg-emerald-600/15 border-b border-emerald-500/30 flex items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 text-emerald-300 font-semibold">
              <Download className="w-4 h-4" />
              <span>
                يتوفر تحديث جديد للبرنامج: <strong>v{latestUpdate.latest_version}</strong> — يمكنك التحديث مباشرة مع حفظ نسخة احتياطية تلقائية لبياناتك.
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button onClick={openUpdatesTab} className="btn-success !py-1 !px-3 text-xs">
                التحديث الآن
              </button>
              <button
                onClick={() => setBannerDismissed(true)}
                className="p-1 rounded hover:bg-white/10 text-emerald-300 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        <main className="flex-1 overflow-y-auto p-6 lg:p-8">
          <div className="max-w-7xl mx-auto">
            {activeView === "dashboard" && (
              <DashboardView
                onNavigate={setActiveView}
                onOpenRenamer={() => setRenamerOpen(true)}
                onNotify={notify}
              />
            )}
            {activeView === "clients" && (
              <ClientsView onOpenRenamer={() => setRenamerOpen(true)} onNotify={notify} />
            )}
            {activeView === "organizer" && (
              <OrganizerView onOpenRenamer={() => setRenamerOpen(true)} onNotify={notify} />
            )}
            {activeView === "reviews" && <ReviewBoardView onNotify={notify} />}
            {activeView === "favorites" && <FavoritesView onNotify={notify} />}
            {activeView === "recents" && <RecentsView onNotify={notify} />}
            {activeView === "cleaner" && <TempCleanerView onNotify={notify} />}
            {activeView === "templates" && <TemplateGeneratorView onNotify={notify} />}
            {activeView === "settings" && (
              <SettingsView
                settings={settings}
                onSettingsUpdated={handleSettingsUpdated}
                latestUpdate={latestUpdate}
                onUpdateChecked={setLatestUpdate}
                initialTab={settingsTab}
                onNotify={notify}
              />
            )}
          </div>
        </main>
      </div>

      <ChronologicalRenamerModal
        open={renamerOpen}
        onClose={() => setRenamerOpen(false)}
        onNotify={notify}
      />

      <ToastContainer
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </div>
  );
};

export default App;
