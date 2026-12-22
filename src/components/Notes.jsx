import { useEffect, useRef, useState } from "react";
import useDialogBehavior from "../lib/useDialogBehavior";
import useBackdropClose from "../lib/useBackdropClose";
import { api, getAccessToken } from "../lib/api";
import { useGoalsStore } from "../store/useGoalsStore";
import { IconClose } from "./Icons";
import { makeExampleDays, isSeededTaskList } from "../lib/seedExamples";
import { scopeKey } from "../lib/storageScope";
import {
  NOTES_BASE, DAYS_BASE, ROW_H, MONTHS, WEEKDAYS, dk, dayLabel, monthKey, monthDays, loadNotes, loadDayRec,
  todayKeyOf, isDayKey, archiveInto, seededDatesToDrop,
} from "../lib/notesStorage";
import EditNote from "./notes/EditNote";

export default function Notes() {
  // Server-backed sessions read/write through the API; localStorage stays the
  // offline cache.
  const isServerBacked = useGoalsStore((st) => st.isServerBacked === true);
  const [open, setOpen] = useState(false);
  const [notes, setNotes] = useState(() => loadNotes());
  const [dayRec, setDayRec] = useState(() => loadDayRec());
  const [draft, setDraft] = useState("");
  const [editingId, setEditingId] = useState(null);
  const [editMode, setEditMode] = useState(false);
  // "list" = the live checklist; "days" = saved days history.
  const [view, setView] = useState("list");
  const [gridYear, setGridYear] = useState(new Date().getFullYear());
  const [gridMonth, setGridMonth] = useState(new Date().getMonth());
  const [activeDay, setActiveDay] = useState(null);
  const inputRef = useRef(null);
  const dragId = useRef(null);
  const justDragged = useRef(false);
  const latestNotes = useRef(notes);
  const dayRecRef = useRef(dayRec);
  const dropRef = useRef([]);
  const panelRef = useDialogBehavior(open, () => setOpen(false));
  const backdrop = useBackdropClose(() => setOpen(false));
  const identity = useGoalsStore((st) => (st.isGuest ? "guest" : st.user?.email || "guest"));
  const rolledRef = useRef(false);
  // The account's copy has been read (or there is no account). No write goes
  // out before this: a mount-time PUT/DELETE used to push this device's empty
  // or stale sheet over the account's real one.
  const [syncedFor, setSyncedFor] = useState(null);
  useEffect(() => {
    dayRecRef.current = dayRec;
  }, [dayRec]);

  // A new day (midnight) starts with an empty checklist: yesterday's list is
  // frozen into that day's history so it lives "only for that day", and the
  // standing list clears. Carry yesterday's tasks back with the button below.
  //
  // `rolledRef` records that this device already filed a day. The load effect
  // reads it: the server still holds yesterday's standing list, and re-loading
  // it after the rollover put yesterday's tasks back on today's sheet.
  const rollToToday = () => {
    const today = todayKeyOf();
    const prev = dayRecRef.current;
    const prevLast = prev?.lastDay;
    if (prevLast && prevLast !== today) {
      const next = {
        lastDay: today,
        map: archiveInto(prev, latestNotes.current, prevLast),
        seeded: prev?.seeded === true,
      };
      // Both mount effects call this, and the ref they read has to move with
      // the state: the second call still saw the OLD day and archived the list
      // a second time under a different date. The same note ids then landed on
      // two dates, which the server rejected with a unique-constraint failure
      // that rolled back the whole day map — so the history never saved.
      dayRecRef.current = next;
      latestNotes.current = [];
      rolledRef.current = true;
      setDayRec(next);
      setNotes([]);
      return true;
    }
    if (!prev || !prevLast) {
      const next = { lastDay: today, map: prev?.map || {}, seeded: prev?.seeded === true };
      dayRecRef.current = next;
      setDayRec(next);
    }
    return false;
  };

  // Run the rollover on mount, whenever the checklist opens/closes (the old
  // "archive the previous day" hook), and on a minute tick so a tab that stays
  // open past midnight still clears without a reload.
  useEffect(() => {
    rollToToday();
  }, [open]);
  useEffect(() => {
    rollToToday();
    const id = setInterval(() => {
      if (dayRecRef.current?.lastDay !== todayKeyOf()) rollToToday();
    }, 60 * 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    latestNotes.current = notes;
    localStorage.setItem(scopeKey(NOTES_BASE), JSON.stringify(notes));
    // Only write to the account whose copy is already in memory. Before that,
    // an empty local list issued `clearNotes()` on mount and deleted the
    // standing list the user had typed on another device.
    if (isServerBacked && getAccessToken() && syncedFor === identity) {
      if (notes.length === 0) {
        // A cleared checklist means the standing list on the server goes too;
        // merge mode only upserts and would resurrect the old rows on reload.
        api.clearNotes().catch((err) => console.error("[checklist] clear failed", err));
      } else {
        api.saveNotes({ mode: "merge", notes }).catch((err) => console.error("[checklist] notes save failed", err));
      }
    }
  }, [notes, isServerBacked, syncedFor, identity]);

  useEffect(() => {
    localStorage.setItem(scopeKey(DAYS_BASE), JSON.stringify(dayRec));
    if (isServerBacked && getAccessToken() && syncedFor === identity) {
      // `seeded` has to travel with the save: the server stores it next to
      // lastDay, and leaving it out reset the flag to false on every save.
      const drop = dropRef.current;
      dropRef.current = [];
      api
        .saveNotes({
          mode: "merge",
          days: {
            map: dayRec?.map || {},
            lastDay: dayRec?.lastDay,
            seeded: dayRec?.seeded === true,
            ...(drop.length ? { drop } : {}),
          },
        })
        .catch((err) => console.error("[checklist] day-history save failed", err));
    }
  }, [dayRec, isServerBacked, syncedFor, identity]);

  // The demo account gets a lived-in history so the Days view and the tour
  // have something to show. Real accounts never do: a fake day is
  // indistinguishable from work that went missing.
  useEffect(() => {
    if (isServerBacked || identity !== "guest") return;
    if (dayRec.seeded) return;
    const realDays = Object.keys(dayRec.map || {}).filter(isDayKey);
    if (realDays.length >= 10) return;
    setDayRec({ ...dayRec, map: { ...makeExampleDays(), ...dayRec.map }, seeded: true });
    // Once per identity; later edits must not re-seed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isServerBacked, identity]);

  // The checklist and its day history belong to the identity that wrote them.
  // Without this, logging in (or out) kept the previous account's sheet in
  // memory and the next save wrote it into the new account's slot — so a day
  // looked saved under the wrong name, or vanished.
  const lastIdentity = useRef(identity);
  useEffect(() => {
    // Mount already loaded this identity's copy — only reload on a real switch,
    // otherwise it would undo the midnight archive that just ran.
    if (lastIdentity.current === identity) return;
    lastIdentity.current = identity;
    setSyncedFor(null);
    rolledRef.current = false;
    const list = loadNotes();
    const rec = loadDayRec();
    latestNotes.current = list;
    dayRecRef.current = rec;
    setNotes(list);
    setDayRec(rec);
    // File that identity's stale day straight away. Waiting for the minute
    // tick let the server's standing list land on top of it first.
    rollToToday();
    setActiveDay(null);
    setView("list");
    setEditMode(false);
    setDraft("");
  }, [identity]);

  useEffect(() => {
    if (open && view === "list") inputRef.current?.focus();
  }, [open, view]);

  // A server-backed session loads the account's notes from the API rather than
  // from this device's cache. The access token only exists once
  // restoreSession/app adoption has run, so wait for sessionRestoring to clear
  // before firing: the first mount on a reload has the flag and no token yet.
  const sessionRestoring = useGoalsStore((st) => st.sessionRestoring);
  useEffect(() => {
    if (!isServerBacked) {
      setSyncedFor(null);
      return;
    }
    if (!getAccessToken() || sessionRestoring) return;
    let alive = true;
    setSyncedFor(null);
    api
      .getNotes()
      .then((res) => {
        if (!alive) return;
        const today = todayKeyOf();
        const prev = dayRecRef.current || { lastDay: null, map: {}, seeded: false };
        const serverDays = res?.days || {};
        const serverNotes = Array.isArray(res?.notes) ? res.notes : [];
        const serverLast = serverDays.lastDay || null;
        const seeded = prev.seeded === true || serverDays.seeded === true;

        // Merge the day maps. The server fills in the days this device has
        // never seen; the local copy wins where it actually has rows, because
        // a save that failed leaves the server behind. An empty local day must
        // never erase a full server day, though.
        const map = { ...(serverDays.map || {}) };
        for (const [date, rows] of Object.entries(prev.map || {})) {
          if (!isDayKey(date)) continue;
          if (Array.isArray(rows) && rows.length > 0) map[date] = rows;
          else if (!Array.isArray(map[date])) map[date] = rows;
        }

        // Accounts never show example furniture; delete the ones older builds
        // wrote into them.
        const drop = seededDatesToDrop(map, seeded);
        for (const date of drop) delete map[date];
        if (drop.length) {
          dropRef.current = Array.from(new Set([...dropRef.current, ...drop]));
        }

        let list = latestNotes.current;
        // Adopt the server's list only when this device has nothing and did
        // not just file a day. Otherwise it replaced tasks typed here — and a
        // device with an empty cache silently erased the account's list.
        if (list.length === 0 && !rolledRef.current && serverNotes.length > 0) {
          if (serverLast && serverLast !== today) {
            Object.assign(map, archiveInto({ map }, serverNotes, serverLast));
          } else {
            list = serverNotes;
          }
        }
        // File this device's list under the day it was written for, then move
        // to today. (The mount roll normally did this already.)
        if (prev.lastDay && prev.lastDay !== today && list.length > 0) {
          Object.assign(map, archiveInto({ map }, list, prev.lastDay));
          list = [];
          rolledRef.current = true;
        }

        // A demo task carried into today is not the user's own work either.
        if (seeded && list.length > 0 && isSeededTaskList(list)) {
          list = [];
          rolledRef.current = true;
        }

        const next = { lastDay: today, map, seeded: true };
        dayRecRef.current = next;
        latestNotes.current = list;
        setDayRec(next);
        setNotes(list);
        setSyncedFor(identity);
      })
      .catch((err) => {
        console.error("[checklist] load failed", err);
        // Offline: keep reading and writing this device's cache, and try the
        // account again on the next mount.
        if (alive) setSyncedFor(identity);
      });
    return () => {
      alive = false;
    };
    // Runs once per successful restore; later edits flow through the save
    // effects above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isServerBacked, sessionRestoring, identity]);

  const addNote = () => {
    const text = draft.trim();
    if (!text) return;
    setNotes((prev) => [...prev, { id: crypto.randomUUID(), text, done: false }]);
    setDraft("");
  };

  const toggleNote = (id) => {
    setNotes((prev) => prev.map((n) => (n.id === id ? { ...n, done: !n.done } : n)));
  };

  const removeNote = (id) => {
    setNotes((prev) => prev.filter((n) => n.id !== id));
    if (editingId === id) setEditingId(null);
  };

  const saveEdit = (id, text) => {
    setNotes((prev) => prev.map((n) => (n.id === id ? { ...n, text } : n)));
    setEditingId(null);
  };

  // HTML5 drag reorder — hold a row and move it.
  const onRowDragStart = (e, id) => {
    dragId.current = id;
    justDragged.current = false;
    e.dataTransfer.setData("text/plain", id);
    e.dataTransfer.effectAllowed = "move";
  };

  const onRowDragOver = (e, id) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (!dragId.current || dragId.current === id) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const before = e.clientY < rect.top + rect.height / 2;
    setNotes((prev) => {
      const from = prev.findIndex((n) => n.id === dragId.current);
      const to = prev.findIndex((n) => n.id === id);
      if (from < 0 || to < 0 || from === to) return prev;
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      const toIdx = next.findIndex((n) => n.id === id);
      next.splice(before ? toIdx : toIdx + 1, 0, moved);
      return next;
    });
  };

  const onRowDragEnd = () => {
    // suppress a stray click right after a drop
    justDragged.current = true;
    setTimeout(() => {
      justDragged.current = false;
      dragId.current = null;
    }, 0);
  };

  const doneCount = notes.filter((n) => n.done).length;

  // ── Days history helpers ───────────────────────────
  const now = new Date();
  const todayKey = dk(now.getFullYear(), now.getMonth() + 1, now.getDate());
  const dayMap = dayRec?.map || {};
  // Today's list is still live — it is only frozen into history at midnight —
  // so mirror it into the Days view instead of showing a stale/absent copy.
  const viewMap =
    notes.length > 0
      ? { ...dayMap, [todayKey]: notes.map((n) => ({ id: n.id, text: n.text, done: !!n.done })) }
      : dayMap;
  const dayKeys = Object.keys(viewMap)
    .filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k))
    .sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
  const active = activeDay || dayKeys[0] || null;
  const gridTotal = monthDays(monthKey(gridYear, gridMonth + 1));
  const gridLeading = new Date(gridYear, gridMonth, 1).getDay();

  const openDays = () => {
    setGridMonth(now.getMonth());
    setGridYear(now.getFullYear());
    setActiveDay(dayKeys[0] || null);
    setView("days");
    setEditMode(false);
  };

  const shiftGridMonth = (delta) => {
    let m = gridMonth + delta;
    let y = gridYear;
    if (m < 0) { m = 11; y -= 1; }
    else if (m > 11) { m = 0; y += 1; }
    setGridMonth(m);
    setGridYear(y);
  };

  const scrollDay = (dir) => {
    if (dayKeys.length === 0) return;
    const idx = dayKeys.indexOf(active);
    const nxt = Math.max(0, Math.min(dayKeys.length - 1, idx + dir));
    if (dayKeys[nxt]) setActiveDay(dayKeys[nxt]);
  };

  // Carry-forward: the most recent saved day older than today, to pull back
  // into today's (normally empty) checklist with the button in the list view.
  const carryDay = dayKeys.find((k) => k < todayKey) || null;
  const carryTasks = carryDay ? dayMap[carryDay] || [] : [];
  const carryLastDay = () => {
    if (!carryTasks.length) return;
    // Fresh ids: the originals stay in their saved day, so reusing them would
    // put the same id in two days (and in two rows if carried twice).
    setNotes(carryTasks.map((n) => ({ id: crypto.randomUUID(), text: n.text, done: false })));
  };

  return (
    <>
      <div className="fab-notes fixed bottom-5 left-5 z-40 flex items-center gap-2">
        <button
          onClick={() => setOpen(true)}
          className="flex items-center gap-2 px-4 py-3 rounded-full font-bold text-sm"
          style={{
            background: "linear-gradient(145deg, rgba(var(--glass-rgb), 0.92), rgba(var(--glass-rgb), 0.82))",
            color: "var(--color-accent)",
            border: "1px solid rgba(var(--edge-rgb), 0.9)",
            boxShadow: "inset 0 1px 0 rgba(var(--edge-rgb), 0.96), 0 0 0 1px rgba(var(--shadow-rgb), 0.07), 0 10px 26px -12px rgba(var(--shadow-rgb), 0.32)",
          }}
          aria-label="Open checklist"
          title="Checklist"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4 4h16v16H4z" />
            <path d="M8 8h8M8 12h8M8 16h5" />
          </svg>
          <span className="fab-label">Checklist</span>
          {notes.length > 0 && (
            <span
              className="fab-notes-count grid place-items-center min-w-[20px] h-5 px-1 rounded-full text-[11px] font-bold"
              style={{ background: "var(--color-accent)", color: "var(--color-on-accent)" }}
            >
              {doneCount}/{notes.length}
            </span>
          )}
        </button>
      </div>

      {open && (
        <div
          className="notes-backdrop-in fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4"
          style={{ background: "var(--scrim)", backdropFilter: "blur(8px)", WebkitBackdropFilter: "blur(8px)" }}
          {...backdrop}
        >
          <div
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-label={view === "days" ? "Days history" : "Checklist"}
            tabIndex={-1}
            className="notes-pop w-full max-w-[540px] max-h-[min(86%,760px)] sm:max-h-[84%] flex flex-col rounded-2xl overflow-hidden"
            style={{
              border: "1px solid rgba(var(--edge-rgb), 0.9)",
              boxShadow:
                "inset 0 1px 0 rgba(var(--edge-rgb), 0.98), 0 0 0 1px rgba(var(--tint-rgb), 0.06), 0 34px 80px -30px rgba(var(--tint-rgb), 0.42)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Glass navbar — matches the site's floating controls card */}
            <div
              className="relative flex items-center justify-between gap-3 px-5 py-3"
              style={{
                background: "linear-gradient(180deg, rgba(var(--glass-rgb), 0.88), rgba(var(--glass-rgb), 0.78))",
                backdropFilter: "blur(18px) saturate(1.4)",
                WebkitBackdropFilter: "blur(18px) saturate(1.4)",
                borderBottom: "1px solid var(--color-border-subtle)",
                boxShadow:
                  "inset 0 1px 0 rgba(var(--edge-rgb), 0.96), 0 8px 18px -14px rgba(var(--tint-rgb), 0.28)",
              }}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className="grid place-items-center w-7 h-7 rounded-lg shrink-0"
                  style={{
                    background: "var(--color-accent-muted)",
                    color: "var(--color-accent)",
                    boxShadow: "inset 0 1px 0 rgba(var(--edge-rgb), 0.7)",
                  }}
                  aria-hidden="true"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M4 4h16v16H4z" />
                    <path d="M8 8h8M8 12h8M8 16h5" />
                  </svg>
                </span>
                <div className="min-w-0">
                  <h2
                    className={view === "days" ? "h2 text-heading" : "text-base font-bold leading-none"}
                    style={
                      view === "days"
                        ? { letterSpacing: "-0.01em" }
                        : { color: "var(--color-accent-strong)", fontFamily: "var(--font-display)", letterSpacing: "-0.01em" }
                    }
                  >
                    {view === "days" ? "Days history" : "Checklist"}
                  </h2>
                  <p className={view === "days" ? "caption mt-1 text-text-tertiary" : "text-[10px] mt-1"} style={view === "days" ? undefined : { color: "var(--color-text-tertiary)" }}>
                    {view === "days"
                      ? "tap a day to see what you typed and checked"
                      : editMode
                        ? "edit, delete or drag to reorder"
                        : "tick a line when it's done"}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={() => (view === "days" ? setView("list") : openDays())}
                  aria-pressed={view === "days"}
                  title={view === "days" ? "Back to today's checklist" : "Saved days history"}
                  className="grid place-items-center w-7 h-7 rounded-lg cursor-pointer transition-colors"
                  style={{
                    color: view === "days" ? "var(--color-on-accent)" : "var(--color-accent)",
                    background: view === "days" ? "var(--color-accent)" : "var(--color-sunken)",
                    boxShadow: view === "days" ? "0 4px 10px -4px rgba(var(--accent-rgb), 0.42)" : "none",
                  }}
                >
                  {view === "days" ? (
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M19 12H5M12 19l-7-7 7-7" />
                    </svg>
                  ) : (
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <rect x="3" y="5" width="18" height="16" rx="2" />
                      <line x1="8" y1="3" x2="8" y2="7" />
                      <line x1="16" y1="3" x2="16" y2="7" />
                      <line x1="3" y1="10" x2="21" y2="10" />
                    </svg>
                  )}
                </button>
                {notes.length > 0 && view !== "days" && (
                  <span
                    className="h-6 px-2.5 rounded-full grid place-items-center text-[11px] font-bold tabular-nums"
                    style={{ background: "var(--color-accent-muted)", color: "var(--color-accent)" }}
                  >
                    {doneCount}/{notes.length}
                  </span>
                )}
                {view === "list" && (
                  <button
                    onClick={() => setEditMode((m) => !m)}
                    aria-pressed={editMode}
                    title={editMode ? "Exit edit mode" : "Edit tasks"}
                    className="grid place-items-center w-7 h-7 rounded-lg cursor-pointer transition-colors"
                    style={{
                      color: editMode ? "var(--color-on-accent)" : "var(--color-accent)",
                      background: editMode ? "var(--color-accent)" : "var(--color-sunken)",
                      boxShadow: editMode ? "0 4px 10px -4px rgba(var(--accent-rgb), 0.42)" : "none",
                    }}
                  >
                    {editMode ? (
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M5 13l4 4 10-10" />
                      </svg>
                    ) : (
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
                      </svg>
                    )}
                  </button>
                )}
                <button
                  onClick={() => setOpen(false)}
                  aria-label="Close notes"
                  className="grid place-items-center w-7 h-7 rounded-lg cursor-pointer transition-colors"
                  style={{ color: "var(--color-text-secondary)", background: "var(--color-sunken)" }}
                >
                  <IconClose size={13} />
                </button>
              </div>
              <span
                aria-hidden="true"
                className="absolute left-5 right-5 bottom-0 h-px"
                style={{ background: "linear-gradient(90deg, transparent, rgba(var(--accent-rgb), 0.35), transparent)" }}
              />
            </div>

            {/* The paper — ruled lines, red margin, one per task line */}
            {view === "days" ? (
              <div
                className="notes-days flex-1 overflow-y-auto"
                style={{
                  background: "linear-gradient(180deg, #FBFDFC, #F4F9F7)",
                  padding: 16,
                }}
              >
                <div className="flex items-center justify-between mb-2">
                  <span className="flex items-center gap-1">
                    <button type="button" onClick={() => shiftGridMonth(-1)} className="stepper-btn" aria-label="Previous month">‹</button>
                    <span className="mono text-heading text-sm w-28 text-center">{MONTHS[gridMonth]} {gridYear}</span>
                    <button type="button" onClick={() => shiftGridMonth(1)} className="stepper-btn" aria-label="Next month">›</button>
                  </span>
                </div>
                <div className="grid grid-cols-7 gap-1 mb-1">
                  {WEEKDAYS.map((w) => (
                    <span key={w} className="text-center text-[10px] uppercase tracking-wide text-text-tertiary">{w}</span>
                  ))}
                </div>
                <div className="grid grid-cols-7 gap-1">
                  {Array.from({ length: gridLeading }).map((_, i) => (
                    <span key={`b${i}`} aria-hidden="true" />
                  ))}
                  {Array.from({ length: gridTotal }).map((_, i) => {
                    const d = i + 1;
                    const key = dk(gridYear, gridMonth + 1, d);
                    const saved = !!viewMap[key];
                    const isFuture = key > todayKey;
                    const isSel = key === active;
                    const isToday = key === todayKey;
                    return (
                      <button
                        key={key}
                        type="button"
                        disabled={isFuture}
                        onClick={() => setActiveDay(key)}
                        className={`relative aspect-square rounded-lg grid place-items-center text-xs transition-colors ${
                          isFuture
                            ? "text-text-tertiary/50 cursor-default"
                            : "text-heading hover:bg-accent-muted cursor-pointer"
                        } ${isSel ? "bg-accent text-on-accent font-semibold" : isToday ? "ring-1 ring-accent" : ""}`}
                        title={isFuture ? dayLabel(key) : saved ? `Open ${dayLabel(key)}` : `Look at ${dayLabel(key)}`}
                      >
                        <span>{d}</span>
                        {saved && !isSel && (
                          <span
                            className="absolute bottom-0.5 w-1 h-1 rounded-full"
                            style={{ background: "var(--color-accent)" }}
                            aria-hidden="true"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>

                <div className="mt-3 pt-2" style={{ borderTop: "1px solid var(--color-border-subtle)" }}>
                  <div className="flex items-center justify-between mb-2">
                    <button type="button" onClick={() => scrollDay(-1)} disabled={!active} className="stepper-btn" aria-label="Previous day">‹</button>
                    <span className="text-xs font-semibold text-heading">{active ? dayLabel(active) : "No saved days"}</span>
                    <button type="button" onClick={() => scrollDay(1)} disabled={!active} className="stepper-btn" aria-label="Next day">›</button>
                  </div>
                  {!active || (viewMap[active] || []).length === 0 ? (
                    <p className="text-sm text-muted">
                      {!active
                        ? "No saved days yet — today's list shows here, and each day is archived at midnight."
                        : active === todayKey
                          ? "Nothing on today's list yet."
                          : "Nothing was saved for this day."}
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {(viewMap[active] || []).map((n) => (
                        <div key={n.id} className="flex items-end gap-2" style={{ height: ROW_H }}>
                          <span
                            className="grid place-items-center shrink-0"
                            style={{
                              width: 16,
                              height: 16,
                              marginBottom: 7,
                              borderRadius: 4,
                              border: "2px solid " + (n.done ? "#0B7C73" : "var(--color-border-active)"),
                              background: n.done ? "#0B7C73" : "transparent",
                            }}
                          >
                            {n.done && (
                              <svg width="10" height="10" viewBox="0 0 24 24" fill="none">
                                <path d="M5 13l4 4 10-10" stroke="#FFFDF5" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
                              </svg>
                            )}
                          </span>
                          <span
                            className="flex-1 min-w-0 truncate text-[15px]"
                            style={{
                              color: n.done ? "var(--color-text-tertiary)" : "var(--color-heading)",
                              textDecoration: n.done ? "line-through" : undefined,
                              textDecorationColor: "var(--color-text-tertiary)",
                              paddingBottom: 2,
                            }}
                          >
                            {n.text}
                          </span>
                        </div>
                      ))}
                      <p className="text-[11px]" style={{ color: "var(--color-text-tertiary)" }}>
                        {active === todayKey ? "Today" : active}{" "}
                        <span style={{ opacity: 0.7 }}>
                          · {(viewMap[active] || []).filter((x) => x.done).length || 0}/{viewMap[active]?.length || 0} done
                        </span>
                      </p>
                    </div>
                  )}
                </div>
              </div>
            ) : (
            <div
              className="notes-sheet flex-1 overflow-y-auto"
              style={{ paddingLeft: 28, paddingRight: 22, paddingTop: 0, paddingBottom: 6 }}
            >
              <div style={{ paddingRight: 10 }}>
              {view === "list" && carryTasks.length > 0 && (
                <div className="mb-2 flex justify-center">
                  <button
                    type="button"
                    onClick={carryLastDay}
                    title={`Copy ${dayLabel(carryDay)}'s ${carryTasks.length} tasks in, unchecked`}
                    className="px-3 py-1 rounded-full text-[11px] font-semibold cursor-pointer transition-colors"
                    style={{
                      color: "#0B7C73",
                      background: "#EDF6F3",
                      border: "1px solid #0B7C73",
                    }}
                  >
                    Bring last day's tasks
                  </button>
                </div>
              )}
              {notes.length === 0 ? (
                <p className="text-sm" style={{ color: "#A1998A", height: ROW_H, lineHeight: `${ROW_H - 3}px`, paddingBottom: 2 }}>
                  Add a task below — a new line appears on the paper.
                </p>
              ) : (
                notes.map((n) =>
                  editingId === n.id ? (
                    <EditNote
                      key={n.id}
                      initial={n.text}
                      onSave={(text) => saveEdit(n.id, text)}
                      onCancel={() => setEditingId(null)}
                    />
                  ) : (
                    <div
                      key={n.id}
                      draggable={editMode}
                      onDragStart={(e) => onRowDragStart(e, n.id)}
                      onDragOver={(e) => onRowDragOver(e, n.id)}
                      onDragEnd={onRowDragEnd}
                      onDrop={(e) => e.preventDefault()}
                      className={`flex items-end gap-2 ${
                        editMode ? "group cursor-grab active:cursor-grabbing select-none" : ""
                      }`}
                      style={{ height: ROW_H }}
                    >
                      <span
                        className="grid place-items-center shrink-0"
                        style={{
                          width: 16,
                          height: 16,
                          marginBottom: 7,
                          borderRadius: 4,
                          border: "2px solid " + (n.done ? "#0B7C73" : "#C9BCA4"),
                          background: n.done ? "#0B7C73" : "transparent",
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleNote(n.id);
                        }}
                      >
                        {n.done && (
                          <svg width="10" height="10" viewBox="0 0 24 24" fill="none">
                            <path d="M5 13l4 4 10-10" stroke="#FFFDF5" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                        )}
                      </span>
                      <span
                        className="flex-1 min-w-0 truncate text-[15px]"
                        style={{
                          color: n.done ? "#ABA08C" : "#33291B",
                          textDecoration: n.done ? "line-through" : undefined,
                          textDecorationColor: "#ABA08C",
                          paddingBottom: 2,
                        }}
                        onClick={(e) => {
                          if (justDragged.current || editMode) return;
                          e.stopPropagation();
                          toggleNote(n.id);
                        }}
                      >
                        {n.text}
                      </span>

                      {editMode ? (
                        <>
                          {/* Edit + delete + drag handle — only in edit mode */}
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditingId(n.id);
                            }}
                            title="Edit"
                            aria-label="Edit"
                            className="grid place-items-center w-6 h-6 rounded shrink-0 cursor-pointer opacity-50 hover:opacity-100"
                            style={{ marginBottom: 4, color: "#0B7C73" }}
                          >
                            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
                            </svg>
                          </button>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              removeNote(n.id);
                            }}
                            title="Delete"
                            aria-label="Delete"
                            className="grid place-items-center w-6 h-6 rounded shrink-0 cursor-pointer opacity-50 hover:opacity-100"
                            style={{ marginBottom: 4, color: "#B4234F" }}
                          >
                            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6h14Z" />
                            </svg>
                          </button>
                        </>
                      ) : null}
                    </div>
                  )
                )
              )}
              </div>
            </div>
            )}

            {/* Glass footer — matches the site, input + accent Add */}
            {view === "list" && (
            <div
              className="px-5 py-3 flex items-center gap-2"
              style={{
                background: "linear-gradient(180deg, rgba(var(--glass-rgb), 0.86), rgba(var(--glass-rgb), 0.94))",
                backdropFilter: "blur(18px) saturate(1.4)",
                WebkitBackdropFilter: "blur(18px) saturate(1.4)",
                borderTop: "1px solid var(--color-border-subtle)",
                boxShadow:
                  "inset 0 1px 0 rgba(var(--edge-rgb), 0.92), 0 -8px 18px -14px rgba(var(--tint-rgb), 0.24)",
              }}
            >
              <input
                ref={inputRef}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") addNote();
                }}
                placeholder="Write a task… press Enter"
                className="flex-1 text-heading text-sm rounded-xl px-3 py-2 outline-none min-w-0"
                style={{
                  background: "rgba(var(--glass-rgb), 0.74)",
                  border: "1px solid var(--color-border-subtle)",
                  boxShadow: "inset 0 1px 2px rgba(var(--shadow-rgb), 0.05)",
                }}
              />
              <button
                onClick={addNote}
                className="btn-lift h-9 px-4 rounded-xl font-bold text-sm shrink-0 cursor-pointer"
                style={{ background: "var(--color-accent)", color: "var(--color-on-accent)" }}
              >
                Add
              </button>
            </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
