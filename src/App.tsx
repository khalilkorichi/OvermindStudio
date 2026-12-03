import React, { useState, useEffect, useCallback } from "react";
import {
  LayoutDashboard,
  Users,
  Sparkles,
  ClipboardCheck,
  CheckSquare,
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
  Search,
  PanelRightClose,
  PanelRightOpen,
} from "lucide-react";
import { listen } from "@tauri-apps/api/event";
import { api } from "./api";
import { tr, type I18nKey } from "./i18n";
import type {
  AccentColor,
  AppLanguage,
  NewReviewFileEvent,
  PublicSettings,
  ThemeMode,
  ToastAction,
  ToastMessage,
  UiScale,
  UpdateCheckResult,
  ViewKey,
} from "./types";
import { ToastContainer } from "./components/Toast";
import { ChronologicalRenamerModal } from "./components/ChronologicalRenamerModal";
import { CommandPalette } from "./components/CommandPalette";
import { OnboardingModal } from "./components/OnboardingModal";
import { WhatsNewModal } from "./components/WhatsNewModal";
import { DashboardView } from "./views/DashboardView";
import { ClientsView } from "./views/ClientsView";
import { OrganizerView } from "./views/OrganizerView";
import { ReviewBoardView } from "./views/ReviewBoardView";
import { WorkspaceToolsView } from "./views/WorkspaceToolsView";
import { FavoritesView } from "./views/FavoritesView";
import { RecentsView } from "./views/RecentsView";
import { TempCleanerView } from "./views/TempCleanerView";
import { TemplateGeneratorView } from "./views/TemplateGeneratorView";
import { SettingsView } from "./views/SettingsView";

const NAV_ITEMS: { key: ViewKey; i18nKey: I18nKey; sub: string; icon: React.FC<{ className?: string }> }[] = [
  { key: "dashboard", i18nKey: "dashboard", sub: "Dashboard", icon: LayoutDashboard },
  { key: "clients", i18nKey: "clients", sub: "Clients Hub", icon: Users },
  { key: "organizer", i18nKey: "organizer", sub: "AI Organizer", icon: Sparkles },
  { key: "reviews", i18nKey: "reviews", sub: "Review Board", icon: ClipboardCheck },
  { key: "workspace", i18nKey: "workspace", sub: "Tasks & Time", icon: CheckSquare },
  { key: "favorites", i18nKey: "favorites", sub: "Favorites", icon: Star },
  { key: "recents", i18nKey: "recents", sub: "Recents", icon: Clock },
  { key: "cleaner", i18nKey: "cleaner", sub: "Temp Cleaner", icon: Trash2 },
  { key: "templates", i18nKey: "templates", sub: "Templates", icon: FolderKanban },
  { key: "settings", i18nKey: "settings", sub: "Settings", icon: Settings },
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
  language: "ar",
  onboarding_completed: true,
  backup_schedule: "off",
  backup_external_dir: "",
  last_scheduled_backup: "",
  last_seen_version: "",
  data_dir: "",
  app_version: "1.6.0",
};

function applyVisualSettings(
  theme: ThemeMode,
  accent: AccentColor,
  scale: UiScale,
  language: AppLanguage
) {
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
  html.setAttribute("lang", language === "en" ? "en" : "ar");
  html.setAttribute("dir", language === "en" ? "ltr" : "rtl");
}

export const App: React.FC = () => {
  const [activeView, setActiveView] = useState<ViewKey>("dashboard");
  const [mountedViews, setMountedViews] = useState<Set<ViewKey>>(
    () => new Set<ViewKey>(["dashboard", "organizer"])
  );
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(
    () => localStorage.getItem("sidebar_collapsed") === "true"
  );
  const [settingsTab, setSettingsTab] = useState<"general" | "ai" | "backups" | "updates">("general");
  const [settings, setSettings] = useState<PublicSettings>(DEFAULT_SETTINGS);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [renamerOpen, setRenamerOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);
  const [newClientSignal, setNewClientSignal] = useState(0);

  const [latestUpdate, setLatestUpdate] = useState<UpdateCheckResult | null>(null);
  const [bannerDismissed, setBannerDismissed] = useState(false);

  const navigate = useCallback((view: ViewKey) => {
    setActiveView(view);
    setMountedViews((prev) => {
      if (prev.has(view)) return prev;
      const next = new Set(prev);
      next.add(view);
      return next;
    });
  }, []);

  const notify = useCallback(
    (
      message: string,
      level: "info" | "success" | "warning" | "error" = "info",
      action?: ToastAction
    ) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev, { id, message, level, action }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, action ? 7500 : 4500);
    },
    []
  );

  const handleSettingsUpdated = useCallback((next: PublicSettings) => {
    setSettings(next);
    applyVisualSettings(next.theme, next.accent_color, next.ui_scale, next.language || "ar");
  }, []);

  // Persist sidebar collapsed state
  useEffect(() => {
    localStorage.setItem("sidebar_collapsed", String(sidebarCollapsed));
  }, [sidebarCollapsed]);

  // Global keyboard shortcuts: Ctrl+K (Palette), Ctrl+N (New Client), Ctrl+1..9 (Switch views)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      const key = e.key.toLowerCase();
      if (key === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (key === "n") {
        e.preventDefault();
        navigate("clients");
        setNewClientSignal((n) => n + 1);
      } else if (key >= "1" && key <= "9") {
        const idx = Number(key) - 1;
        const target = NAV_ITEMS[idx];
        if (target) {
          e.preventDefault();
          navigate(target.key);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigate]);

  // Load persisted settings, onboarding, What's New, and post-update status on boot
  useEffect(() => {
    api
      .getSettings()
      .then((s) => {
        handleSettingsUpdated(s);
        if (!s.onboarding_completed) {
          setOnboardingOpen(true);
        } else if (s.last_seen_version && s.last_seen_version !== s.app_version) {
          setWhatsNewOpen(true);
        } else if (!s.last_seen_version) {
          api.saveSettings({ last_seen_version: s.app_version }).catch(() => {});
        }
      })
      .catch(() => applyVisualSettings("dark", "indigo", "normal", "ar"));

    api
      .takeLastUpdateStatus()
      .then((res) => {
        if (!res) return;
        if (res.status === "success") {
          notify(`تم تحديث البرنامج بنجاح إلى الإصدار v${res.to_version} ✨`, "success");
          setWhatsNewOpen(true);
        } else {
          notify(
            `تعذر إتمام التحديث وتمت استعادة الإصدار السابق بأمان: ${res.error ?? "خطأ غير معروف"}`,
            "warning"
          );
        }
      })
      .catch(() => {});
  }, [handleSettingsUpdated, notify]);

  // Real-time watcher notification when a new design arrives in 02_In_Review
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    listen<NewReviewFileEvent>("new-review-file", (event) => {
      const ev = event.payload;
      notify(
        `وصل تصميم جديد للمراجعة (${ev.client_name}): ${ev.filename}`,
        "info",
        {
          label: "فتح المراجعات",
          onClick: () => navigate("reviews"),
        }
      );
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, [notify, navigate]);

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
    navigate("settings");
  };

  const lang = settings.language || "ar";

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[var(--bg-app)] text-[var(--text-primary)]">
      {/* Collapsible Sidebar */}
      <aside
        className={`${
          sidebarCollapsed ? "w-[74px]" : "w-64"
        } shrink-0 bg-[var(--bg-sidebar)] border-l border-[var(--border-subtle)] flex flex-col justify-between transition-all duration-200`}
      >
        <div className="overflow-y-auto overflow-x-hidden">
          {/* Brand Header */}
          <div className="px-4 py-4 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl accent-gradient text-white flex items-center justify-center shadow-lg shrink-0">
                <Layers className="w-5 h-5" />
              </div>
              {!sidebarCollapsed && (
                <div className="min-w-0">
                  <div className="font-bold text-sm leading-tight truncate">
                    {tr(lang, "appTitle")}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)] mt-0.5 truncate">
                    Overmind Studio • Rust
                  </div>
                </div>
              )}
            </div>
            <button
              onClick={() => setSidebarCollapsed((v) => !v)}
              aria-label={sidebarCollapsed ? tr(lang, "expandSidebar") : tr(lang, "collapseSidebar")}
              title={sidebarCollapsed ? tr(lang, "expandSidebar") : tr(lang, "collapseSidebar")}
              className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] cursor-pointer shrink-0"
            >
              {sidebarCollapsed ? (
                <PanelRightOpen className="w-4 h-4" />
              ) : (
                <PanelRightClose className="w-4 h-4" />
              )}
            </button>
          </div>

          {/* Command Palette Trigger */}
          <div className="px-3 pt-3">
            <button
              onClick={() => setPaletteOpen(true)}
              aria-label={tr(lang, "commandPaletteHint")}
              title={tr(lang, "commandPaletteHint")}
              className={`w-full flex items-center ${
                sidebarCollapsed ? "justify-center px-2" : "justify-between px-3"
              } py-2 rounded-xl elevated text-xs text-[var(--text-muted)] hover:border-[var(--accent-1)] cursor-pointer transition-colors`}
            >
              <span className="flex items-center gap-2 truncate">
                <Search className="w-3.5 h-3.5 shrink-0" />
                {!sidebarCollapsed && <span>{tr(lang, "commandPaletteHint")}</span>}
              </span>
            </button>
          </div>

          {/* Navigation */}
          <nav className="p-3 space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeView === item.key;
              const hasUpdateBadge = item.key === "settings" && !!latestUpdate?.update_available;
              const label = tr(lang, item.i18nKey);
              return (
                <button
                  key={item.key}
                  onClick={() => {
                    if (item.key === "settings") setSettingsTab("general");
                    navigate(item.key);
                  }}
                  title={sidebarCollapsed ? label : undefined}
                  aria-label={label}
                  className={`w-full flex items-center ${
                    sidebarCollapsed ? "justify-center px-2" : "gap-3 px-3.5"
                  } py-2.5 rounded-xl text-sm font-medium transition-all cursor-pointer relative ${
                    active
                      ? "accent-gradient text-white shadow-md"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  {!sidebarCollapsed && (
                    <>
                      <span className="flex-1 text-start truncate">{label}</span>
                      {hasUpdateBadge ? (
                        <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500 text-white animate-pulse">
                          {tr(lang, "updateBadge")}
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
                    </>
                  )}
                  {sidebarCollapsed && hasUpdateBadge && (
                    <span className="w-2 h-2 rounded-full bg-emerald-400 absolute top-1.5 left-1.5" />
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Theme Switcher & Version Footer */}
        <div className="p-3 border-t border-[var(--border-subtle)] space-y-2.5">
          {!sidebarCollapsed ? (
            <div className="grid grid-cols-3 gap-1 p-1 rounded-xl elevated">
              {(
                [
                  { k: "dark", i18nKey: "dark" as I18nKey, icon: Moon },
                  { k: "light", i18nKey: "light" as I18nKey, icon: Sun },
                  { k: "system", i18nKey: "system" as I18nKey, icon: Monitor },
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
                    {tr(lang, opt.i18nKey)}
                  </button>
                );
              })}
            </div>
          ) : (
            <button
              onClick={() =>
                handleQuickThemeChange(settings.theme === "dark" ? "light" : "dark")
              }
              aria-label="تبديل المظهر"
              className="w-full py-2 rounded-xl elevated flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              {settings.theme === "dark" ? (
                <Moon className="w-4 h-4" />
              ) : (
                <Sun className="w-4 h-4" />
              )}
            </button>
          )}
          <button
            onClick={openUpdatesTab}
            className="w-full text-[11px] text-center text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
          >
            {sidebarCollapsed ? `v${settings.app_version}` : `v${settings.app_version} • Windows Native`}
          </button>
        </div>
      </aside>

      {/* Main Content Area (Keep-Alive Mounted Views!) */}
      <div className="flex-1 flex flex-col overflow-hidden">
        {latestUpdate?.update_available && !bannerDismissed && (
          <div className="px-6 py-2.5 bg-emerald-600/15 border-b border-emerald-500/30 flex items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300 font-semibold">
              <Download className="w-4 h-4" />
              <span>
                يتوفر تحديث جديد للبرنامج: <strong>v{latestUpdate.latest_version}</strong> — يمكنك التحديث مباشرة مع حفظ نسخة احتياطية تلقائية لبياناتك.
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button onClick={openUpdatesTab} className="btn-success !py-1 !px-3 text-xs">
                {tr(lang, "updateNow")}
              </button>
              <button
                onClick={() => setBannerDismissed(true)}
                aria-label="إغلاق الشريط"
                className="p-1 rounded hover:bg-white/10 text-emerald-700 dark:text-emerald-300 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        <main className="flex-1 overflow-y-auto p-6 lg:p-8">
          <div className="max-w-7xl mx-auto">
            <div className={activeView === "dashboard" ? "" : "hidden"}>
              {mountedViews.has("dashboard") && (
                <DashboardView
                  onNavigate={navigate}
                  onOpenRenamer={() => setRenamerOpen(true)}
                  onNotify={notify}
                />
              )}
            </div>
            <div className={activeView === "clients" ? "" : "hidden"}>
              {mountedViews.has("clients") && (
                <ClientsView
                  onOpenRenamer={() => setRenamerOpen(true)}
                  onNotify={notify}
                  openNewSignal={newClientSignal}
                />
              )}
            </div>
            <div className={activeView === "organizer" ? "" : "hidden"}>
              {mountedViews.has("organizer") && (
                <OrganizerView onOpenRenamer={() => setRenamerOpen(true)} onNotify={notify} />
              )}
            </div>
            <div className={activeView === "reviews" ? "" : "hidden"}>
              {mountedViews.has("reviews") && <ReviewBoardView onNotify={notify} />}
            </div>
            <div className={activeView === "workspace" ? "" : "hidden"}>
              {mountedViews.has("workspace") && <WorkspaceToolsView onNotify={notify} />}
            </div>
            <div className={activeView === "favorites" ? "" : "hidden"}>
              {mountedViews.has("favorites") && <FavoritesView onNotify={notify} />}
            </div>
            <div className={activeView === "recents" ? "" : "hidden"}>
              {mountedViews.has("recents") && <RecentsView onNotify={notify} />}
            </div>
            <div className={activeView === "cleaner" ? "" : "hidden"}>
              {mountedViews.has("cleaner") && <TempCleanerView onNotify={notify} />}
            </div>
            <div className={activeView === "templates" ? "" : "hidden"}>
              {mountedViews.has("templates") && <TemplateGeneratorView onNotify={notify} />}
            </div>
            <div className={activeView === "settings" ? "" : "hidden"}>
              {mountedViews.has("settings") && (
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
          </div>
        </main>
      </div>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onNavigate={navigate}
        onOpenRenamer={() => setRenamerOpen(true)}
        onNewClient={() => {
          navigate("clients");
          setNewClientSignal((n) => n + 1);
        }}
        onNotify={notify}
      />

      <OnboardingModal
        open={onboardingOpen}
        settings={settings}
        onComplete={(next) => {
          handleSettingsUpdated(next);
          setOnboardingOpen(false);
        }}
        onNotify={notify}
      />

      <WhatsNewModal
        open={whatsNewOpen}
        version={settings.app_version}
        notes={latestUpdate?.release_notes ?? ""}
        onClose={() => {
          setWhatsNewOpen(false);
          api.saveSettings({ last_seen_version: settings.app_version }).catch(() => {});
        }}
      />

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
