import React, { useEffect, useState, useMemo } from "react";
import {
  Sparkles,
  FolderSearch,
  Settings,
  ArrowUpDown,
  Play,
  FolderTree,
  FolderOpen,
  Search,
  Scissors,
  ClipboardPaste,
  MoveRight,
  Eye,
  ChevronLeft,
  CheckSquare,
  Square,
  Archive,
  Trash2,
  ShieldCheck,
} from "lucide-react";
import { listen } from "@tauri-apps/api/event";
import { api } from "../api";
import type {
  MigrationExecutionResult,
  MigrationPlan,
  MigrationProgressPayload,
  PlannedFileMove,
  ScannedClientFolder,
} from "../types";
import { Modal } from "../components/Modal";
import { Pagination } from "../components/Pagination";
import { ThumbImage } from "../components/ThumbImage";

export const OrganizerView: React.FC<{
  onOpenRenamer: () => void;
  onNotify: (msg: string, level?: "info" | "success" | "warning" | "error") => void;
}> = ({ onOpenRenamer, onNotify }) => {
  const [scannedClients, setScannedClients] = useState<ScannedClientFolder[]>([]);
  const [activeClient, setActiveClient] = useState<ScannedClientFolder | null>(null);
  const [plan, setPlan] = useState<MigrationPlan | null>(null);
  const [globalMode, setGlobalMode] = useState<"COPY" | "MOVE">("COPY");
  const [viewMode, setViewMode] = useState<"explorer" | "tree">("explorer");
  const [currentFolder, setCurrentFolder] = useState<string>("__ALL__");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [clipboardIds, setClipboardIds] = useState<string[]>([]);

  const [scanning, setScanning] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [progress, setProgress] = useState<MigrationProgressPayload | null>(null);

  // Modals
  const [importModal, setImportModal] = useState(false);
  const [apiModal, setApiModal] = useState(false);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [apiKeyMasked, setApiKeyMasked] = useState("");
  const [models, setModels] = useState<string[]>([]);
  const [selectedModel, setSelectedModel] = useState("gemini-2.5-flash");
  const [testingApi, setTestingApi] = useState(false);

  const [moveModalIds, setMoveModalIds] = useState<string[] | null>(null);
  const [moveTargetFolder, setMoveTargetFolder] = useState("");
  const [postResult, setPostResult] = useState<MigrationExecutionResult | null>(null);

  useEffect(() => {
    api.getGeminiModels().then(setModels).catch(() => {});
    api.getSettings().then((s) => {
      setApiKeyMasked(s.gemini_api_key_masked);
      setSelectedModel(s.gemini_model || "gemini-2.5-flash");
    });

    let unlisten: (() => void) | undefined;
    listen<MigrationProgressPayload>("migration-progress", (e) => {
      setProgress(e.payload);
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const handleImport = async (mode: "MASTER" | "SINGLE") => {
    setImportModal(false);
    const dir = await api.pickFolder(
      mode === "MASTER" ? "اختر المجلد الرئيسي للعملاء" : "اختر مجلد عميل واحد"
    );
    if (!dir) return;
    setScanning(true);
    try {
      const list = await api.scanOrganizerPath(dir, mode);
      setScannedClients(list);
      setSelectedIds(new Set());
      setClipboardIds([]);
      if (list.length > 0) {
        selectClient(list[0], globalMode);
      } else {
        setActiveClient(null);
        setPlan(null);
      }
      onNotify(`تم فحص ${list.length} عميل بنجاح`, "success");
    } catch (e) {
      onNotify(`فشل الفحص: ${e}`, "error");
    } finally {
      setScanning(false);
    }
  };

  const selectClient = async (client: ScannedClientFolder, mode: "COPY" | "MOVE") => {
    setActiveClient(client);
    setSelectedIds(new Set());
    setClipboardIds([]);
    setCurrentFolder("__ALL__");
    setPage(1);
    const built = await api.buildOrganizerPlan(client, mode);
    setPlan(built);
  };

  const handleModeSwitch = (mode: "COPY" | "MOVE") => {
    setGlobalMode(mode);
    if (!plan) return;
    setPlan({
      ...plan,
      global_mode: mode,
      items: plan.items.map((it) =>
        it.action === "SKIP" ? it : { ...it, action: mode }
      ),
    });
  };

  const handleAnalyzeAi = async () => {
    if (!plan) return;
    setAnalyzing(true);
    try {
      const enriched = await api.analyzeOrganizerWithAi(plan);
      setPlan(enriched);
      onNotify("اكتمل التحليل الدلالي بـ Gemini AI مع الحفاظ على تعديلاتك اليدوية ✨", "success");
    } catch (e) {
      onNotify(`فشل التحليل بالذكاء الاصطناعي: ${e}`, "error");
    } finally {
      setAnalyzing(false);
    }
  };

  const handleExecute = async () => {
    if (!plan) return;
    setExecuting(true);
    setProgress({ current: 0, total: plan.items.length, current_file: "", percent: 0 });
    try {
      const res = await api.executeOrganizerPlan(plan);
      setPostResult(res);
      onNotify(
        `تم تنظيم ${res.succeeded} ملف بنجاح${res.failed ? ` (فشل ${res.failed})` : ""}`,
        res.failed ? "warning" : "success"
      );
    } catch (e) {
      onNotify(`فشل التنفيذ: ${e}`, "error");
    } finally {
      setExecuting(false);
      setProgress(null);
    }
  };

  const handlePostAction = async (action: "KEEP" | "ARCHIVE" | "RECYCLE") => {
    if (!postResult) return;
    try {
      const msg = await api.runPostMigrationAction(postResult.source_root, action);
      onNotify(msg, "success");
      setPostResult(null);
    } catch (e) {
      onNotify(`خطأ: ${e}`, "error");
    }
  };

  const foldersList = useMemo(() => {
    if (!plan) return [];
    const set = new Set<string>(plan.precreated_folders);
    for (const it of plan.items) set.add(it.target_rel_folder);
    return Array.from(set).sort();
  }, [plan]);

  const filteredItems = useMemo(() => {
    if (!plan) return [];
    const q = query.trim().toLowerCase();
    return plan.items.filter((it) => {
      if (viewMode === "explorer" && currentFolder !== "__ALL__" && it.target_rel_folder !== currentFolder) {
        return false;
      }
      if (
        q &&
        !it.filename.toLowerCase().includes(q) &&
        !it.clean_name.toLowerCase().includes(q) &&
        !it.semantic_meaning.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [plan, query, viewMode, currentFolder]);

  const pageSize = 25;
  const pageItems = filteredItems.slice((page - 1) * pageSize, page * pageSize);

  const updateItemAction = (id: string, action: "COPY" | "MOVE" | "SKIP") => {
    if (!plan) return;
    setPlan({
      ...plan,
      items: plan.items.map((it) =>
        it.id === id ? { ...it, action, user_modified: true } : it
      ),
    });
  };

  const applyBatchAction = (action: "COPY" | "MOVE" | "SKIP") => {
    if (!plan || selectedIds.size === 0) return;
    setPlan({
      ...plan,
      items: plan.items.map((it) =>
        selectedIds.has(it.id) ? { ...it, action, user_modified: true } : it
      ),
    });
    onNotify(`تم تطبيق "${action}" على ${selectedIds.size} ملف`, "info");
  };

  const moveItemsToFolder = (ids: string[], folder: string) => {
    if (!plan || !folder.trim()) return;
    const idSet = new Set(ids);
    const updatedFolders = Array.from(new Set([...plan.precreated_folders, folder])).sort();
    setPlan({
      ...plan,
      precreated_folders: updatedFolders,
      items: plan.items.map((it) =>
        idSet.has(it.id)
          ? { ...it, target_rel_folder: folder, user_modified: true }
          : it
      ),
    });
    setMoveModalIds(null);
    setSelectedIds(new Set());
    setClipboardIds([]);
    onNotify(`تم نقل ${ids.length} ملف في الخطة إلى ${folder}`, "success");
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllVisible = () => {
    const visibleIds = pageItems.map((x) => x.id);
    const allSelected = visibleIds.every((id) => selectedIds.has(id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of visibleIds) {
        if (allSelected) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  };

  const groupedByFolder = useMemo(() => {
    const map = new Map<string, PlannedFileMove[]>();
    for (const it of filteredItems) {
      const list = map.get(it.target_rel_folder) ?? [];
      list.push(it);
      map.set(it.target_rel_folder, list);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [filteredItems]);

  const handleSaveApiSettings = async () => {
    try {
      const s = await api.saveSettings({
        gemini_api_key: apiKeyInput.trim() ? apiKeyInput.trim() : undefined,
        gemini_model: selectedModel,
      });
      setApiKeyMasked(s.gemini_api_key_masked);
      setApiKeyInput("");
      onNotify("تم حفظ إعدادات Gemini AI وتشفير المفتاح عبر Windows DPAPI 🔒", "success");
      setApiModal(false);
    } catch (e) {
      onNotify(`فشل الحفظ: ${e}`, "error");
    }
  };

  const handleTestApi = async () => {
    setTestingApi(true);
    try {
      const msg = await api.testGeminiApi(apiKeyInput || undefined, selectedModel);
      onNotify(msg, "success");
    } catch (e) {
      onNotify(`${e}`, "error");
    } finally {
      setTestingApi(false);
    }
  };

  const renderFileRow = (it: PlannedFileMove) => {
    const checked = selectedIds.has(it.id);
    return (
      <div
        key={it.id}
        className={`elevated rounded-xl px-3 py-2.5 flex items-center gap-3 transition-colors ${
          checked ? "ring-1 ring-indigo-500 bg-indigo-500/10" : ""
        }`}
      >
        <button onClick={() => toggleSelect(it.id)} className="cursor-pointer text-indigo-400">
          {checked ? <CheckSquare className="w-4 h-4" /> : <Square className="w-4 h-4 text-[var(--text-muted)]" />}
        </button>
        <ThumbImage
          filepath={it.source_path}
          isImage={it.is_image}
          extension={it.extension}
          sizeClass="w-10 h-10"
          maxSize={80}
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold truncate">{it.clean_name}</span>
            <span className="text-[11px] text-[var(--text-muted)] shrink-0">{it.size_human}</span>
          </div>
          <div className="text-xs text-[var(--text-muted)] flex flex-wrap items-center gap-2 mt-0.5">
            <span className="text-indigo-400">{it.semantic_meaning}</span>
            <span>•</span>
            <span className="truncate" dir="ltr">{it.target_rel_folder}</span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <select
            value={it.action}
            onChange={(e) => updateItemAction(it.id, e.target.value as "COPY" | "MOVE" | "SKIP")}
            className="input-field !py-1 !px-2 text-xs font-semibold"
          >
            <option value="COPY">COPY</option>
            <option value="MOVE">MOVE</option>
            <option value="SKIP">SKIP</option>
          </select>
          <button
            onClick={() => api.openPath(it.source_path).catch((e) => onNotify(String(e), "error"))}
            className="btn-secondary !p-1.5"
            title="معاينة الملف"
          >
            <Eye className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => {
              setMoveTargetFolder(it.target_rel_folder);
              setMoveModalIds([it.id]);
            }}
            className="btn-secondary !p-1.5"
            title="نقل إلى مجلد..."
          >
            <MoveRight className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => {
              setClipboardIds([it.id]);
              onNotify("تم قص الملف للحافظة الافتراضية — افتح أي مجلد للصقه", "info");
            }}
            className="btn-secondary !p-1.5"
            title="قص للحافظة الافتراضية"
          >
            <Scissors className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Sparkles className="w-6 h-6 text-indigo-400" />
            المنظم الذكي للملفات (AI Smart Organizer)
          </h1>
          <p className="text-sm text-[var(--text-muted)] mt-0.5">
            تنظيم تلقائي ذكي + تحليل دلالي بـ Gemini AI مع معاينة تفاعلية وتنفيذ آمن بسجل كامل
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button onClick={() => setApiModal(true)} className="btn-secondary">
            <Settings className="w-4 h-4 text-indigo-400" />
            إعدادات Gemini AI
          </button>
          <button onClick={onOpenRenamer} className="btn-secondary">
            <ArrowUpDown className="w-4 h-4 text-cyan-400" />
            ترقيم زمني
          </button>
          <button onClick={() => setImportModal(true)} disabled={scanning} className="btn-primary">
            <FolderSearch className="w-4 h-4" />
            {scanning ? "جاري الفحص..." : "استيراد مجلد للتنظيم"}
          </button>
        </div>
      </div>

      {scannedClients.length === 0 ? (
        <div className="card p-14 text-center space-y-4">
          <Sparkles className="w-12 h-12 text-indigo-400 mx-auto opacity-80" />
          <div className="space-y-1">
            <h2 className="text-lg font-bold">ابدأ بتنظيم ملفات عملائك بذكاء</h2>
            <p className="text-sm text-[var(--text-muted)] max-w-md mx-auto">
              اختر مجلد عميل واحد أو مجلد العملاء الرئيسي؛ سيقوم محرك Rust بفحص الملفات وبناء خطة تنظيم متكاملة يمكنك تعديلها قبل التنفيذ.
            </p>
          </div>
          <button onClick={() => setImportModal(true)} className="btn-primary !px-6 !py-2.5">
            <FolderSearch className="w-4 h-4" />
            اختيار مجلد للفحص
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Discovered Clients Sidebar */}
          <div className="lg:col-span-3 card p-3.5 space-y-2 max-h-[68vh] overflow-y-auto">
            <div className="text-xs font-semibold text-[var(--text-muted)] px-1 mb-1">
              العملاء المكتشفون ({scannedClients.length})
            </div>
            {scannedClients.map((c) => {
              const active = activeClient?.folder_path === c.folder_path;
              return (
                <button
                  key={c.folder_path}
                  onClick={() => selectClient(c, globalMode)}
                  className={`w-full text-right p-3 rounded-xl border transition-all cursor-pointer ${
                    active
                      ? "border-indigo-500 bg-indigo-500/15"
                      : "border-[var(--border-subtle)] hover:border-indigo-500/40"
                  }`}
                >
                  <div className="font-bold text-sm truncate">{c.name}</div>
                  <div className="text-xs text-[var(--text-muted)] mt-1 flex justify-between">
                    <span>{c.file_count} ملف</span>
                    <span>{c.total_size_human}</span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Interactive Migration Planner */}
          <div className="lg:col-span-9 space-y-4">
            {plan && (
              <>
                {/* Top Controls */}
                <div className="card p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="font-bold text-base">{plan.client_name}</h2>
                      <p className="text-xs text-[var(--text-muted)]" dir="ltr">
                        الوجهة: {plan.target_root}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="flex rounded-lg overflow-hidden border border-[var(--border-subtle)] text-xs">
                        <button
                          onClick={() => handleModeSwitch("COPY")}
                          className={`px-3 py-1.5 font-semibold cursor-pointer ${
                            globalMode === "COPY" ? "bg-indigo-600 text-white" : "elevated"
                          }`}
                        >
                          نسخ آمن (COPY)
                        </button>
                        <button
                          onClick={() => handleModeSwitch("MOVE")}
                          className={`px-3 py-1.5 font-semibold cursor-pointer ${
                            globalMode === "MOVE" ? "bg-amber-600 text-white" : "elevated"
                          }`}
                        >
                          نقل (MOVE)
                        </button>
                      </div>

                      <button
                        onClick={handleAnalyzeAi}
                        disabled={analyzing}
                        className="btn-secondary !border-indigo-500/50 text-indigo-300"
                      >
                        <Sparkles className={`w-4 h-4 ${analyzing ? "animate-spin" : ""}`} />
                        {analyzing ? "جاري التحليل..." : "تحليل بـ Gemini AI"}
                      </button>

                      <button onClick={handleExecute} disabled={executing} className="btn-success">
                        <Play className="w-4 h-4" />
                        تنفيذ خطة التنظيم ({plan.items.filter((i) => i.action !== "SKIP").length})
                      </button>
                    </div>
                  </div>

                  {plan.ai_summary && (
                    <div className="p-3 rounded-xl bg-indigo-500/10 border border-indigo-500/30 text-xs leading-relaxed text-indigo-200">
                      <span className="font-bold">✨ ملخص الذكاء الاصطناعي: </span>
                      {plan.ai_summary}
                    </div>
                  )}

                  {/* Search + View Toggle */}
                  <div className="flex flex-wrap items-center gap-2.5">
                    <div className="relative flex-1 min-w-[200px] flex items-center">
                      <Search className="w-4 h-4 text-[var(--text-muted)] absolute right-3" />
                      <input
                        value={query}
                        onChange={(e) => {
                          setQuery(e.target.value);
                          setPage(1);
                        }}
                        placeholder="بحث في الملفات أو التصنيف الدلالي..."
                        className="input-field w-full !pr-9"
                      />
                    </div>
                    <div className="flex rounded-lg overflow-hidden border border-[var(--border-subtle)] text-xs">
                      <button
                        onClick={() => setViewMode("explorer")}
                        className={`px-3 py-2 flex items-center gap-1.5 cursor-pointer ${
                          viewMode === "explorer" ? "bg-indigo-600 text-white" : "elevated"
                        }`}
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                        مستعرض
                      </button>
                      <button
                        onClick={() => setViewMode("tree")}
                        className={`px-3 py-2 flex items-center gap-1.5 cursor-pointer ${
                          viewMode === "tree" ? "bg-indigo-600 text-white" : "elevated"
                        }`}
                      >
                        <FolderTree className="w-3.5 h-3.5" />
                        شجرة
                      </button>
                    </div>
                  </div>
                </div>

                {/* Batch Action / Clipboard Toolbar */}
                {(selectedIds.size > 0 || clipboardIds.length > 0) && (
                  <div className="card p-3 flex flex-wrap items-center justify-between gap-2 border-indigo-500/50 bg-indigo-500/10">
                    <div className="text-xs font-semibold">
                      {selectedIds.size > 0 && <span>محدد: {selectedIds.size} ملف</span>}
                      {clipboardIds.length > 0 && (
                        <span className="mr-3 text-amber-300">
                          في الحافظة: {clipboardIds.length} ملف جاهز للصق
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {selectedIds.size > 0 && (
                        <>
                          <button
                            onClick={() => {
                              setMoveTargetFolder(foldersList[0] ?? "");
                              setMoveModalIds(Array.from(selectedIds));
                            }}
                            className="btn-secondary !py-1 !px-2.5 text-xs"
                          >
                            <MoveRight className="w-3.5 h-3.5" />
                            نقل المحدد...
                          </button>
                          <button
                            onClick={() => {
                              setClipboardIds(Array.from(selectedIds));
                              setSelectedIds(new Set());
                            }}
                            className="btn-secondary !py-1 !px-2.5 text-xs"
                          >
                            <Scissors className="w-3.5 h-3.5" />
                            قص المحدد
                          </button>
                          <button onClick={() => applyBatchAction("COPY")} className="btn-secondary !py-1 !px-2 text-xs">COPY</button>
                          <button onClick={() => applyBatchAction("MOVE")} className="btn-secondary !py-1 !px-2 text-xs">MOVE</button>
                          <button onClick={() => applyBatchAction("SKIP")} className="btn-secondary !py-1 !px-2 text-xs">SKIP</button>
                          <button onClick={() => setSelectedIds(new Set())} className="btn-secondary !py-1 !px-2 text-xs">إلغاء</button>
                        </>
                      )}
                      {clipboardIds.length > 0 && currentFolder !== "__ALL__" && (
                        <button
                          onClick={() => moveItemsToFolder(clipboardIds, currentFolder)}
                          className="btn-primary !py-1 !px-3 text-xs"
                        >
                          <ClipboardPaste className="w-3.5 h-3.5" />
                          لصق هنا ({clipboardIds.length})
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* Explorer Mode */}
                {viewMode === "explorer" ? (
                  <div className="card p-4 space-y-3">
                    <div className="flex flex-wrap items-center gap-2 pb-2 border-b border-[var(--border-subtle)]">
                      <button
                        onClick={toggleSelectAllVisible}
                        className="btn-secondary !py-1 !px-2.5 text-xs"
                      >
                        تحديد الصفحة
                      </button>
                      <button
                        onClick={() => {
                          setCurrentFolder("__ALL__");
                          setPage(1);
                        }}
                        className={`px-2.5 py-1 rounded-lg text-xs cursor-pointer ${
                          currentFolder === "__ALL__"
                            ? "bg-indigo-600 text-white"
                            : "elevated text-[var(--text-muted)]"
                        }`}
                      >
                        كل الملفات ({plan.items.length})
                      </button>
                      <select
                        value={currentFolder}
                        onChange={(e) => {
                          setCurrentFolder(e.target.value);
                          setPage(1);
                        }}
                        className="input-field !py-1 text-xs flex-1 max-w-md"
                        dir="ltr"
                      >
                        <option value="__ALL__">تصفية حسب المجلد الوجهة...</option>
                        {foldersList.map((f) => (
                          <option key={f} value={f}>{f}</option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-2 max-h-[45vh] overflow-y-auto pr-1">
                      {pageItems.map(renderFileRow)}
                    </div>

                    <Pagination
                      page={page}
                      pageSize={pageSize}
                      total={filteredItems.length}
                      onChange={setPage}
                    />
                  </div>
                ) : (
                  /* Tree Mode */
                  <div className="space-y-3 max-h-[55vh] overflow-y-auto">
                    {groupedByFolder.map(([folder, items]) => (
                      <div key={folder} className="card p-3.5 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-xs text-indigo-400" dir="ltr">
                            📁 {folder} ({items.length})
                          </span>
                          {clipboardIds.length > 0 && (
                            <button
                              onClick={() => moveItemsToFolder(clipboardIds, folder)}
                              className="btn-primary !py-1 !px-2.5 text-xs"
                            >
                              <ClipboardPaste className="w-3.5 h-3.5" />
                              لصق هنا
                            </button>
                          )}
                        </div>
                        <div className="space-y-1.5">{items.map(renderFileRow)}</div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Import Mode Modal */}
      <Modal open={importModal} title="اختر وضع الاستيراد للفحص" onClose={() => setImportModal(false)}>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            onClick={() => handleImport("MASTER")}
            className="elevated p-4 rounded-xl text-right hover:border-indigo-500 transition-colors cursor-pointer space-y-1.5"
          >
            <div className="font-bold text-sm text-indigo-400">مجلد العملاء الرئيسي (MASTER)</div>
            <p className="text-xs text-[var(--text-muted)]">
              يفحص كل مجلد عميل فرعي داخل المجلد الرئيسي لتنظيمهم واحداً تلو الآخر.
            </p>
          </button>
          <button
            onClick={() => handleImport("SINGLE")}
            className="elevated p-4 rounded-xl text-right hover:border-emerald-500 transition-colors cursor-pointer space-y-1.5"
          >
            <div className="font-bold text-sm text-emerald-400">مجلد عميل واحد (SINGLE)</div>
            <p className="text-xs text-[var(--text-muted)]">
              يفحص ملفات مجلد عميل محدد فقط لبناء خطة التنظيم الفورية له.
            </p>
          </button>
        </div>
      </Modal>

      {/* Move to Folder Modal */}
      <Modal
        open={!!moveModalIds}
        title={`نقل ${moveModalIds?.length ?? 0} ملف إلى مجلد وجهة`}
        onClose={() => setMoveModalIds(null)}
      >
        <div className="space-y-4">
          <select
            value={moveTargetFolder}
            onChange={(e) => setMoveTargetFolder(e.target.value)}
            className="input-field w-full"
            dir="ltr"
          >
            {foldersList.map((f) => (
              <option key={f} value={f}>{f}</option>
            ))}
          </select>
          <input
            value={moveTargetFolder}
            onChange={(e) => setMoveTargetFolder(e.target.value)}
            className="input-field w-full"
            dir="ltr"
            placeholder="أو اكتب مساراً نسبياً مخصصاً..."
          />
          <div className="flex justify-end gap-2">
            <button onClick={() => setMoveModalIds(null)} className="btn-secondary">إلغاء</button>
            <button
              onClick={() => moveModalIds && moveItemsToFolder(moveModalIds, moveTargetFolder)}
              className="btn-primary"
            >
              تطبيق النقل
            </button>
          </div>
        </div>
      </Modal>

      {/* Live Progress Modal */}
      <Modal open={executing && !!progress} title="جاري تنفيذ التنظيم الآمن..." onClose={() => {}}>
        <div className="space-y-3">
          <div className="w-full h-3 rounded-full elevated overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-indigo-500 to-emerald-500 transition-all duration-150"
              style={{ width: `${progress?.percent ?? 0}%` }}
            />
          </div>
          <div className="flex justify-between text-xs text-[var(--text-muted)]">
            <span className="truncate max-w-[70%]">{progress?.current_file}</span>
            <span>
              {progress?.current} / {progress?.total} ({progress?.percent}%)
            </span>
          </div>
        </div>
      </Modal>

      {/* Post-Migration Modal */}
      <Modal
        open={!!postResult}
        title="اكتمل التنظيم بنجاح 🎉"
        subtitle={`تم تنظيم ${postResult?.succeeded ?? 0} ملف • تم تخطي ${postResult?.skipped ?? 0} • فشل ${postResult?.failed ?? 0}`}
        onClose={() => setPostResult(null)}
      >
        <div className="space-y-3">
          <button
            onClick={() =>
              postResult && api.openPath(postResult.target_root).catch((e) => onNotify(String(e), "error"))
            }
            className="btn-primary w-full"
          >
            <FolderOpen className="w-4 h-4" />
            فتح المجلد المنظم في المستكشف
          </button>
          <div className="text-xs text-[var(--text-muted)] pt-2">
            ماذا تريد أن تفعل بالمجلد الأصلي؟
          </div>
          <div className="grid grid-cols-1 gap-2">
            <button onClick={() => handlePostAction("KEEP")} className="btn-secondary">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              الإبقاء على المجلدين معاً (الأكثر أماناً)
            </button>
            <button onClick={() => handlePostAction("ARCHIVE")} className="btn-secondary">
              <Archive className="w-4 h-4 text-amber-400" />
              أرشفة المجلد الأصلي باسم _Archive
            </button>
            <button onClick={() => handlePostAction("RECYCLE")} className="btn-danger">
              <Trash2 className="w-4 h-4" />
              نقل المجلد الأصلي إلى سلة المحذوفات
            </button>
          </div>
        </div>
      </Modal>

      {/* Gemini API Settings Modal */}
      <Modal
        open={apiModal}
        title="إعدادات Gemini AI"
        subtitle="يتم تشفير مفتاح API محلياً باستخدام Windows DPAPI ولا يُحفظ أبداً كنص صريح"
        onClose={() => setApiModal(false)}
      >
        <div className="space-y-4">
          <div>
            <label className="block text-xs font-semibold mb-1.5">
              مفتاح Gemini API {apiKeyMasked && <span className="text-emerald-400">(محفوظ: {apiKeyMasked})</span>}
            </label>
            <input
              type="password"
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              className="input-field w-full"
              dir="ltr"
              placeholder="AIzaSy..."
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">نموذج الذكاء الاصطناعي</label>
            <select
              value={selectedModel}
              onChange={(e) => setSelectedModel(e.target.value)}
              className="input-field w-full"
              dir="ltr"
            >
              {models.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          </div>
          <div className="flex justify-between pt-2">
            <button onClick={handleTestApi} disabled={testingApi} className="btn-secondary">
              {testingApi ? "جاري الاختبار..." : "اختبار الاتصال"}
            </button>
            <div className="flex gap-2">
              <button onClick={() => setApiModal(false)} className="btn-secondary">إلغاء</button>
              <button onClick={handleSaveApiSettings} className="btn-primary">حفظ مشفر 🔒</button>
            </div>
          </div>
        </div>
      </Modal>
    </div>
  );
};
