import React, { useEffect, useMemo, useRef, useState } from "react";
import { Search, Users, Star, Compass, Zap, FolderOpen, ArrowUpDown, Plus } from "lucide-react";
import { api } from "../api";
import type { ClientRecord, FavoriteRecord, ViewKey } from "../types";

interface PaletteItem {
  id: string;
  group: string;
  title: string;
  subtitle?: string;
  icon: React.ReactNode;
  run: () => void;
}

export const CommandPalette: React.FC<{
  open: boolean;
  onClose: () => void;
  onNavigate: (view: ViewKey) => void;
  onOpenRenamer: () => void;
  onNewClient: () => void;
  onNotify: (msg: string, level?: "info" | "success" | "warning" | "error") => void;
}> = ({ open, onClose, onNavigate, onOpenRenamer, onNewClient, onNotify }) => {
  const [query, setQuery] = useState("");
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [favorites, setFavorites] = useState<FavoriteRecord[]>([]);
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActiveIdx(0);
    setTimeout(() => inputRef.current?.focus(), 30);
    Promise.all([api.listClients(), api.listFavorites()])
      .then(([c, f]) => {
        setClients(c);
        setFavorites(f);
      })
      .catch(() => {});
  }, [open]);

  const items = useMemo<PaletteItem[]>(() => {
    const navItems: PaletteItem[] = [
      { id: "nav-dashboard", group: "التنقل", title: "لوحة القيادة التنفيذية (Dashboard)", subtitle: "Ctrl+1", icon: <Compass className="w-4 h-4 text-indigo-400" />, run: () => onNavigate("dashboard") },
      { id: "nav-clients", group: "التنقل", title: "مركز ملفات العملاء (Clients Hub)", subtitle: "Ctrl+2", icon: <Compass className="w-4 h-4 text-indigo-400" />, run: () => onNavigate("clients") },
      { id: "nav-organizer", group: "التنقل", title: "المنظم الذكي بالذكاء الاصطناعي (AI Organizer)", subtitle: "Ctrl+3", icon: <Compass className="w-4 h-4 text-indigo-400" />, run: () => onNavigate("organizer") },
      { id: "nav-reviews", group: "التنقل", title: "لوحة اعتماد التصاميم (Review Board)", subtitle: "Ctrl+4", icon: <Compass className="w-4 h-4 text-indigo-400" />, run: () => onNavigate("reviews") },
      { id: "nav-workspace", group: "التنقل", title: "المهام والتقويم وتتبع الوقت (Tasks & Time)", subtitle: "Ctrl+5", icon: <Compass className="w-4 h-4 text-indigo-400" />, run: () => onNavigate("workspace") },
      { id: "nav-favorites", group: "التنقل", title: "المفضلة (Favorites)", subtitle: "Ctrl+6", icon: <Compass className="w-4 h-4 text-indigo-400" />, run: () => onNavigate("favorites") },
      { id: "nav-recents", group: "التنقل", title: "النشاط الأخير (Recents)", subtitle: "Ctrl+7", icon: <Compass className="w-4 h-4 text-indigo-400" />, run: () => onNavigate("recents") },
      { id: "nav-cleaner", group: "التنقل", title: "منظف المؤقتات (Temp Cleaner)", subtitle: "Ctrl+8", icon: <Compass className="w-4 h-4 text-indigo-400" />, run: () => onNavigate("cleaner") },
      { id: "nav-templates", group: "التنقل", title: "منشئ القوالب (Templates)", subtitle: "Ctrl+9", icon: <Compass className="w-4 h-4 text-indigo-400" />, run: () => onNavigate("templates") },
      { id: "nav-settings", group: "التنقل", title: "مركز الإعدادات والتحديثات (Settings)", icon: <Compass className="w-4 h-4 text-indigo-400" />, run: () => onNavigate("settings") },
    ];

    const actions: PaletteItem[] = [
      {
        id: "act-new-client",
        group: "أوامر سريعة",
        title: "إنشاء عميل جديد",
        subtitle: "Ctrl+N",
        icon: <Plus className="w-4 h-4 text-emerald-400" />,
        run: onNewClient,
      },
      {
        id: "act-renamer",
        group: "أوامر سريعة",
        title: "فتح معالج الترقيم الزمني للمجلدات",
        icon: <ArrowUpDown className="w-4 h-4 text-cyan-400" />,
        run: onOpenRenamer,
      },
    ];

    const clientItems: PaletteItem[] = clients.map((c) => ({
      id: `client-${c.id}`,
      group: "العملاء",
      title: `${c.name}${c.code ? ` (${c.code})` : ""}`,
      subtitle: c.root_path,
      icon: <Users className="w-4 h-4 text-blue-400" />,
      run: () => {
        api
          .openClientFolder(c.id, c.name, c.root_path)
          .catch((e) => onNotify(String(e), "error"));
      },
    }));

    const favItems: PaletteItem[] = favorites.map((f) => ({
      id: `fav-${f.id}`,
      group: "المفضلة",
      title: f.title,
      subtitle: f.path,
      icon: <Star className="w-4 h-4 text-amber-400" />,
      run: () => {
        api.openPath(f.path).catch((e) => onNotify(String(e), "error"));
      },
    }));

    const all = [...actions, ...clientItems, ...favItems, ...navItems];
    const q = query.trim().toLowerCase();
    if (!q) return all.slice(0, 14);
    return all
      .filter(
        (it) =>
          it.title.toLowerCase().includes(q) ||
          (it.subtitle && it.subtitle.toLowerCase().includes(q)) ||
          it.group.toLowerCase().includes(q)
      )
      .slice(0, 20);
  }, [clients, favorites, query, onNavigate, onOpenRenamer, onNewClient, onNotify]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  if (!open) return null;

  const execute = (item: PaletteItem | undefined) => {
    if (!item) return;
    onClose();
    item.run();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 backdrop-blur-sm pt-20 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl card shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center gap-3">
          <Search className="w-4 h-4 text-[var(--accent-1)] shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") onClose();
              else if (e.key === "ArrowDown") {
                e.preventDefault();
                setActiveIdx((i) => Math.min(items.length - 1, i + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActiveIdx((i) => Math.max(0, i - 1));
              } else if (e.key === "Enter") {
                e.preventDefault();
                execute(items[activeIdx]);
              }
            }}
            placeholder="ابحث عن عميل، مفضلة، شاشة، أو أمر سريع..."
            className="flex-1 bg-transparent outline-none text-sm text-[var(--text-primary)]"
          />
          <kbd className="px-2 py-0.5 rounded text-[10px] elevated text-[var(--text-muted)]">
            ESC
          </kbd>
        </div>

        <div className="max-h-[55vh] overflow-y-auto p-2 space-y-1">
          {items.length === 0 ? (
            <div className="py-8 text-center text-xs text-[var(--text-muted)]">
              لا توجد نتائج مطابقة لـ "{query}"
            </div>
          ) : (
            items.map((it, idx) => {
              const selected = idx === activeIdx;
              return (
                <button
                  key={it.id}
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => execute(it)}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-right cursor-pointer transition-colors ${
                    selected
                      ? "accent-gradient text-white shadow-sm"
                      : "hover:bg-[var(--bg-elevated)] text-[var(--text-primary)]"
                  }`}
                >
                  <span className="shrink-0">{it.icon}</span>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold truncate">{it.title}</div>
                    {it.subtitle && (
                      <div
                        className={`text-[11px] truncate ${
                          selected ? "text-white/80" : "text-[var(--text-muted)]"
                        }`}
                        dir="ltr"
                      >
                        {it.subtitle}
                      </div>
                    )}
                  </div>
                  <span
                    className={`text-[10px] px-2 py-0.5 rounded-md shrink-0 ${
                      selected
                        ? "bg-white/20 text-white"
                        : "elevated text-[var(--text-muted)]"
                    }`}
                  >
                    {it.group}
                  </span>
                  {it.group === "العملاء" && (
                    <FolderOpen className="w-3.5 h-3.5 opacity-70 shrink-0" />
                  )}
                </button>
              );
            })
          )}
        </div>

        <div className="px-4 py-2 border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
          <span className="flex items-center gap-1.5">
            <Zap className="w-3.5 h-3.5 text-[var(--accent-1)]" />
            استخدم الأسهم ↑↓ ثم Enter للتنفيذ الفوري
          </span>
          <span>Ctrl+K</span>
        </div>
      </div>
    </div>
  );
};
