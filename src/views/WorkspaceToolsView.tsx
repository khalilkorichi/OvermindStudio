import React, { useEffect, useMemo, useState, useCallback } from "react";
import {
  CheckSquare,
  Calendar as CalendarIcon,
  Timer,
  Play,
  Square,
  Plus,
  Trash2,
  List,
  Clock,
  CheckCircle2,
  Circle,
  BarChart3,
} from "lucide-react";
import { api } from "../api";
import type { ClientRecord, TaskRecord, TimeEntryRecord } from "../types";

function formatDuration(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export const WorkspaceToolsView: React.FC<{
  onNotify: (msg: string, level?: "info" | "success" | "warning" | "error") => void;
}> = ({ onNotify }) => {
  const [subTab, setSubTab] = useState<"tasks" | "time">("tasks");
  const [taskView, setTaskView] = useState<"list" | "calendar">("list");
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [entries, setEntries] = useState<TimeEntryRecord[]>([]);

  // New Task Form
  const [taskTitle, setTaskTitle] = useState("");
  const [taskClientId, setTaskClientId] = useState("");
  const [taskDue, setTaskDue] = useState(() => new Date().toISOString().slice(0, 10));
  const [taskPriority, setTaskPriority] = useState<"low" | "medium" | "high">("medium");

  // Calendar month cursor
  const [calYear, setCalYear] = useState(() => new Date().getFullYear());
  const [calMonth, setCalMonth] = useState(() => new Date().getMonth()); // 0..11

  // Live Timer
  const [timerClientId, setTimerClientId] = useState("");
  const [timerProject, setTimerProject] = useState("");
  const [runningSince, setRunningSince] = useState<number | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);

  const loadAll = useCallback(async () => {
    try {
      const [c, t, te] = await Promise.all([
        api.listClients(),
        api.listTasks(),
        api.listTimeEntries(),
      ]);
      setClients(c);
      setTasks(t);
      setEntries(te);
    } catch (e) {
      onNotify(`فشل التحميل: ${e}`, "error");
    }
  }, [onNotify]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!runningSince) {
      setElapsedSec(0);
      return;
    }
    const id = setInterval(() => {
      setElapsedSec(Math.max(1, Math.floor((Date.now() - runningSince) / 1000)));
    }, 1000);
    return () => clearInterval(id);
  }, [runningSince]);

  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskTitle.trim()) return;
    const cl = clients.find((c) => c.id === taskClientId);
    try {
      await api.upsertTask({
        id: "",
        client_id: cl?.id ?? "",
        client_name: cl?.name ?? "عام",
        title: taskTitle.trim(),
        due_date: taskDue,
        status: "todo",
        priority: taskPriority,
        notes: "",
        created_at: new Date().toISOString(),
      });
      setTaskTitle("");
      await loadAll();
      onNotify("تمت إضافة المهمة بنجاح", "success");
    } catch (err) {
      onNotify(`فشل إضافة المهمة: ${err}`, "error");
    }
  };

  const cycleTaskStatus = async (task: TaskRecord) => {
    const nextStatus =
      task.status === "todo" ? "in_progress" : task.status === "in_progress" ? "done" : "todo";
    try {
      await api.upsertTask({ ...task, status: nextStatus });
      await loadAll();
    } catch (e) {
      onNotify(String(e), "error");
    }
  };

  const handleDeleteTask = async (id: string) => {
    await api.deleteTask(id);
    await loadAll();
  };

  const handleStopTimer = async () => {
    if (!runningSince) return;
    const dur = Math.max(1, Math.floor((Date.now() - runningSince) / 1000));
    const cl = clients.find((c) => c.id === timerClientId);
    try {
      await api.addTimeEntry({
        id: "",
        client_id: cl?.id ?? "",
        client_name: cl?.name ?? "عمل عام",
        project: timerProject.trim() || "جلسة تصميم",
        started_at: new Date(runningSince).toISOString(),
        ended_at: new Date().toISOString(),
        duration_seconds: dur,
        notes: "",
      });
      setRunningSince(null);
      setElapsedSec(0);
      setTimerProject("");
      await loadAll();
      onNotify(`تم تسجيل ${formatDuration(dur)} في سجل الوقت ⏱️`, "success");
    } catch (e) {
      onNotify(String(e), "error");
    }
  };

  // Calendar grid for calYear / calMonth
  const calendarDays = useMemo(() => {
    const first = new Date(calYear, calMonth, 1);
    const startDow = first.getDay();
    const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
    const cells: { dateStr: string | null; day: number | null }[] = [];
    for (let i = 0; i < startDow; i++) cells.push({ dateStr: null, day: null });
    for (let d = 1; d <= daysInMonth; d++) {
      const ds = `${calYear}-${String(calMonth + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      cells.push({ dateStr: ds, day: d });
    }
    return cells;
  }, [calYear, calMonth]);

  // Monthly time report by client
  const monthlyReport = useMemo(() => {
    const nowMonth = new Date().toISOString().slice(0, 7); // YYYY-MM
    const map = new Map<string, number>();
    let total = 0;
    for (const e of entries) {
      if (e.started_at.startsWith(nowMonth)) {
        const key = e.client_name || "عمل عام";
        map.set(key, (map.get(key) ?? 0) + e.duration_seconds);
        total += e.duration_seconds;
      }
    }
    return {
      total,
      rows: Array.from(map.entries()).sort((a, b) => b[1] - a[1]),
    };
  }, [entries]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <CheckSquare className="w-6 h-6 text-[var(--accent-1)]" />
            المهام والمواعيد وتتبع الوقت
          </h1>
          <p className="text-sm text-[var(--text-muted)] mt-0.5">
            إدارة مواعيد تسليم العملاء مع عرض التقويم وتتبع ساعات العمل لكل مشروع وتقرير شهري
          </p>
        </div>

        <div className="flex rounded-xl overflow-hidden border border-[var(--border-subtle)] p-0.5 elevated text-xs">
          <button
            onClick={() => setSubTab("tasks")}
            className={`px-3.5 py-2 rounded-lg font-semibold flex items-center gap-1.5 cursor-pointer ${
              subTab === "tasks" ? "accent-gradient text-white" : "text-[var(--text-secondary)]"
            }`}
          >
            <CalendarIcon className="w-4 h-4" />
            المهام والتقويم ({tasks.filter((t) => t.status !== "done").length})
          </button>
          <button
            onClick={() => setSubTab("time")}
            className={`px-3.5 py-2 rounded-lg font-semibold flex items-center gap-1.5 cursor-pointer ${
              subTab === "time" ? "accent-gradient text-white" : "text-[var(--text-secondary)]"
            }`}
          >
            <Timer className="w-4 h-4" />
            تتبع الوقت ({formatDuration(monthlyReport.total)})
          </button>
        </div>
      </div>

      {subTab === "tasks" ? (
        <div className="space-y-4">
          {/* Quick Add Task Bar */}
          <form onSubmit={handleAddTask} className="card p-4 grid grid-cols-1 md:grid-cols-12 gap-2.5">
            <input
              value={taskTitle}
              onChange={(e) => setTaskTitle(e.target.value)}
              placeholder="عنوان المهمة أو موعد التسليم..."
              className="input-field md:col-span-4"
            />
            <select
              value={taskClientId}
              onChange={(e) => setTaskClientId(e.target.value)}
              className="input-field md:col-span-3"
            >
              <option value="">عميل عام</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <input
              type="date"
              value={taskDue}
              onChange={(e) => setTaskDue(e.target.value)}
              className="input-field md:col-span-2"
            />
            <select
              value={taskPriority}
              onChange={(e) => setTaskPriority(e.target.value as "low" | "medium" | "high")}
              className="input-field md:col-span-1"
            >
              <option value="high">عاجل</option>
              <option value="medium">متوسط</option>
              <option value="low">عادي</option>
            </select>
            <button type="submit" className="btn-primary md:col-span-2">
              <Plus className="w-4 h-4" />
              إضافة
            </button>
          </form>

          {/* List vs Calendar Switcher */}
          <div className="flex items-center justify-between">
            <div className="flex gap-1.5 text-xs">
              <button
                onClick={() => setTaskView("list")}
                className={`btn-secondary !py-1.5 ${
                  taskView === "list" ? "!border-[var(--accent-1)] text-[var(--accent-1)]" : ""
                }`}
              >
                <List className="w-3.5 h-3.5" />
                قائمة المهام
              </button>
              <button
                onClick={() => setTaskView("calendar")}
                className={`btn-secondary !py-1.5 ${
                  taskView === "calendar" ? "!border-[var(--accent-1)] text-[var(--accent-1)]" : ""
                }`}
              >
                <CalendarIcon className="w-3.5 h-3.5" />
                التقويم الشهري
              </button>
            </div>
            {taskView === "calendar" && (
              <div className="flex items-center gap-2 text-xs font-bold">
                <button
                  onClick={() => {
                    if (calMonth === 0) {
                      setCalMonth(11);
                      setCalYear((y) => y - 1);
                    } else setCalMonth((m) => m - 1);
                  }}
                  className="btn-secondary !py-1 !px-2.5"
                >
                  الشهر السابق
                </button>
                <span>
                  {calYear} / {String(calMonth + 1).padStart(2, "0")}
                </span>
                <button
                  onClick={() => {
                    if (calMonth === 11) {
                      setCalMonth(0);
                      setCalYear((y) => y + 1);
                    } else setCalMonth((m) => m + 1);
                  }}
                  className="btn-secondary !py-1 !px-2.5"
                >
                  الشهر التالي
                </button>
              </div>
            )}
          </div>

          {taskView === "list" ? (
            <div className="card divide-y divide-[var(--border-subtle)] overflow-hidden">
              {tasks.length === 0 ? (
                <div className="p-10 text-center text-sm text-[var(--text-muted)]">
                  لا توجد مهام مسجلة بعد — أضف أول مهمة أو موعد تسليم بالأعلى
                </div>
              ) : (
                tasks.map((t) => (
                  <div
                    key={t.id}
                    className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-[var(--bg-elevated)]/40"
                  >
                    <button
                      onClick={() => cycleTaskStatus(t)}
                      className="flex items-center gap-3 text-right flex-1 min-w-0 cursor-pointer"
                    >
                      {t.status === "done" ? (
                        <CheckCircle2 className="w-5 h-5 text-emerald-500 shrink-0" />
                      ) : t.status === "in_progress" ? (
                        <Clock className="w-5 h-5 text-amber-500 shrink-0" />
                      ) : (
                        <Circle className="w-5 h-5 text-[var(--text-muted)] shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div
                          className={`font-semibold text-sm truncate ${
                            t.status === "done" ? "line-through opacity-55" : ""
                          }`}
                        >
                          {t.title}
                        </div>
                        <div className="text-xs text-[var(--text-muted)] flex items-center gap-2 mt-0.5">
                          <span>{t.client_name}</span>
                          <span>•</span>
                          <span>موعد التسليم: {t.due_date || "غير محدد"}</span>
                        </div>
                      </div>
                    </button>
                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          t.priority === "high"
                            ? "bg-rose-500/15 text-rose-600 dark:text-rose-300"
                            : t.priority === "medium"
                            ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                            : "elevated text-[var(--text-muted)]"
                        }`}
                      >
                        {t.priority === "high" ? "عاجل" : t.priority === "medium" ? "متوسط" : "عادي"}
                      </span>
                      <button
                        onClick={() => handleDeleteTask(t.id)}
                        aria-label="حذف المهمة"
                        className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-rose-500 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          ) : (
            <div className="card p-4">
              <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] font-bold text-[var(--text-muted)] mb-2">
                {["أحد", "إثنين", "ثلاثاء", "أربعاء", "خميس", "جمعة", "سبت"].map((d) => (
                  <div key={d}>{d}</div>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-1.5">
                {calendarDays.map((cell, idx) => {
                  const dayTasks = cell.dateStr
                    ? tasks.filter((t) => t.due_date === cell.dateStr)
                    : [];
                  return (
                    <div
                      key={idx}
                      className={`min-h-[82px] rounded-xl p-1.5 border text-right ${
                        cell.day
                          ? "elevated border-[var(--border-subtle)]"
                          : "border-transparent opacity-30"
                      }`}
                    >
                      {cell.day && (
                        <>
                          <div className="text-[11px] font-bold text-[var(--text-muted)]">
                            {cell.day}
                          </div>
                          <div className="space-y-1 mt-1">
                            {dayTasks.slice(0, 3).map((dt) => (
                              <button
                                key={dt.id}
                                onClick={() => cycleTaskStatus(dt)}
                                className={`w-full text-right px-1.5 py-0.5 rounded text-[10px] truncate cursor-pointer ${
                                  dt.status === "done"
                                    ? "bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 line-through"
                                    : "bg-indigo-500/20 text-indigo-700 dark:text-indigo-200"
                                }`}
                                title={`${dt.title} (${dt.client_name})`}
                              >
                                {dt.title}
                              </button>
                            ))}
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Live Stopwatch + Entries */}
          <div className="lg:col-span-2 space-y-4">
            <div className="card p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="text-3xl font-extrabold font-mono tracking-wider text-[var(--accent-1)]">
                  {formatDuration(elapsedSec)}
                </div>
                {runningSince ? (
                  <button onClick={handleStopTimer} className="btn-danger !px-5">
                    <Square className="w-4 h-4" />
                    إيقاف وحفظ الجلسة
                  </button>
                ) : (
                  <button
                    onClick={() => setRunningSince(Date.now())}
                    className="btn-success !px-5"
                  >
                    <Play className="w-4 h-4" />
                    بدء المؤقت
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <select
                  value={timerClientId}
                  onChange={(e) => setTimerClientId(e.target.value)}
                  className="input-field"
                >
                  <option value="">عمل عام</option>
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <input
                  value={timerProject}
                  onChange={(e) => setTimerProject(e.target.value)}
                  className="input-field"
                  placeholder="اسم المشروع / البوست (اختياري)..."
                />
              </div>
            </div>

            <div className="card divide-y divide-[var(--border-subtle)] overflow-hidden">
              {entries.length === 0 ? (
                <div className="p-8 text-center text-sm text-[var(--text-muted)]">
                  لا توجد جلسات عمل مسجلة بعد
                </div>
              ) : (
                entries.slice(0, 30).map((en) => (
                  <div
                    key={en.id}
                    className="px-4 py-3 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-sm truncate">
                        {en.client_name} — <span className="font-normal">{en.project}</span>
                      </div>
                      <div className="text-[var(--text-muted)] mt-0.5">
                        {new Date(en.started_at).toLocaleString("ar-EG")}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="px-2.5 py-1 rounded-lg elevated font-mono font-bold text-[var(--accent-1)]">
                        {formatDuration(en.duration_seconds)}
                      </span>
                      <button
                        onClick={async () => {
                          await api.deleteTimeEntry(en.id);
                          loadAll();
                        }}
                        aria-label="حذف السجل"
                        className="p-1.5 rounded text-[var(--text-muted)] hover:text-rose-500 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Monthly Report */}
          <div className="card p-5 space-y-4">
            <h3 className="font-bold text-base flex items-center gap-2">
              <BarChart3 className="w-5 h-5 text-emerald-400" />
              التقرير الشهري لساعات العمل
            </h3>
            <div className="elevated rounded-xl p-4 text-center">
              <div className="text-xs text-[var(--text-muted)]">إجمالي الشهر الحالي</div>
              <div className="text-2xl font-extrabold font-mono mt-1 text-emerald-500">
                {formatDuration(monthlyReport.total)}
              </div>
            </div>
            <div className="space-y-2.5">
              {monthlyReport.rows.length === 0 ? (
                <div className="text-xs text-[var(--text-muted)] text-center py-4">
                  لا توجد ساعات مسجلة هذا الشهر
                </div>
              ) : (
                monthlyReport.rows.map(([name, secs]) => {
                  const pct =
                    monthlyReport.total > 0 ? Math.round((secs / monthlyReport.total) * 100) : 0;
                  return (
                    <div key={name} className="space-y-1 text-xs">
                      <div className="flex justify-between font-semibold">
                        <span className="truncate">{name}</span>
                        <span className="font-mono text-[var(--text-muted)]">
                          {formatDuration(secs)} ({pct}%)
                        </span>
                      </div>
                      <div className="h-2 rounded-full elevated overflow-hidden">
                        <div className="h-full accent-gradient" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
