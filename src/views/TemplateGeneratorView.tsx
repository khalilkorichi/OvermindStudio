import React, { useEffect, useState, useCallback } from "react";
import { FolderKanban, Rocket, FolderOpen, Plus, Save, UploadCloud } from "lucide-react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { api } from "../api";
import type { TemplateInfo, TemplatePreview } from "../types";
import { Modal } from "../components/Modal";

const SAMPLE_YAML = `- 00_Briefing
- 01_Assets:
  - Photos
  - Vectors
- 02_Design_WIP
- 03_Review
- 04_Final_Delivery
- _TEMP
`;

export const TemplateGeneratorView: React.FC<{
  onNotify: (msg: string, level?: "info" | "success" | "warning" | "error") => void;
}> = ({ onNotify }) => {
  const [templates, setTemplates] = useState<TemplateInfo[]>([]);
  const [selectedPath, setSelectedPath] = useState("");
  const [preview, setPreview] = useState<TemplatePreview | null>(null);
  const [targetDir, setTargetDir] = useState("");
  const [dragging, setDragging] = useState(false);

  const [newModalOpen, setNewModalOpen] = useState(false);
  const [newTplName, setNewTplName] = useState("");
  const [newTplYaml, setNewTplYaml] = useState(SAMPLE_YAML);

  const loadTemplates = useCallback(async () => {
    try {
      const list = await api.getTemplates();
      setTemplates(list);
      if (list.length > 0 && !selectedPath) {
        setSelectedPath(list[0].path);
      }
      const settings = await api.getSettings();
      if (settings.default_template_path && !targetDir) {
        setTargetDir(settings.default_template_path);
      }
    } catch (e) {
      onNotify(`فشل تحميل القوالب: ${e}`, "error");
    }
  }, [selectedPath, targetDir, onNotify]);

  useEffect(() => {
    loadTemplates();
  }, [loadTemplates]);

  useEffect(() => {
    if (!selectedPath) return;
    api
      .getTemplatePreview(selectedPath)
      .then(setPreview)
      .catch((e) => onNotify(`تعذر معاينة القالب: ${e}`, "error"));
  }, [selectedPath, onNotify]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    getCurrentWebview()
      .onDragDropEvent((event) => {
        if (event.payload.type === "over") setDragging(true);
        else if (event.payload.type === "leave") setDragging(false);
        else if (event.payload.type === "drop") {
          setDragging(false);
          const first = event.payload.paths[0];
          if (first) setTargetDir(first);
        }
      })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const handleGenerate = async () => {
    if (!selectedPath || !targetDir.trim()) {
      onNotify("يرجى اختيار القالب ومجلد الوجهة أولاً", "warning");
      return;
    }
    try {
      const count = await api.generateFromTemplate(selectedPath, targetDir);
      onNotify(`تم إنشاء ${count} مجلد بنجاح داخل الوجهة 🚀`, "success");
      await api.openPath(targetDir).catch(() => {});
    } catch (e) {
      onNotify(`فشل توليد القالب: ${e}`, "error");
    }
  };

  const handleSetDefault = async () => {
    if (!targetDir.trim()) return;
    await api.saveSettings({ default_template_path: targetDir });
    onNotify("تم حفظ المسار كافتراضي لمنشئ القوالب", "success");
  };

  const handleCreateCustom = async () => {
    if (!newTplName.trim()) {
      onNotify("يرجى إدخال اسم القالب", "warning");
      return;
    }
    try {
      const created = await api.createCustomTemplate(newTplName, newTplYaml);
      onNotify(`تم إنشاء القالب "${created.name}" بنجاح`, "success");
      setNewModalOpen(false);
      setNewTplName("");
      await loadTemplates();
      setSelectedPath(created.path);
    } catch (e) {
      onNotify(`خطأ في القالب: ${e}`, "error");
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <FolderKanban className="w-6 h-6 text-indigo-400" />
            منشئ هياكل القوالب (YAML Templates)
          </h1>
          <p className="text-sm text-[var(--text-muted)] mt-0.5">
            قوالب احترافية جاهزة لتصميم الهوية، حملات السوشيال ميديا، VFX، والمونتاج
          </p>
        </div>
        <button onClick={() => setNewModalOpen(true)} className="btn-secondary">
          <Plus className="w-4 h-4 text-indigo-400" />
          إنشاء قالب YAML جديد
        </button>
      </div>

      {/* Target Directory Bar */}
      <div
        className={`card p-4 space-y-3 transition-colors ${
          dragging ? "!border-indigo-500 bg-indigo-500/10" : ""
        }`}
      >
        <div className="flex items-center justify-between">
          <label className="text-xs font-semibold">مجلد الوجهة (يمكنك سحب وإفلت المجلد هنا)</label>
          <span className="text-[11px] text-[var(--text-muted)] flex items-center gap-1">
            <UploadCloud className="w-3.5 h-3.5" />
            يدعم السحب والإفلات
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            value={targetDir}
            onChange={(e) => setTargetDir(e.target.value)}
            className="input-field flex-1 min-w-[240px]"
            dir="ltr"
            placeholder="D:\Projects\NewCampaign"
          />
          <button
            onClick={async () => {
              const p = await api.pickFolder("اختر مجلد الوجهة");
              if (p) setTargetDir(p);
            }}
            className="btn-secondary"
          >
            <FolderOpen className="w-4 h-4" />
            استعراض
          </button>
          <button onClick={handleSetDefault} className="btn-secondary">
            <Save className="w-4 h-4" />
            تعيين كافتراضي
          </button>
        </div>
      </div>

      {/* Split: Templates list + Live Tree Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-5">
        <div className="lg:col-span-2 card p-4 space-y-2">
          <div className="text-xs font-semibold text-[var(--text-muted)] mb-2">
            اختر القالب ({templates.length})
          </div>
          {templates.map((t) => {
            const active = t.path === selectedPath;
            return (
              <button
                key={t.id}
                onClick={() => setSelectedPath(t.path)}
                className={`w-full text-right px-3.5 py-3 rounded-xl border transition-all cursor-pointer flex items-center justify-between ${
                  active
                    ? "border-indigo-500 bg-indigo-500/15 text-indigo-300"
                    : "border-[var(--border-subtle)] hover:border-indigo-500/40"
                }`}
              >
                <span className="font-semibold text-sm">{t.name}</span>
                <span className="text-xs px-2 py-0.5 rounded-md elevated text-[var(--text-muted)]">
                  {t.folder_count} مجلد
                </span>
              </button>
            );
          })}
        </div>

        <div className="lg:col-span-3 card p-5 flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-bold text-sm">معاينة شجرة المجلدات</h3>
              {preview && (
                <span className="text-xs text-[var(--text-muted)]">
                  {preview.folders.length} مجلد سيتم إنشاؤها
                </span>
              )}
            </div>
            <pre
              dir="ltr"
              className="elevated rounded-xl p-4 text-xs font-mono leading-6 overflow-x-auto max-h-[340px] overflow-y-auto text-indigo-300"
            >
              {preview?.ascii_tree ?? "اختر قالباً للمعاينة..."}
            </pre>
          </div>
          <div className="flex justify-end">
            <button onClick={handleGenerate} className="btn-primary !px-6 !py-2.5">
              <Rocket className="w-4 h-4" />
              إنشاء المجلدات الآن
            </button>
          </div>
        </div>
      </div>

      <Modal
        open={newModalOpen}
        title="إنشاء قالب YAML مخصص"
        onClose={() => setNewModalOpen(false)}
      >
        <div className="space-y-4">
          <div>
            <label className="block text-xs font-semibold mb-1.5">اسم القالب</label>
            <input
              value={newTplName}
              onChange={(e) => setNewTplName(e.target.value)}
              className="input-field w-full"
              placeholder="مثال: 07-Motion-Graphics"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">هيكل YAML</label>
            <textarea
              value={newTplYaml}
              onChange={(e) => setNewTplYaml(e.target.value)}
              rows={10}
              dir="ltr"
              className="input-field w-full font-mono text-xs"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button onClick={() => setNewModalOpen(false)} className="btn-secondary">إلغاء</button>
            <button onClick={handleCreateCustom} className="btn-primary">حفظ القالب</button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
