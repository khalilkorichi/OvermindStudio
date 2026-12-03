import React, { useState } from "react";
import { Sparkles, FolderOpen, KeyRound, Palette, CheckCircle2 } from "lucide-react";
import { api } from "../api";
import type { AppLanguage, PublicSettings, ThemeMode } from "../types";
import { Modal } from "./Modal";

export const OnboardingModal: React.FC<{
  open: boolean;
  settings: PublicSettings;
  onComplete: (next: PublicSettings) => void;
  onNotify: (msg: string, level?: "info" | "success" | "warning" | "error") => void;
}> = ({ open, settings, onComplete, onNotify }) => {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [masterPath, setMasterPath] = useState(settings.master_clients_path);
  const [geminiKey, setGeminiKey] = useState("");
  const [theme, setTheme] = useState<ThemeMode>(settings.theme);
  const [language, setLanguage] = useState<AppLanguage>(settings.language || "ar");
  const [saving, setSaving] = useState(false);

  const finish = async () => {
    setSaving(true);
    try {
      const updated = await api.saveSettings({
        master_clients_path: masterPath.trim() || undefined,
        gemini_api_key: geminiKey.trim() || undefined,
        theme,
        language,
        onboarding_completed: true,
        last_seen_version: settings.app_version,
      });
      onComplete(updated);
      onNotify("مرحباً بك في Overmind Studio! تم حفظ إعداداتك بنجاح ✨", "success");
    } catch (e) {
      onNotify(`فشل حفظ الإعدادات: ${e}`, "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      title="مرحباً بك في Overmind Studio ✨"
      subtitle={`خطوة ${step} من 3 — إعداد سريع لمساحة عملك`}
      onClose={finish}
      widthClass="max-w-lg"
    >
      <div className="space-y-5">
        {/* Progress Dots */}
        <div className="flex items-center gap-2">
          {[1, 2, 3].map((s) => (
            <div
              key={s}
              className={`h-1.5 flex-1 rounded-full transition-colors ${
                s <= step ? "accent-gradient" : "elevated"
              }`}
            />
          ))}
        </div>

        {step === 1 && (
          <div className="space-y-3">
            <div className="flex items-center gap-2 font-bold text-sm">
              <FolderOpen className="w-5 h-5 text-[var(--accent-1)]" />
              اختر المجلد الرئيسي للعملاء
            </div>
            <p className="text-xs text-[var(--text-muted)]">
              المجلد الذي تجمع فيه مجلدات عملائك (يمكنك تغييره لاحقاً من الإعدادات).
            </p>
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
        )}

        {step === 2 && (
          <div className="space-y-3">
            <div className="flex items-center gap-2 font-bold text-sm">
              <KeyRound className="w-5 h-5 text-[var(--accent-1)]" />
              مفتاح Gemini AI (اختياري)
            </div>
            <p className="text-xs text-[var(--text-muted)]">
              يُستخدم لتصنيف ملفات العملاء دلالياً داخل المنظم الذكي ويُشفر محلياً عبر Windows DPAPI.
            </p>
            <input
              type="password"
              value={geminiKey}
              onChange={(e) => setGeminiKey(e.target.value)}
              className="input-field w-full"
              dir="ltr"
              placeholder="AIzaSy... (اختياري)"
            />
          </div>
        )}

        {step === 3 && (
          <div className="space-y-4">
            <div className="flex items-center gap-2 font-bold text-sm">
              <Palette className="w-5 h-5 text-[var(--accent-1)]" />
              اختر المظهر واللغة المفضلة
            </div>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { k: "dark", label: "داكن" },
                  { k: "light", label: "فاتح" },
                  { k: "system", label: "تلقائي" },
                ] as const
              ).map((m) => (
                <button
                  key={m.k}
                  onClick={() => setTheme(m.k)}
                  className={`py-2.5 rounded-xl border text-xs font-semibold cursor-pointer ${
                    theme === m.k
                      ? "border-[var(--accent-1)] bg-[var(--accent-ring)]"
                      : "border-[var(--border-subtle)]"
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { k: "ar", label: "العربية (RTL)" },
                  { k: "en", label: "English (LTR)" },
                ] as const
              ).map((l) => (
                <button
                  key={l.k}
                  onClick={() => setLanguage(l.k)}
                  className={`py-2.5 rounded-xl border text-xs font-semibold cursor-pointer ${
                    language === l.k
                      ? "border-[var(--accent-1)] bg-[var(--accent-ring)]"
                      : "border-[var(--border-subtle)]"
                  }`}
                >
                  {l.label}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="flex items-center justify-between pt-3 border-t border-[var(--border-subtle)]">
          <button onClick={finish} className="btn-secondary text-xs">
            تخطي
          </button>
          <div className="flex gap-2">
            {step > 1 && (
              <button
                onClick={() => setStep((s) => (s === 3 ? 2 : 1))}
                className="btn-secondary text-xs"
              >
                السابق
              </button>
            )}
            {step < 3 ? (
              <button
                onClick={() => setStep((s) => (s === 1 ? 2 : 3))}
                className="btn-primary text-xs"
              >
                <Sparkles className="w-3.5 h-3.5" />
                التالي
              </button>
            ) : (
              <button onClick={finish} disabled={saving} className="btn-success text-xs">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {saving ? "جاري الحفظ..." : "بدء الاستخدام"}
              </button>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
};
