import type { PlannedFileMove } from "../types";

export interface DesignTagBadge {
  label: string;
  bg: string;
  text: string;
  border: string;
}

export function getDesignTypeBadge(item: PlannedFileMove): DesignTagBadge {
  const ext = item.extension.toLowerCase();
  const folder = item.target_rel_folder.toLowerCase();
  const name = item.filename.toLowerCase();

  if (folder.includes("01_logos") || name.includes("logo") || name.includes("شعار")) {
    return {
      label: "شعار / هوية",
      bg: "bg-purple-500/15",
      text: "text-purple-700 dark:text-purple-300",
      border: "border-purple-500/35",
    };
  }
  if (folder.includes("02_fonts") || ["ttf", "otf", "woff", "woff2"].includes(ext)) {
    return {
      label: "خط (Font)",
      bg: "bg-fuchsia-500/15",
      text: "text-fuchsia-700 dark:text-fuchsia-300",
      border: "border-fuchsia-500/35",
    };
  }
  if (folder.includes("04_mockups") || name.includes("mockup")) {
    return {
      label: "موكاب / مرجع",
      bg: "bg-pink-500/15",
      text: "text-pink-700 dark:text-pink-300",
      border: "border-pink-500/35",
    };
  }
  if (["psd", "psb"].includes(ext)) {
    return {
      label: "فوتوشوب PSD",
      bg: "bg-blue-500/15",
      text: "text-blue-700 dark:text-blue-300",
      border: "border-blue-500/35",
    };
  }
  if (["ai", "eps", "cdr"].includes(ext)) {
    return {
      label: "إليستريتور AI",
      bg: "bg-orange-500/15",
      text: "text-orange-700 dark:text-orange-300",
      border: "border-orange-500/35",
    };
  }
  if (ext === "svg") {
    return {
      label: "فيكتور SVG",
      bg: "bg-teal-500/15",
      text: "text-teal-700 dark:text-teal-300",
      border: "border-teal-500/35",
    };
  }
  if (ext === "pdf") {
    return {
      label: "مطبوعات PDF",
      bg: "bg-rose-500/15",
      text: "text-rose-700 dark:text-rose-300",
      border: "border-rose-500/35",
    };
  }
  if (["mp4", "mov", "mkv", "webm", "avi", "aep"].includes(ext)) {
    return {
      label: "فيديو / موشن",
      bg: "bg-cyan-500/15",
      text: "text-cyan-700 dark:text-cyan-300",
      border: "border-cyan-500/35",
    };
  }
  if (folder.includes("03_approved")) {
    return {
      label: "تصميم معتمد",
      bg: "bg-emerald-500/15",
      text: "text-emerald-700 dark:text-emerald-300",
      border: "border-emerald-500/35",
    };
  }
  if (folder.includes("02_in_review")) {
    return {
      label: "تصميم للمراجعة",
      bg: "bg-amber-500/15",
      text: "text-amber-800 dark:text-amber-300",
      border: "border-amber-500/35",
    };
  }
  if (folder.includes("_temp")) {
    return {
      label: "ملف مؤقت",
      bg: "bg-slate-500/20",
      text: "text-slate-700 dark:text-slate-300",
      border: "border-slate-500/35",
    };
  }
  if (item.is_image) {
    return {
      label: `صورة ${ext.toUpperCase()}`,
      bg: "bg-sky-500/15",
      text: "text-sky-700 dark:text-sky-300",
      border: "border-sky-500/35",
    };
  }
  return {
    label: ext ? `ملف ${ext.toUpperCase()}` : "مصدر خام",
    bg: "bg-indigo-500/15",
    text: "text-indigo-700 dark:text-indigo-300",
    border: "border-indigo-500/35",
  };
}

export function getFolderDisplayMeta(segment: string): {
  title: string;
  color: string;
  dot: string;
} {
  const s = segment.trim();
  const map: Record<string, { title: string; color: string; dot: string }> = {
    _Brand_Assets: { title: "الهوية البصرية (_Brand_Assets)", color: "#a855f7", dot: "bg-purple-500" },
    "01_Logos": { title: "الشعارات (01_Logos)", color: "#a855f7", dot: "bg-purple-400" },
    "02_Fonts": { title: "الخطوط (02_Fonts)", color: "#d946ef", dot: "bg-fuchsia-400" },
    "03_Colors_Guidelines": { title: "الألوان والدليل", color: "#ec4899", dot: "bg-pink-400" },
    "04_Mockups_References": { title: "الموكاب والمراجع", color: "#f43f5e", dot: "bg-rose-400" },
    "00_Resources": { title: "المصادر الخام (00_Resources)", color: "#0ea5e9", dot: "bg-sky-400" },
    "01_Sources_PSD": { title: "مصادر فوتوشوب (PSD)", color: "#3b82f6", dot: "bg-blue-500" },
    "01_Sources_AI": { title: "مصادر فيكتور (AI)", color: "#f97316", dot: "bg-orange-500" },
    "02_In_Review": { title: "قيد المراجعة (In Review)", color: "#f59e0b", dot: "bg-amber-500" },
    "03_Approved": { title: "التصاميم المعتمدة (Approved)", color: "#10b981", dot: "bg-emerald-500" },
    _TEMP: { title: "الملفات المؤقتة (_TEMP)", color: "#64748b", dot: "bg-slate-400" },
  };
  if (map[s]) return map[s];
  if (/^20\d{2}$/.test(s)) {
    return { title: `سنة ${s}`, color: "#6366f1", dot: "bg-indigo-500" };
  }
  if (/^\d{2}_[A-Za-z]+$/.test(s)) {
    const monthsAr: Record<string, string> = {
      "01": "يناير",
      "02": "فبراير",
      "03": "مارس",
      "04": "أبريل",
      "05": "مايو",
      "06": "يونيو",
      "07": "يوليو",
      "08": "أغسطس",
      "09": "سبتمبر",
      "10": "أكتوبر",
      "11": "نوفمبر",
      "12": "ديسمبر",
    };
    const m = s.slice(0, 2);
    return {
      title: `${m} - ${monthsAr[m] ?? s}`,
      color: "#38bdf8",
      dot: "bg-sky-400",
    };
  }
  return { title: s, color: "#6366f1", dot: "bg-indigo-400" };
}
