import { useEffect, useMemo, useRef, useState } from "react";
import { usePlanStore } from "../store/usePlanStore";
import { IconPencil } from "./Icons";
import {
  HOUR_START,
  HOUR_END,
  HOUR_PX,
  GRID_START_MIN,
  GRID_END_MIN,
  GRID_TOTAL_MIN,
  SNAP_MIN,
  WEEKDAYS,
  MONTHS,
  REPEATS,
  TYPE_COLORS,
  BLOCK_COLORS,
  pad2,
  hms,
  dayKey,
  addDays,
  mondayOf,
  toMin,
  snap,
  clamp,
  topPct,
  dispOfMin,
  minOfDisp,
  hourLabel,
  ringHours,
  repeatInstances,
  taskOptions,
} from "../lib/planUtils";

export default function PlanPage({ categories, onBack }) {
  const schedule = usePlanStore((s) => s.schedule);
  const addSlot = usePlanStore((s) => s.addSlot);
  const updateSlot = usePlanStore((s) => s.updateSlot);
  const removeSlot = usePlanStore((s) => s.removeSlot);
  const undoPlan = usePlanStore((s) => s.undo);
  const canUndo = usePlanStore((s) => s.past.length > 0);

  const [mode, setMode] = useState("day");
  const [anchor, setAnchor] = useState(() => new Date());
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState({ taskKey: "", date: dayKey(new Date()), start: "09:00", end: "10:00", repeat: "today", repeatDay: [], color: "", note: "" });
  const [err, setErr] = useState("");

  const dragState = useRef(null);
  const [draft, setDraft] = useState(null);

  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNowTick(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);

  const options = useMemo(() => taskOptions(categories), [categories]);

  const rows = useMemo(
    () =>
      schedule.map((r) => {
        const cat = (categories || []).find((c) => c.id === r.catId);
        const list = cat ? cat[r.type + "s"] || [] : [];
        const task = list[r.idx];
        if (!task || task._deleted) return null;
        return { ...r, label: task.label || r.label, catName: cat.name || r.catName };
      }),
    [schedule, categories]
  ).filter(Boolean);

  // View window for the current mode (used to expand recurrences).
  const win = useMemo(() => {
    if (mode === "week") {
      const ws = mondayOf(anchor);
      return { start: ws, end: addDays(ws, 6) };
    }
    if (mode === "month") {
      const start = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
      const end = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0);
      return { start, end };
    }
    return { start: new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate()), end: anchor };
  }, [mode, anchor]);

  const instances = useMemo(() => {
    const m = new Map();
    for (const r of rows) {
      for (const dk of repeatInstances(r, win.start, win.end)) {
        if (!m.has(dk)) m.set(dk, []);
        m.get(dk).push(r);
      }
    }
    return m;
  }, [rows, win]);

  const submit = () => {
    if (!form.taskKey) return setErr("Pick a task first.");
    const a = toMin(form.start);
    const b = toMin(form.end);
    if (b <= a) return setErr("End time must be after start time.");
    if (form.repeat === "weekly" && (form.repeatDay || []).length === 0)
      return setErr("Pick at least one day for the weekly repeat.");
    const opt = options.find((o) => o.key === form.taskKey);
    if (!opt) return setErr("That task no longer exists.");

    const payload = {
      catId: opt.catId,
      type: opt.type,
      idx: opt.idx,
      label: opt.label,
      catName: opt.catName,
      color: form.color || TYPE_COLORS[opt.type] || "var(--color-accent)",
      note: form.note || "",
      date: form.date,
      start: form.start || "09:00",
      end: form.end || "10:00",
      repeat: form.repeat || "today",
      repeatDay: Array.isArray(form.repeatDay) ? form.repeatDay : [Number(form.repeatDay) || 1],
    };
    if (editingId) updateSlot(editingId, payload);
    else addSlot(payload);
    setErr("");
    setFormOpen(false);
    setEditingId(null);
  };

  const openFormFor = (date) => {
    const now = new Date();
    const startH = clamp(now.getHours(), HOUR_START, HOUR_END - 2);
    const d = parseDay(date);
    const wd = d.getDay() === 0 ? 6 : d.getDay() - 1; // 0=Mon … 6=Sun
    setForm({ ...form, taskKey: "", date, repeat: "today", repeatDay: [wd], color: "", note: "", start: `${pad2(startH)}:00`, end: `${pad2(startH + 1)}:00` });
    setEditingId(null);
    setFormOpen(true);
  };

  const openEditFor = (row) => {
    setForm({
      taskKey: `${row.catId}::${row.type}::${row.idx}`,
      date: row.date,
      start: row.start,
      end: row.end,
      repeat: row.repeat || "today",
      repeatDay: Array.isArray(row.repeatDay) ? row.repeatDay : [Number(row.repeatDay) || 1],
      color: row.color || "",
      note: row.note || "",
    });
    setEditingId(row.id);
    setFormOpen(true);
  };

  // ── Drag + resize ────────────────────────────────────
  const gridMinFromClientY = (gridEl, clientY) => {
    const rect = gridEl.getBoundingClientRect();
    return ((clientY - rect.top) / rect.height) * GRID_TOTAL_MIN; // strip position (01:00 = 0)
  };

  const blockPos = (row, overrideMin) => {
    const a = overrideMin ? overrideMin.start : toMin(row.start);
    const b = (overrideMin ? overrideMin.end : toMin(row.end)) || a + 15;
    // Top-down strip starting at 01:00 am: a block's top edge = its start time.
    const top = topPct(a);
    // Box height == exactly the duration set; a tiny floor only keeps sub-5-min blocks grabbable.
    const height = Math.max(((b - a) / GRID_TOTAL_MIN) * 100, 0.35);
    return { top: `${top}%`, height: `${height}%` };
  };

  const onBlockPointerDown = (e, gridEl, row) => {
    if (e.button !== 0 || e.target.closest("button")) return;
    const bRect = e.currentTarget.getBoundingClientRect();
    const yInRect = e.clientY - bRect.top;
    const zone = Math.min(8, Math.max(5, bRect.height * 0.12));
    let mode = "move";
    if (yInRect < zone) mode = "resizeStart"; // top edge = start time (make it more before / later)
    else if (yInRect > bRect.height - zone) mode = "resizeEnd"; // bottom edge = end time (add/remove minutes)
    dragState.current = {
      id: row.id,
      grabDisp: gridMinFromClientY(gridEl, e.clientY),
      startDisp: dispOfMin(toMin(row.start)),
      endDisp: dispOfMin(toMin(row.end)),
      mode,
    };
    gridEl.setPointerCapture(e.pointerId);
    e.preventDefault();
  };

  const onGridPointerMove = (e, gridEl) => {
    const ds = dragState.current;
    if (!ds) return;
    const raw = gridMinFromClientY(gridEl, e.clientY);
    if (ds.mode === "resizeEnd") {
      const endDisp = clamp(snap(raw), ds.startDisp + SNAP_MIN, GRID_END_MIN);
      setDraft({ id: ds.id, start: minOfDisp(ds.startDisp), end: minOfDisp(endDisp) });
    } else if (ds.mode === "resizeStart") {
      const startDisp = clamp(snap(raw), GRID_START_MIN, ds.endDisp - SNAP_MIN);
      setDraft({ id: ds.id, start: minOfDisp(startDisp), end: minOfDisp(ds.endDisp) });
    } else {
      const dur = ds.endDisp - ds.startDisp;
      const startDisp = clamp(snap(ds.startDisp + (raw - ds.grabDisp)), GRID_START_MIN, GRID_END_MIN - SNAP_MIN);
      setDraft({ id: ds.id, start: minOfDisp(startDisp), end: minOfDisp(startDisp + dur) });
    }
  };

  const onGridPointerUp = () => {
    const ds = dragState.current;
    dragState.current = null;
    if (ds && draft && draft.id === ds.id) {
      updateSlot(ds.id, { start: hms(draft.start), end: hms(draft.end) });
    }
    setDraft(null);
  };

  // ── Rendering helpers ───────────────────────────────
  const renderDayColumn = (date) => {
    const key = dayKey(date);
    const dayRows = instances.get(key) || [];
    return (
      <div
        style={{ ...gridStyle, position: "relative" }}
        className="relative rounded-lg overflow-hidden select-none"
      >
        <div
          className="absolute inset-0 cursor-pointer"
          onClick={() => openFormFor(key)}
          title="Click to add a task"
        />
        {ringHours.map((h) => {
          const bandH = 100 / 24;
          return (
            <div
              key={h}
              className="absolute left-0 right-0"
              style={{ top: `${topPct(h * 60)}%`, height: `${bandH}%`, borderTop: "1px solid var(--color-border-subtle)" }}
            >
              <span className="absolute left-1.5 text-[10px] font-mono text-text-secondary" style={{ top: "2px" }}>
                {hourLabel(h)}
              </span>
            </div>
          );
        })}
        {(() => {
          const isToday = key === dayKey(new Date(nowTick));
          const nd = new Date(nowTick);
          const nowMin = nd.getHours() * 60 + nd.getMinutes();
          if (!isToday || nowMin < GRID_START_MIN || nowMin > GRID_END_MIN) return null;
          return (
            <div
              className="absolute pointer-events-none"
              style={{ left: 58, right: 0, top: `${topPct(nowMin)}%` }}
            >
              <div
                style={{
                  position: "absolute",
                  left: 0,
                  right: 0,
                  height: 3,
                  top: -1.5,
                  borderTop: "1.5px solid rgba(var(--danger-rgb), 0.9)",
                  borderBottom: "1.5px solid rgba(var(--danger-rgb), 0.9)",
                  background: "rgba(var(--danger-rgb), 0.10)",
                  backdropFilter: "blur(2px)",
                  WebkitBackdropFilter: "blur(2px)",
                  boxShadow: "0 2px 8px rgba(var(--danger-rgb), 0.18)",
                }}
              />
              <span
                style={{
                  position: "absolute",
                  right: 0,
                  top: -8,
                  fontSize: 9,
                  fontWeight: 700,
                  fontFamily: "var(--font-mono)",
                  color: "var(--color-danger)",
                  background: "rgba(var(--glass-rgb), 0.90)",
                  backdropFilter: "blur(4px)",
                  WebkitBackdropFilter: "blur(4px)",
                  border: "1px solid rgba(var(--danger-rgb), 0.42)",
                  borderRadius: 5,
                  padding: "1px 5px",
                  letterSpacing: "0.05em",
                }}
              >
                NOW {hms(nowMin)}
              </span>
            </div>
          );
        })()}
        {dayRows.map((row) => {
          const override = draft && draft.id === row.id ? draft : null;
          const pos = blockPos(row, override);
          const a = override ? override.start : toMin(row.start);
          const b = (override ? override.end : toMin(row.end)) || a + 15;
          const bigBox = b - a >= 34; // ~1 line fits (block px height == duration in minutes)
          const color = row.color || TYPE_COLORS[row.type] || "var(--color-accent)";
          return (
            <div
              key={row.id + key}
              className="absolute rounded-md px-1.5 py-0.5 flex flex-col cursor-grab active:cursor-grabbing"
              style={{
                ...pos,
                left: 58,
                width: "calc(100% - 64px)",
                background: `${color}22`,
                borderLeft: `3px solid ${color}`,
                border: `1px solid ${color}44`,
                borderLeftWidth: 3,
                touchAction: "none",
              }}
              title={`${row.label} (${row.repeat || "today"}) — drag middle to move, top edge = start time, bottom edge = end`}
              onPointerDown={(e) => onBlockPointerDown(e, e.currentTarget.closest(".plan-grid"), row)}
            >
              <div className="flex items-center gap-1 min-w-0">
                <span className="text-[10px] font-semibold text-heading truncate">
                  {row.label}
                  {!bigBox && row.note && (
                    <span className="font-normal italic text-text-secondary">&nbsp;·&nbsp;{row.note}</span>
                  )}
                </span>
                <span className="shrink-0 text-[10px] mono text-text-secondary">{row.start}–{row.end}</span>
                <span className="ml-auto shrink-0 flex items-center gap-0.5">
                  <button
                    onClick={() => openEditFor(row)}
                    className="text-text-secondary hover:text-heading text-[10px] leading-none px-0.5 rounded hover:bg-elevated"
                    aria-label={`Edit ${row.label}`}
                  >
                    <IconPencil size={11} />
                  </button>
                  <button
                    onClick={() => removeSlot(row.id)}
                    className="text-text-secondary hover:text-heading text-[10px] leading-none px-0.5 rounded hover:bg-elevated"
                    aria-label={`Remove ${row.label}`}
                  >
                    ×
                  </button>
                </span>
              </div>
              {bigBox && row.note && (
                <div className="leading-tight min-w-0">
                  <span className="text-[10px] italic text-text-secondary block truncate" title={row.note}>{row.note}</span>
                </div>
              )}
              <div className="absolute bottom-0 left-1 right-1 h-[5px] cursor-ns-resize rounded-b-md opacity-60 hover:opacity-100" style={{ background: `${color}55` }} />
              <div className="absolute top-0 left-1 right-1 h-[5px] cursor-ns-resize rounded-t-md opacity-60 hover:opacity-100" style={{ background: `${color}55` }} />
            </div>
          );
        })}
      </div>
    );
  };

  const gridStyle = { height: (HOUR_END - HOUR_START) * HOUR_PX };

  const weekStart = mondayOf(anchor);
  const monthGrid = useMemo(() => {
    const y = anchor.getFullYear();
    const m = anchor.getMonth();
    const first = new Date(y, m, 1);
    const startDow = first.getDay() === 0 ? 7 : first.getDay();
    const daysInMonth = new Date(y, m + 1, 0).getDate();
    const cells = [];
    for (let i = 1 - startDow; i <= daysInMonth - startDow; i++) {
      const d = addDays(first, i - 1);
      cells.push({ date: d, inMonth: d.getMonth() === m });
    }
    return cells;
  }, [anchor]);

  const nav = {
    title:
      mode === "day"
        ? `${WEEKDAYS[anchor.getDay() === 0 ? 6 : anchor.getDay() - 1]}, ${anchor.getDate()} ${MONTHS[anchor.getMonth()]}`
        : mode === "week"
        ? `Week of ${weekStart.getDate()} ${MONTHS[weekStart.getMonth()]}`
        : `${MONTHS[anchor.getMonth()]} ${anchor.getFullYear()}`,
    back() {
      if (mode === "day") setAnchor(addDays(anchor, -1));
      else if (mode === "week") setAnchor(addDays(anchor, -7));
      else setAnchor(new Date(anchor.getFullYear(), anchor.getMonth() - 1, 1));
    },
    fwd() {
      if (mode === "day") setAnchor(addDays(anchor, 1));
      else if (mode === "week") setAnchor(addDays(anchor, 7));
      else setAnchor(new Date(anchor.getFullYear(), anchor.getMonth() + 1, 1));
    },
    today() {
      setAnchor(new Date());
    },
  };

  const tab = (m, label) => (
    <button
      key={m}
      onClick={() => setMode(m)}
      className="px-3 py-1.5 text-xs font-semibold rounded-full transition-colors"
      style={{
        background: mode === m ? "var(--color-accent-muted)" : "transparent",
        color: mode === m ? "var(--color-accent)" : "var(--color-text-tertiary)",
        border: "1px solid " + (mode === m ? "var(--color-accent)" : "var(--color-border-subtle)"),
      }}
    >
      {label}
    </button>
  );

  const controlBtn = { border: "1px solid var(--color-border-subtle)", color: "var(--color-text-secondary)" };

  const selectCls = "bg-elevated border border-border-subtle rounded-lg px-2.5 py-1.5 text-xs text-heading outline-none";

  return (
    <div className="page-container py-4 flex flex-col gap-4">
      <div className="sticky top-[58px] z-30">
        <div className="controls-card flex flex-wrap items-center gap-2 rounded-2xl py-2 px-3">
        <button onClick={onBack} className="nav-btn" style={controlBtn} title="Back to dashboard">
          ← Dashboard
        </button>
        <div className="flex items-center gap-1.5 flex-wrap">
          {tab("day", "Day")}
          {tab("week", "Week")}
          {tab("month", "Month")}
        </div>
        <button onClick={nav.today} className="nav-btn" style={controlBtn}>Today</button>
        <div className="flex items-center gap-1">
          <button onClick={nav.back} className="nav-btn" style={controlBtn} aria-label="Previous">‹</button>
          <button onClick={nav.fwd} className="nav-btn" style={controlBtn} aria-label="Next">›</button>
        </div>
        {canUndo && (
          <button
            onClick={() => undoPlan()}
            className="nav-btn"
            style={controlBtn}
            title="Undo last change (moves, resizes, adds, deletes)"
          >
            ↩ Undo
          </button>
        )}
        <h2 className="text-base font-bold text-heading mx-1">{nav.title}</h2>
        <button
          onClick={() => {
            if (formOpen) {
              setFormOpen(false);
              setEditingId(null);
            } else openFormFor(dayKey(anchor));
          }}
          className="nav-btn nav-btn-primary ml-auto"
          style={formOpen ? { background: "var(--color-sunken)", color: "var(--color-text-tertiary)", border: "1px solid var(--color-border-subtle)" } : { background: "var(--color-accent)", color: "var(--color-on-accent)" }}
        >
          {formOpen ? "Cancel" : "+ Add task"}
        </button>
        </div>
      </div>

      {formOpen && (
        <div className="card p-4 flex flex-col gap-3">
          <div className="text-sm font-semibold text-heading">
            {editingId ? "Edit scheduled task" : "Schedule a task"}
            {editingId && <span className="ml-2 text-[10px] font-normal text-text-tertiary">edits apply to all repetitions</span>}
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <label className="flex flex-col gap-1 text-[11px] text-text-tertiary sm:col-span-2">
              Task
              <select value={form.taskKey} onChange={(e) => setForm({ ...form, taskKey: e.target.value })} className={selectCls}>
                <option value="">Pick a task…</option>
                <optgroup label="Actions">
                  {options.filter((o) => o.type === "action").map((o) => (
                    <option key={o.key} value={o.key}>{o.catName} › {o.label}</option>
                  ))}
                </optgroup>
                <optgroup label="Results">
                  {options.filter((o) => o.type === "result").map((o) => (
                    <option key={o.key} value={o.key}>{o.catName} › {o.label}</option>
                  ))}
                </optgroup>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-[11px] text-text-tertiary">
              Date
              <input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} className={selectCls} />
            </label>
            <label className="flex flex-col gap-1 text-[11px] text-text-tertiary">
              Start
              <input type="time" step={900} value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value })} className={selectCls} />
            </label>
            <label className="flex flex-col gap-1 text-[11px] text-text-tertiary">
              End
              <input type="time" step={900} value={form.end} onChange={(e) => setForm({ ...form, end: e.target.value })} className={selectCls} />
            </label>
            <label className="flex flex-col gap-1 text-[11px] text-text-tertiary">
              Repeat
              <select value={form.repeat} onChange={(e) => setForm({ ...form, repeat: e.target.value })} className={selectCls}>
                {REPEATS.map((r) => (
                  <option key={r.value} value={r.value}>{r.label}</option>
                ))}
              </select>
            </label>
            {form.repeat === "weekly" && (
              <label className="flex flex-col gap-1 text-[11px] text-text-tertiary">
                On which day(s) — weekly (pick 1 or more)
                <span className="flex flex-wrap gap-1.5">
                  {WEEKDAYS.map((d, i) => {
                    const on = (form.repeatDay || []).includes(i);
                    return (
                      <button
                        key={d}
                        type="button"
                        onClick={() =>
                          setForm({
                            ...form,
                            repeatDay: on ? form.repeatDay.filter((x) => x !== i) : [...form.repeatDay, i],
                          })
                        }
                        aria-pressed={on}
                        className="rounded-md px-2 py-1 text-[11px] font-semibold"
                        style={{
                          background: on ? "var(--color-accent)" : "rgba(var(--tint-rgb), 0.06)",
                          color: on ? "#FFFFFF" : "var(--color-text-secondary)",
                        }}
                      >
                        {d}
                      </button>
                    );
                  })}
                </span>
                {(form.repeatDay || []).length === 0 && (
                  <span className="text-[10px] text-text-tertiary">Pick at least one day.</span>
                )}
              </label>
            )}
            <label className="flex flex-col gap-1.5 text-[11px] text-text-tertiary">
              Color
              <span className="flex items-center gap-1.5">
                {BLOCK_COLORS.map((c) => {
                  const active = form.color === c;
                  return (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setForm({ ...form, color: active ? "" : c })}
                      aria-label={`Color ${c}`}
                      className="rounded-full"
                      style={{
                        width: 18,
                        height: 18,
                        background: c,
                        cursor: "pointer",
                        border: active ? "2px solid #FFFFFF" : "2px solid rgba(var(--tint-rgb), 0.18)",
                        boxShadow: active ? "0 0 0 2px var(--color-accent)" : "none",
                      }}
                    />
                  );
                })}
              </span>
            </label>
          </div>
          <label className="flex flex-col gap-1 text-[11px] text-text-tertiary">
            Note (comment on the task)
            <input
              type="text"
              value={form.note || ""}
              onChange={(e) => setForm({ ...form, note: e.target.value })}
              placeholder="Optional comment…"
              className={selectCls}
              maxLength={80}
            />
          </label>
          {err && <div className="text-xs text-danger">{err}</div>}
          <div className="flex gap-2">
            <button onClick={submit} className="nav-btn nav-btn-primary" style={{ background: "var(--color-accent)", color: "var(--color-on-accent)" }}>
              {editingId ? "Save changes" : "Add to schedule"}
            </button>
            {editingId && (
              <button
                onClick={() => { setFormOpen(false); setEditingId(null); }}
                className="nav-btn"
                style={controlBtn}
              >
                Cancel
              </button>
            )}
          </div>
        </div>
      )}

      {mode === "month" ? (
        <div className="card p-4">
          <div className="grid grid-cols-7 gap-1.5 mb-1.5">
            {WEEKDAYS.map((d) => (
              <div key={d} className="text-center text-[10px] font-semibold text-text-tertiary uppercase">{d}</div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-1.5">
            {monthGrid.map(({ date, inMonth }) => {
              const key = dayKey(date);
              const count = (instances.get(key) || []).length;
              const isToday = key === dayKey(new Date());
              return (
                <button
                  key={key}
                  onClick={() => { setAnchor(date); setMode("day"); }}
                  className="rounded-lg min-h-[52px] flex flex-col items-center justify-start pt-1.5 transition-colors overflow-hidden"
                  style={{
                    background: inMonth ? "rgba(var(--glass-rgb), 0.54)" : "transparent",
                    opacity: inMonth ? 1 : 0.35,
                    border: isToday ? "1px solid var(--color-accent)" : "1px solid var(--color-border-subtle)",
                    boxShadow: isToday ? "0 4px 12px -4px rgba(var(--accent-rgb), 0.32)" : undefined,
                  }}
                >
                  <span className="text-[11px] font-mono" style={{ color: inMonth ? "var(--color-text-primary)" : "var(--color-text-tertiary)" }}>
                    {date.getDate()}
                  </span>
                  {count > 0 && (
                    <span className="mt-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded-full"
                      style={{ background: "var(--color-accent-muted)", color: "var(--color-accent)" }}>
                      {count} task{count > 1 ? "s" : ""}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      ) : mode === "week" ? (
        <div className="card p-4">
          <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(7, minmax(0, 1fr))` }}>
            {Array.from({ length: 7 }, (_, i) => {
              const date = addDays(weekStart, i);
              const key = dayKey(date);
              const isToday = key === dayKey(new Date());
              return (
                <div key={i} className="min-w-0">
                  <div className="flex items-center justify-between px-1 mb-1">
                    <span className="text-[10px] font-semibold uppercase" style={{ color: isToday ? "var(--color-accent)" : "var(--color-text-tertiary)" }}>
                      {WEEKDAYS[i]} <span className="font-mono">{date.getDate()}</span>
                    </span>
                    <button
                      onClick={() => openFormFor(key)}
                      className="text-[11px] leading-none text-text-tertiary hover:text-accent px-1 rounded hover:bg-navy-400"
                      aria-label={`Add task on ${WEEKDAYS[i]}`}
                    >
                      +
                    </button>
                  </div>
                  <div
                    className="plan-grid"
                    onPointerMove={(e) => onGridPointerMove(e, e.currentTarget)}
                    onPointerUp={onGridPointerUp}
                    onPointerCancel={onGridPointerUp}
                  >
                    {renderDayColumn(date)}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="card p-4">
          <div className="mb-2 flex items-center justify-between">
            <div className="text-xs font-semibold text-heading">
              {WEEKDAYS[anchor.getDay() === 0 ? 6 : anchor.getDay() - 1]}, {anchor.getDate()} {MONTHS[anchor.getMonth()]}
            </div>
            <div className="text-[10px] text-text-tertiary hidden sm:inline">{dayKey(anchor)}</div>
          </div>
          <div
            className="plan-grid"
            onPointerMove={(e) => onGridPointerMove(e, e.currentTarget)}
            onPointerUp={onGridPointerUp}
            onPointerCancel={onGridPointerUp}
          >
            {renderDayColumn(anchor)}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3 text-[10px] text-text-tertiary">
        <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full" style={{ background: "var(--color-accent)" }} /> Action</span>
        <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full" style={{ background: "var(--color-accent-2)" }} /> Result</span>
        <span className="ml-auto">{schedule.length} scheduled task{schedule.length === 1 ? "" : "s"} stored on this device</span>
      </div>
    </div>
  );
}