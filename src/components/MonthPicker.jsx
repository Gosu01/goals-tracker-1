import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { userData } from "../data/goals";
import { statusOf, statusColor } from "../lib/score";
import { useGoalsStore } from "../store/useGoalsStore";
import { IconClose } from "./Icons";

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const monthKey = (y, m) => `${y}-${String(m).padStart(2, "0")}`;
const monthDays = (key) => {
  const [y, m] = String(key || "").split("-").map(Number);
  return y && m ? new Date(y, m, 0).getDate() : 30;
};
const localKey = () => {
  const d = new Date();
  return monthKey(d.getFullYear(), d.getMonth() + 1);
};

function HistoryRow({ log }) {
  const expected = log.expectedScore ?? Math.round((log.dayOfMonth / userData.totalDays) * 100);
  const status = statusOf(log.qualityScore, expected);
  const col = statusColor(status);
  const label = status === "AHEAD" ? "ahead" : status === "BEHIND" ? "behind" : "on pace";
  return (
    <div className="flex items-center justify-between py-1.5 border-b border-border-subtle last:border-0">
      <span className="flex items-center gap-2 text-xs">
        <span className="w-5 h-5 rounded-full flex items-center justify-center text-[10px] mono"
          style={{ background: "var(--color-navy-600)", color: "var(--color-text-tertiary)" }}>
          {log.dayOfMonth}
        </span>
        <span className="text-muted">Day {log.dayOfMonth}</span>
      </span>
      <span className="flex items-center gap-3">
        <span className="mono text-sm font-semibold" style={{ color: col }}>
          {Math.round(log.qualityScore)}%
        </span>
        <span className="text-[10px] uppercase tracking-wide px-2 py-0.5 rounded-full" style={{
          color: col,
          background: `${col}22`,
        }}>
          {label}
        </span>
      </span>
    </div>
  );
}

export default function MonthPicker() {
  const [now, setNow] = useState(new Date());
  const [open, setOpen] = useState(false);
  const [gridYear, setGridYear] = useState(new Date().getFullYear());
  const selectedMonth = useGoalsStore((s) => s.selectedMonth);
  const monthlySnapshots = useGoalsStore((s) => s.monthlySnapshots);
  const serverSnapshotMonths = useGoalsStore((s) => s.serverSnapshotMonths);
  const logs = useGoalsStore((s) => s.progressLogs);
  const switchMonth = useGoalsStore((s) => s.switchMonth);
  const goLive = useGoalsStore((s) => s.goLive);

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(id);
  }, []);

  const [selYear, selMonthIdx] = (selectedMonth || localKey()).split("-").map(Number);
  const viewed = new Date(selYear, selMonthIdx - 1, 1);
  const viewedMonthName = MONTHS[viewed.getMonth()];
  const viewedYear = viewed.getFullYear();
  const daysTotal = monthDays(selectedMonth);

  const viewedLogs = (logs || [])
    .filter((l) => Number(l.year) === viewedYear && Number(l.month) === selMonthIdx)
    .sort((a, b) => a.dayOfMonth - b.dayOfMonth);

  const selectMonth = (monthIdx) => {
    switchMonth(monthKey(gridYear, monthIdx + 1));
    setOpen(false);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex items-center gap-2 px-3 py-1.5 rounded-full cursor-pointer transition-all btn-lift"
        style={{
          background: "var(--color-accent-muted)",
          border: "1px solid rgba(var(--accent-rgb), 0.20)",
          boxShadow: "inset 0 1px 0 rgba(var(--edge-rgb), 0.55)",
        }}
        title="Choose your month"
      >
        <span className="text-xs font-bold text-heading tracking-wide">
          {viewedMonthName} {viewedYear}
        </span>
        <span className="text-[10px] font-semibold text-accent px-2 py-0.5 rounded-full hidden sm:inline" style={{ background: "rgba(var(--accent-rgb), 0.10)" }}>
          {daysTotal} days
        </span>
        <span className="text-text-tertiary text-xs" aria-hidden="true">▾</span>
      </button>

      {open &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4"
            style={{ background: "var(--scrim)", backdropFilter: "blur(8px)" }}
            onClick={() => setOpen(false)}
          >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Choose your month"
            className="modal-panel relative w-full max-w-xs rounded-[24px] border border-border-subtle bg-elevated p-4 shadow-2xl"
            style={{ boxShadow: "inset 0 1px 0 rgba(var(--edge-rgb), 0.96), 0 28px 64px -24px rgba(var(--shadow-rgb), 0.42)" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-2">
              <span className="caption text-text-tertiary">Choose your month</span>
              <button type="button" onClick={() => setOpen(false)} className="text-text-tertiary hover:text-heading" aria-label="Close"><IconClose size={13} /></button>
            </div>
            <div className="flex items-center justify-between mb-2">
              <span className="flex items-center gap-1">
                <button type="button" onClick={() => setGridYear((y) => y - 1)} className="stepper-btn" aria-label="Previous year">‹</button>
                <span className="mono text-heading text-sm w-14 text-center">{gridYear}</span>
                <button type="button" onClick={() => setGridYear((y) => y + 1)} className="stepper-btn" aria-label="Next year">›</button>
              </span>
              <button type="button" onClick={() => { setGridYear(now.getFullYear()); goLive(); setOpen(false); }} className="text-[11px] text-accent hover:bg-navy-600 px-2 py-1 rounded-md transition-colors">
                Today
              </button>
            </div>
            <div className="grid grid-cols-3 gap-1">
              {MONTHS.map((m, i) => {
                const key = monthKey(gridYear, i + 1);
                const has = !!monthlySnapshots[key] || serverSnapshotMonths.includes(key);
                const isSel = key === selectedMonth;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => selectMonth(i)}
                    className={`relative rounded-lg px-2 py-2 text-xs text-left transition-colors ${isSel ? "bg-accent text-on-accent font-semibold shadow-sm" : "text-muted hover:bg-navy-400 hover:text-heading"}`}
                  >
                    {m.slice(0, 3)}
                    {has && !isSel && (
                      <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full" style={{ background: "var(--color-success)" }} />
                    )}
                  </button>
                );
              })}
            </div>
            <div className="mt-3 pt-2" style={{ borderTop: "1px solid var(--color-border-subtle)" }}>
              <div className="flex items-center justify-between mb-1">
                <span className="text-xs font-semibold text-heading">
                  {viewedMonthName} {viewedYear} — History
                </span>
                <span className="text-[11px] text-text-tertiary">
                  {viewedLogs.length} day{viewedLogs.length === 1 ? "" : "s"} logged
                </span>
              </div>
              <div className="max-h-44 overflow-y-auto">
                {viewedLogs.length === 0 ? (
                  <p className="text-sm text-text-tertiary py-3 text-center">Nothing logged this month.</p>
                ) : (
                  viewedLogs.map((log) => <HistoryRow key={log.dayOfMonth} log={log} />)
                )}
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
}