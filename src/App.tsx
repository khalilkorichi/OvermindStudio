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
  Sun,
  Moon,
  Monitor,
  Layers,
} from "lucide-react";
import { api } from "./api";
import type { ThemeMode, ToastMessage, ViewKey } from "./types";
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

const NAV_ITEMS: { key: ViewKey; label: string; sub: string; icon: React.FC<{ className?: string }> }[] = [
  { key: "dashboard", label: "الرئيسية", sub: "Dashboard", icon: LayoutDashboard },
  { key: "clients", label: "ملفات العملاء", sub: "Clients Hub", icon: Users },
  { key: "organizer", label: "المنظم الذكي", sub: "AI Organizer", icon: Sparkles },
  { key: "reviews", label: "اعتماد التصاميم", sub: "Review Board", icon: ClipboardCheck },
  { key: "favorites", label: "المفضلة", sub: "Favorites", icon: Star },
  { key: "recents", label: "الأخيرة", sub: "Recents", icon: Clock },
  { key: "cleaner", label: "منظف المؤقتات", sub: "Temp Cleaner", icon: Trash2 },
  { key: "templates", label: "منشئ القوالب", sub: "Templates", icon: FolderKanban },
];

function applyThemeClass(mode: ThemeMode) {
  const html = document.documentElement;
  if (mode === "dark") {
    html.classList.add("dark");
  } else if (mode === "light") {
    html.classList.remove("dark");
  } else {
    const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    html.classList.toggle("dark", prefersDark);
  }
}

export const App: React.FC = () => {
  const [activeView, setActiveView] = useState<ViewKey>("dashboard");
  const [theme, setTheme] = useState<ThemeMode>("dark");
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [renamerOpen, setRenamerOpen] = useState(false);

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

  useEffect(() => {
    api
      .getSettings()
      .then((s) => {
        const mode = (s.theme as ThemeMode) || "dark";
        setTheme(mode);
        applyThemeClass(mode);
      })
      .catch(() => applyThemeClass("dark"));
  }, []);

  const handleThemeChange = (mode: ThemeMode) => {
    setTheme(mode);
    applyThemeClass(mode);
    api.saveSettings({ theme: mode }).catch(() => {});
  };

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[var(--bg-app)] text-[var(--text-primary)]">
      {/* RTL Right Sidebar */}
      <aside className="w-64 shrink-0 bg-[var(--bg-sidebar)] border-l border-[var(--border-subtle)] flex flex-col justify-between">
        <div>
          {/* Brand Header */}
          <div className="px-5 py-5 border-b border-[var(--border-subtle)] flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-500 to-blue-600 text-white flex items-center justify-center shadow-lg">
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
              return (
                <button
                  key={item.key}
                  onClick={() => setActiveView(item.key)}
                  className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-all cursor-pointer ${
                    active
                      ? "bg-gradient-to-l from-indigo-600 to-blue-600 text-white shadow-md shadow-indigo-500/20"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="flex-1 text-right">{item.label}</span>
                  <span
                    className={`text-[10px] ${
                      active ? "text-indigo-100/80" : "text-[var(--text-muted)]"
                    }`}
                  >
                    {item.sub}
                  </span>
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
              const active = theme === opt.k;
              return (
                <button
                  key={opt.k}
                  onClick={() => handleThemeChange(opt.k)}
                  className={`flex items-center justify-center gap-1 py-1.5 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors ${
                    active
                      ? "bg-indigo-600 text-white"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {opt.label}
                </button>
              );
            })}
          </div>
          <div className="text-[11px] text-center text-[var(--text-muted)]">
            v1.0.0-rust • Windows Native
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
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
        </div>
      </main>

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
