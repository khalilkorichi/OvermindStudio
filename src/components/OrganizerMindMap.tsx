import React, { useMemo, useState, useRef } from "react";
import {
  Folder,
  FolderOpen,
  ChevronDown,
  ChevronLeft,
  Eye,
  MoveRight,
  Scissors,
  ClipboardPaste,
  ZoomIn,
  ZoomOut,
  Maximize2,
  FolderPlus,
  GripVertical,
  CheckSquare,
  Square,
  ExternalLink,
  Filter,
  ChevronsDownUp,
  ChevronsUpDown,
} from "lucide-react";
import { api, formatBytes } from "../api";
import type { MigrationPlan, PlannedFileMove } from "../types";
import { ThumbImage } from "./ThumbImage";
import { getDesignTypeBadge, getFolderDisplayMeta } from "../utils/designTags";

interface MindNode {
  key: string; // full relative path e.g. "2026\\03_March\\01_Sources_PSD"
  segment: string;
  depth: number;
  children: MindNode[];
  directFiles: PlannedFileMove[];
  totalFiles: number;
  totalBytes: number;
}

function buildMindTree(plan: MigrationPlan, filteredItems: PlannedFileMove[], hideEmpty: boolean): MindNode[] {
  const nodeMap = new Map<string, MindNode>();

  const ensureNode = (fullKey: string): MindNode => {
    const existing = nodeMap.get(fullKey);
    if (existing) return existing;
    const parts = fullKey.split("\\").filter(Boolean);
    const seg = parts[parts.length - 1] ?? fullKey;
    const node: MindNode = {
      key: fullKey,
      segment: seg,
      depth: parts.length - 1,
      children: [],
      directFiles: [],
      totalFiles: 0,
      totalBytes: 0,
    };
    nodeMap.set(fullKey, node);

    if (parts.length > 1) {
      const parentKey = parts.slice(0, -1).join("\\");
      const parent = ensureNode(parentKey);
      if (!parent.children.some((c) => c.key === fullKey)) {
        parent.children.push(node);
      }
    }
    return node;
  };

  if (!hideEmpty) {
    for (const f of plan.precreated_folders) {
      const norm = f.replace(/\//g, "\\").replace(/^\\+|\\+$/g, "");
      if (norm) ensureNode(norm);
    }
  }

  for (const it of filteredItems) {
    const norm = it.target_rel_folder.replace(/\//g, "\\").replace(/^\\+|\\+$/g, "");
    if (!norm) continue;
    const n = ensureNode(norm);
    n.directFiles.push(it);
  }

  const roots = Array.from(nodeMap.values()).filter((n) => n.depth === 0);

  const finalize = (node: MindNode): { count: number; bytes: number } => {
    node.children.sort((a, b) => a.segment.localeCompare(b.segment, undefined, { numeric: true }));
    let count = node.directFiles.length;
    let bytes = node.directFiles.reduce((s, x) => s + x.size_bytes, 0);
    for (const ch of node.children) {
      const sub = finalize(ch);
      count += sub.count;
      bytes += sub.bytes;
    }
    node.totalFiles = count;
    node.totalBytes = bytes;
    return { count, bytes };
  };

  roots.sort((a, b) => {
    if (a.segment === "_Brand_Assets") return -1;
    if (b.segment === "_Brand_Assets") return 1;
    return a.segment.localeCompare(b.segment, undefined, { numeric: true });
  });
  roots.forEach(finalize);

  return roots;
}

const MAX_FILES_PER_NODE_INITIAL = 10;

export const OrganizerMindMap: React.FC<{
  plan: MigrationPlan;
  filteredItems: PlannedFileMove[];
  selectedIds: Set<string>;
  clipboardIds: string[];
  onToggleSelect: (id: string) => void;
  onUpdateAction: (id: string, action: "COPY" | "MOVE" | "SKIP") => void;
  onMoveItems: (ids: string[], targetFolder: string) => void;
  onOpenMoveModal: (ids: string[], currentFolder: string) => void;
  onCutItems: (ids: string[]) => void;
  onPreviewItem: (item: PlannedFileMove) => void;
  onAddCustomFolder: (folderPath: string) => void;
  onNotify: (msg: string, level?: "info" | "success" | "warning" | "error") => void;
}> = ({
  plan,
  filteredItems,
  selectedIds,
  clipboardIds,
  onToggleSelect,
  onUpdateAction,
  onMoveItems,
  onOpenMoveModal,
  onCutItems,
  onPreviewItem,
  onAddCustomFolder,
  onNotify,
}) => {
  const [zoom, setZoom] = useState(1);
  const [hideEmpty, setHideEmpty] = useState(true);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [expandedFilesLimit, setExpandedFilesLimit] = useState<Record<string, number>>({});
  const [dragOverFolder, setDragOverFolder] = useState<string | null>(null);
  const [draggingIds, setDraggingIds] = useState<string[]>([]);
  const [addingFolder, setAddingFolder] = useState(false);
  const [newFolderInput, setNewFolderInput] = useState("");

  // Smooth pan via middle-click or space/drag on empty canvas background
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const panState = useRef<{ active: boolean; x: number; y: number; sl: number; st: number }>({
    active: false,
    x: 0,
    y: 0,
    sl: 0,
    st: 0,
  });

  const roots = useMemo(
    () => buildMindTree(plan, filteredItems, hideEmpty),
    [plan, filteredItems, hideEmpty]
  );

  const totalBytes = useMemo(
    () => filteredItems.reduce((s, f) => s + f.size_bytes, 0),
    [filteredItems]
  );

  const toggleCollapse = (key: string) => {
    setCollapsed((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const setAllCollapsed = (state: boolean) => {
    const next: Record<string, boolean> = {};
    const walk = (nodes: MindNode[]) => {
      for (const n of nodes) {
        if (n.depth >= 1) next[n.key] = state;
        walk(n.children);
      }
    };
    walk(roots);
    setCollapsed(next);
  };

  const handleDragStartFile = (e: React.DragEvent, item: PlannedFileMove) => {
    const ids = selectedIds.has(item.id) ? Array.from(selectedIds) : [item.id];
    setDraggingIds(ids);
    e.dataTransfer.setData("application/x-overmind-files", JSON.stringify(ids));
    e.dataTransfer.effectAllowed = "move";
  };

  const handleDragOverFolder = (e: React.DragEvent, folderKey: string) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (dragOverFolder !== folderKey) {
      setDragOverFolder(folderKey);
    }
  };

  const handleDropOnFolder = (e: React.DragEvent, folderKey: string) => {
    e.preventDefault();
    setDragOverFolder(null);
    let ids: string[] = draggingIds;
    try {
      const raw = e.dataTransfer.getData("application/x-overmind-files");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) ids = parsed;
      }
    } catch {}
    setDraggingIds([]);
    if (ids.length > 0) {
      onMoveItems(ids, folderKey);
    }
  };

  const handleCanvasMouseDown = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    if (target.closest("[data-mind-interactive='true']")) return;
    if (!viewportRef.current) return;
    panState.current = {
      active: true,
      x: e.clientX,
      y: e.clientY,
      sl: viewportRef.current.scrollLeft,
      st: viewportRef.current.scrollTop,
    };
  };

  const handleCanvasMouseMove = (e: React.MouseEvent) => {
    if (!panState.current.active || !viewportRef.current) return;
    const dx = e.clientX - panState.current.x;
    const dy = e.clientY - panState.current.y;
    viewportRef.current.scrollLeft = panState.current.sl - dx;
    viewportRef.current.scrollTop = panState.current.st - dy;
  };

  const stopPan = () => {
    panState.current.active = false;
  };

  const renderNode = (node: MindNode, isFirst: boolean, isLast: boolean, isSingle: boolean) => {
    const meta = getFolderDisplayMeta(node.segment);
    const isLeaf = node.children.length === 0;
    const isClosed = collapsed[node.key] ?? false;
    const isDropActive = dragOverFolder === node.key;
    const limit = expandedFilesLimit[node.key] ?? MAX_FILES_PER_NODE_INITIAL;
    const visibleFiles = node.directFiles.slice(0, limit);
    const remainingFiles = node.directFiles.length - visibleFiles.length;

    return (
      <div key={node.key} className="relative flex items-start pr-7 py-1.5">
        {/* RTL Mind-Map Curved Connector Arm */}
        <div
          className="pointer-events-none absolute right-0 top-0 bottom-0 w-7"
          aria-hidden="true"
        >
          {/* Vertical trunk line */}
          {!isSingle && (
            <div
              className="absolute right-0 w-[2px] bg-[var(--border-strong)]/70"
              style={{
                top: isFirst ? "22px" : 0,
                bottom: isLast ? "calc(100% - 22px)" : 0,
              }}
            />
          )}
          {/* Curved horizontal connector into node */}
          <svg
            className="absolute right-0 top-[10px] w-7 h-6 overflow-visible"
            viewBox="0 0 28 24"
            fill="none"
          >
            <path
              d="M 28 12 C 18 12, 14 12, 0 12"
              stroke={isDropActive ? "#10b981" : meta.color}
              strokeOpacity={isDropActive ? 1 : 0.65}
              strokeWidth={isDropActive ? 3 : 2}
              strokeLinecap="round"
            />
            <circle cx="2" cy="12" r="3" fill={isDropActive ? "#10b981" : meta.color} />
          </svg>
        </div>

        {/* Node Content & Its Children */}
        <div className="flex items-start gap-2 flex-nowrap">
          {/* Folder Pill Card (Droppable!) */}
          <div
            data-mind-interactive="true"
            onDragOver={(e) => handleDragOverFolder(e, node.key)}
            onDragLeave={() => {
              if (dragOverFolder === node.key) setDragOverFolder(null);
            }}
            onDrop={(e) => handleDropOnFolder(e, node.key)}
            className={`rounded-2xl border transition-all min-w-[230px] max-w-[300px] shadow-md ${
              isDropActive
                ? "border-emerald-400 bg-emerald-500/20 ring-2 ring-emerald-400/50 scale-[1.02]"
                : "bg-[var(--bg-card)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
            }`}
            style={{
              borderRightWidth: "4px",
              borderRightColor: isDropActive ? "#10b981" : meta.color,
            }}
          >
            <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
              <button
                onClick={() => toggleCollapse(node.key)}
                className="flex items-center gap-2 min-w-0 flex-1 text-right cursor-pointer"
              >
                {isClosed ? (
                  <ChevronLeft className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                )}
                {isClosed ? (
                  <Folder className="w-4 h-4 shrink-0" style={{ color: meta.color }} />
                ) : (
                  <FolderOpen className="w-4 h-4 shrink-0" style={{ color: meta.color }} />
                )}
                <div className="min-w-0 flex-1">
                  <div className="font-bold text-xs truncate" title={node.key}>
                    {meta.title}
                  </div>
                  <div className="text-[10px] text-[var(--text-muted)] flex items-center gap-1.5 mt-0.5">
                    <span>{node.totalFiles} ملف</span>
                    {node.totalBytes > 0 && <span>• {formatBytes(node.totalBytes)}</span>}
                  </div>
                </div>
              </button>

              {clipboardIds.length > 0 && (
                <button
                  onClick={() => onMoveItems(clipboardIds, node.key)}
                  className="btn-primary !py-1 !px-2 text-[10px] shrink-0"
                  title="لصق الملفات المقصوصة في هذا المجلد"
                >
                  <ClipboardPaste className="w-3 h-3" />
                  لصق
                </button>
              )}
            </div>

            {isDropActive && (
              <div className="px-3 pb-2 text-[11px] font-bold text-emerald-300 text-center animate-pulse">
                أفلت هنا لنقل {draggingIds.length > 1 ? `${draggingIds.length} ملفات` : "الملف"} ↓
              </div>
            )}

            {/* Direct Files Inside This Folder Node (When Expanded) */}
            {!isClosed && node.directFiles.length > 0 && (
              <div className="px-2.5 pb-2.5 pt-1 border-t border-[var(--border-subtle)] space-y-1.5">
                {visibleFiles.map((file) => {
                  const badge = getDesignTypeBadge(file);
                  const checked = selectedIds.has(file.id);
                  const skipped = file.action === "SKIP";
                  return (
                    <div
                      key={file.id}
                      draggable
                      onDragStart={(e) => handleDragStartFile(e, file)}
                      onDragEnd={() => {
                        setDraggingIds([]);
                        setDragOverFolder(null);
                      }}
                      className={`group rounded-xl p-2 border transition-all flex flex-col gap-1.5 cursor-grab active:cursor-grabbing ${
                        checked
                          ? "border-indigo-500 bg-indigo-500/15"
                          : "elevated border-[var(--border-subtle)] hover:border-[var(--accent-1)]/60"
                      } ${skipped ? "opacity-50" : ""}`}
                    >
                      <div className="flex items-center gap-2">
                        <GripVertical className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0 opacity-60 group-hover:opacity-100" />
                        <button
                          onClick={() => onToggleSelect(file.id)}
                          className="cursor-pointer shrink-0"
                          title="تحديد للعمليات الجماعية"
                        >
                          {checked ? (
                            <CheckSquare className="w-3.5 h-3.5 text-indigo-400" />
                          ) : (
                            <Square className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                          )}
                        </button>
                        <button
                          onClick={() => onPreviewItem(file)}
                          className="cursor-pointer shrink-0"
                          title="معاينة الملف"
                        >
                          <ThumbImage
                            filepath={file.source_path}
                            isImage={file.is_image}
                            extension={file.extension}
                            sizeClass="w-8 h-8"
                            maxSize={72}
                          />
                        </button>
                        <div className="min-w-0 flex-1">
                          <div
                            onClick={() => onPreviewItem(file)}
                            className="text-[11px] font-semibold truncate cursor-pointer hover:text-[var(--accent-1)]"
                            title={file.clean_name}
                          >
                            {file.clean_name}
                          </div>
                          <div className="flex items-center gap-1 mt-0.5 flex-wrap">
                            <span
                              className={`px-1.5 py-[1px] rounded text-[9px] font-bold border ${badge.bg} ${badge.text} ${badge.border}`}
                            >
                              {badge.label}
                            </span>
                            <span className="text-[9px] text-[var(--text-muted)]">
                              {file.size_human}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Quick Action Row */}
                      <div className="flex items-center justify-between gap-1 pt-1 border-t border-[var(--border-subtle)]/60">
                        <select
                          value={file.action}
                          onChange={(e) =>
                            onUpdateAction(file.id, e.target.value as "COPY" | "MOVE" | "SKIP")
                          }
                          className="input-field !py-0.5 !px-1.5 text-[10px] font-bold"
                        >
                          <option value="COPY">COPY</option>
                          <option value="MOVE">MOVE</option>
                          <option value="SKIP">SKIP</option>
                        </select>

                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => onPreviewItem(file)}
                            className="p-1 rounded-md hover:bg-[var(--bg-card)] text-indigo-400 cursor-pointer"
                            title="معاينة سريعة داخل البرنامج"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => onOpenMoveModal([file.id], file.target_rel_folder)}
                            className="p-1 rounded-md hover:bg-[var(--bg-card)] text-emerald-400 cursor-pointer"
                            title="نقل إلى مجلد آخر..."
                          >
                            <MoveRight className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => onCutItems([file.id])}
                            className="p-1 rounded-md hover:bg-[var(--bg-card)] text-amber-400 cursor-pointer"
                            title="قص للصق في مجلد آخر"
                          >
                            <Scissors className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() =>
                              api.openPath(file.source_path).catch((e) => onNotify(String(e), "error"))
                            }
                            className="p-1 rounded-md hover:bg-[var(--bg-card)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                            title="فتح بالبرنامج الافتراضي"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}

                {remainingFiles > 0 && (
                  <button
                    onClick={() =>
                      setExpandedFilesLimit((prev) => ({
                        ...prev,
                        [node.key]: limit + 20,
                      }))
                    }
                    className="w-full py-1.5 rounded-lg elevated text-[11px] font-semibold text-indigo-400 hover:bg-indigo-500/10 cursor-pointer"
                  >
                    عرض المزيد (+{remainingFiles} ملف)
                  </button>
                )}
              </div>
            )}

            {!isClosed && isLeaf && node.directFiles.length === 0 && (
              <div className="px-3 pb-2 text-[10px] text-[var(--text-muted)] text-center">
                مجلد فارغ — اسحب ملفاً وأفلته هنا
              </div>
            )}
          </div>

          {/* Child Branches Column (Flowing Right-to-Left!) */}
          {!isClosed && node.children.length > 0 && (
            <div className="flex flex-col justify-center">
              {node.children.map((child, idx) =>
                renderNode(
                  child,
                  idx === 0,
                  idx === node.children.length - 1,
                  node.children.length === 1
                )
              )}
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="card overflow-hidden flex flex-col">
      {/* Mind Map Control Bar */}
      <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-bold text-[var(--accent-1)]">خريطة التنظيم الذهنية (Mind Map)</span>
          <span className="text-[var(--text-muted)] hidden sm:inline">
            • اسحب أي ملف وأفلته على أي مجلد لنقله فوراً، أو اسحب المساحة الفارغة للتحريك
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            onClick={() => setHideEmpty((v) => !v)}
            className={`btn-secondary !py-1 !px-2.5 text-xs ${
              hideEmpty ? "!border-[var(--accent-1)] text-[var(--accent-1)]" : ""
            }`}
            title="إظهار أو إخفاء المجلدات الفارغة"
          >
            <Filter className="w-3.5 h-3.5" />
            {hideEmpty ? "الممتلئة فقط" : "كل المجلدات"}
          </button>

          <button
            onClick={() => setAllCollapsed(false)}
            className="btn-secondary !py-1 !px-2 text-xs"
            title="توسيع كل الفروع"
          >
            <ChevronsUpDown className="w-3.5 h-3.5" />
            توسيع
          </button>
          <button
            onClick={() => setAllCollapsed(true)}
            className="btn-secondary !py-1 !px-2 text-xs"
            title="طي الفروع"
          >
            <ChevronsDownUp className="w-3.5 h-3.5" />
            طي
          </button>

          <button
            onClick={() => setAddingFolder((v) => !v)}
            className="btn-secondary !py-1 !px-2.5 text-xs"
            title="إضافة مجلد جديد داخل الخريطة"
          >
            <FolderPlus className="w-3.5 h-3.5 text-emerald-400" />
            + مجلد
          </button>

          {/* Zoom Controls */}
          <div className="flex items-center rounded-lg border border-[var(--border-subtle)] overflow-hidden">
            <button
              onClick={() => setZoom((z) => Math.max(0.6, +(z - 0.1).toFixed(2)))}
              className="p-1.5 hover:bg-[var(--bg-card)] cursor-pointer"
              title="تصغير"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="px-2 font-bold text-[11px]">{Math.round(zoom * 100)}%</span>
            <button
              onClick={() => setZoom((z) => Math.min(1.3, +(z + 0.1).toFixed(2)))}
              className="p-1.5 hover:bg-[var(--bg-card)] cursor-pointer"
              title="تكبير"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => setZoom(1)}
              className="p-1.5 hover:bg-[var(--bg-card)] border-r border-[var(--border-subtle)] cursor-pointer"
              title="إعادة الضبط 100%"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Inline Add Custom Folder Bar */}
      {addingFolder && (
        <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] bg-emerald-500/10 flex flex-wrap items-center gap-2">
          <input
            value={newFolderInput}
            onChange={(e) => setNewFolderInput(e.target.value)}
            className="input-field flex-1 min-w-[220px] !py-1.5 text-xs"
            dir="ltr"
            placeholder="مثال: 2026\04_April\04_Video_Edits أو _Brand_Assets\05_Templates"
          />
          <button
            onClick={() => {
              const cleaned = newFolderInput.trim().replace(/\//g, "\\").replace(/^\\+|\\+$/g, "");
              if (!cleaned) return;
              onAddCustomFolder(cleaned);
              setHideEmpty(false);
              setNewFolderInput("");
              setAddingFolder(false);
            }}
            className="btn-success !py-1.5 !px-3 text-xs"
          >
            إضافة للخريطة
          </button>
          <button
            onClick={() => setAddingFolder(false)}
            className="btn-secondary !py-1.5 !px-2.5 text-xs"
          >
            إلغاء
          </button>
        </div>
      )}

      {/* Interactive Dotted Mind-Map Canvas (Ctrl + Wheel Zoom + Minimap Overlay) */}
      <div className="relative">
        <div
          ref={viewportRef}
          onWheel={(e) => {
            if (e.ctrlKey) {
              e.preventDefault();
              const delta = e.deltaY < 0 ? 0.08 : -0.08;
              setZoom((z) => Math.min(1.4, Math.max(0.5, +(z + delta).toFixed(2))));
            }
          }}
          onMouseDown={handleCanvasMouseDown}
          onMouseMove={handleCanvasMouseMove}
          onMouseUp={stopPan}
          onMouseLeave={stopPan}
          className="overflow-auto h-[58vh] p-6 cursor-grab active:cursor-grabbing select-none"
          style={{
            backgroundImage:
              "radial-gradient(circle, rgba(128,140,175,0.22) 1px, transparent 1px)",
            backgroundSize: "20px 20px",
          }}
        >
          <div
            className="inline-flex items-center origin-top-right transition-transform duration-150"
            style={{ transform: `scale(${zoom})` }}
          >
            {/* Root Client Hub Node */}
            <div
              data-mind-interactive="true"
              className="rounded-2xl p-4 min-w-[210px] accent-gradient text-white shadow-xl border border-white/20 shrink-0"
            >
              <div className="text-[10px] uppercase tracking-wider opacity-80 font-semibold">
                مركز تنظيم العميل
              </div>
              <div className="text-base font-extrabold mt-0.5 truncate max-w-[220px]">
                {plan.client_name}
              </div>
              <div className="flex items-center gap-2 mt-2.5 text-[11px] bg-black/20 rounded-lg px-2.5 py-1.5">
                <span>{filteredItems.length} ملف</span>
                <span>•</span>
                <span>{formatBytes(totalBytes)}</span>
                <span>•</span>
                <span className="font-bold">{plan.global_mode}</span>
              </div>
            </div>

            {/* Primary Branch Tree */}
            {roots.length === 0 ? (
              <div className="mr-8 card p-6 text-xs text-[var(--text-muted)]">
                لا توجد ملفات مطابقة للبحث الحالي
              </div>
            ) : (
              <div className="flex flex-col justify-center">
                {roots.map((r, idx) =>
                  renderNode(r, idx === 0, idx === roots.length - 1, roots.length === 1)
                )}
              </div>
            )}
          </div>
        </div>

        {/* Interactive Minimap Overlay */}
        {roots.length > 0 && (
          <div className="hidden md:block absolute bottom-3 left-3 w-48 rounded-xl bg-[var(--bg-card)]/90 border border-[var(--border-subtle)] backdrop-blur-md p-2.5 shadow-lg text-[10px]">
            <div className="flex items-center justify-between font-bold text-[var(--text-muted)] mb-1.5">
              <span>خريطة مصغّرة (Minimap)</span>
              <span>{Math.round(zoom * 100)}%</span>
            </div>
            <div className="space-y-1 max-h-24 overflow-y-auto">
              {roots.map((r) => {
                const meta = getFolderDisplayMeta(r.segment);
                const pct =
                  filteredItems.length > 0
                    ? Math.max(8, Math.round((r.totalFiles / filteredItems.length) * 100))
                    : 8;
                return (
                  <button
                    key={r.key}
                    onClick={() => {
                      setCollapsed((prev) => ({ ...prev, [r.key]: false }));
                      if (viewportRef.current) {
                        viewportRef.current.scrollTo({ top: 0, behavior: "smooth" });
                      }
                    }}
                    className="w-full text-right flex items-center gap-1.5 hover:bg-[var(--bg-elevated)] rounded px-1 py-0.5 cursor-pointer"
                  >
                    <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: meta.color }} />
                    <span className="truncate flex-1">{r.segment}</span>
                    <span className="text-[9px] text-[var(--text-muted)]">{r.totalFiles}</span>
                    <span className="w-10 h-1.5 rounded-full elevated overflow-hidden shrink-0">
                      <span
                        className="block h-full rounded-full"
                        style={{ width: `${pct}%`, backgroundColor: meta.color }}
                      />
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
