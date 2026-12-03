import type { AppLanguage } from "./types";

const DICT = {
  ar: {
    appTitle: "إدارة مساحة العمل",
    dashboard: "الرئيسية",
    clients: "ملفات العملاء",
    organizer: "المنظم الذكي",
    reviews: "اعتماد التصاميم",
    workspace: "المهام والوقت",
    favorites: "المفضلة",
    recents: "الأخيرة",
    cleaner: "منظف المؤقتات",
    templates: "منشئ القوالب",
    settings: "الإعدادات",
    dark: "داكن",
    light: "فاتح",
    system: "النظام",
    commandPaletteHint: "بحث سريع وأوامر (Ctrl+K)",
    collapseSidebar: "طي الشريط الجانبي",
    expandSidebar: "توسيع الشريط الجانبي",
    updateBadge: "تحديث",
    updateNow: "التحديث الآن",
  },
  en: {
    appTitle: "Workspace Manager",
    dashboard: "Dashboard",
    clients: "Clients Hub",
    organizer: "AI Organizer",
    reviews: "Review Board",
    workspace: "Tasks & Time",
    favorites: "Favorites",
    recents: "Recents",
    cleaner: "Temp Cleaner",
    templates: "Templates",
    settings: "Settings",
    dark: "Dark",
    light: "Light",
    system: "System",
    commandPaletteHint: "Quick Search & Commands (Ctrl+K)",
    collapseSidebar: "Collapse Sidebar",
    expandSidebar: "Expand Sidebar",
    updateBadge: "Update",
    updateNow: "Update Now",
  },
} as const;

export type I18nKey = keyof typeof DICT.ar;

export function tr(lang: AppLanguage | string, key: I18nKey): string {
  const table = lang === "en" ? DICT.en : DICT.ar;
  return table[key] ?? DICT.ar[key];
}
