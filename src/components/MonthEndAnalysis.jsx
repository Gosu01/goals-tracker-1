import { actionPct, resultPct } from "../lib/score";
import useDialogBehavior from "../lib/useDialogBehavior";
import { IconTrendUp, IconCheckCircle, IconGauge, IconTrendDown } from "./Icons";

const SECTION_ICONS = {
  good: IconTrendUp,
  doingWell: IconCheckCircle,
  needsWork: IconGauge,
  bad: IconTrendDown,
};

function Section({ title, status, color, items }) {
  if (!items.length) return null;
  const Icon = SECTION_ICONS[status];
  return (
    <div className="mb-4">
      <div className="text-sm font-bold mb-2 flex items-center gap-2" style={{ color }}>
        {Icon ? <Icon size={14} /> : null} {title}
      </div>
      <ul className="space-y-1">
        {items.map((it, i) => (
          <li key={i} className="flex items-center gap-2 text-xs px-2.5 py-1.5 rounded-lg" style={{ background: "rgba(var(--tint-rgb), 0.04)" }}>
            <span className="font-medium text-heading truncate">{it.name}</span>
            <span className="text-[10px] text-text-tertiary">· {it.cat}</span>
            <span className="ml-auto text-[10px] font-mono font-semibold" style={{ color }}>{Math.round(it.pct)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function getAnalysis(cats) {
  const good = [];
  const bad = [];
  const doingWell = [];
  const needsWork = [];

  for (const cat of cats) {
    const actions = (cat.actions || []).filter((a) => !a._deleted);
    const results = (cat.results || []).filter((r) => !r._deleted);

    for (const a of actions) {
      const pct = actionPct(a);
      const item = { name: a.label, cat: cat.label, pct };
      if (pct >= 80) good.push(item);
      else if (pct >= 60) doingWell.push(item);
      else if (pct < 40) bad.push(item);
      else needsWork.push(item);
    }

    for (const r of results) {
      const pct = resultPct(r);
      const item = { name: r.label, cat: cat.label, pct };
      if (pct >= 80) good.push(item);
      else if (pct >= 60) doingWell.push(item);
      else if (pct < 40) bad.push(item);
      else needsWork.push(item);
    }
  }

  return { good, bad, doingWell, needsWork };
}

export default function MonthEndAnalysis({ cats, onClose }) {
  const panelRef = useDialogBehavior(true, onClose);
  const { good, bad, doingWell, needsWork } = getAnalysis(cats);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: "var(--scrim)", backdropFilter: "blur(8px)", WebkitBackdropFilter: "blur(8px)" }} onClick={onClose}>
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="month-analysis-title"
        tabIndex={-1}
        className="modal-panel w-full max-w-sm rounded-[26px] p-5"
        style={{
          background: "linear-gradient(145deg, rgba(var(--glass-rgb), 0.98), rgba(var(--glass-rgb), 0.94))",
          border: "1px solid rgba(var(--edge-rgb), 0.9)",
          boxShadow: "inset 0 1px 0 rgba(var(--edge-rgb), 0.98), 0 0 0 1px rgba(var(--shadow-rgb), 0.06), 0 32px 72px -28px rgba(var(--shadow-rgb), 0.42)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <h3 id="month-analysis-title" className="text-base font-bold text-heading">Month Analysis</h3>
          <button onClick={onClose} aria-label="Close month analysis" className="p-1 rounded-full hover:bg-navy-400 text-text-tertiary hover:text-heading text-sm w-7 h-7 flex items-center justify-center transition-colors">
            ×
          </button>
        </div>

        {!good.length && !bad.length && (
          <div className="text-center text-sm text-text-tertiary py-8">No data yet for this month.</div>
        )}

        <div className="max-h-72 overflow-y-auto scrollbar-thin">
          <Section title="Killing it" status="good" color="var(--chart-accent)" items={good} />
          <Section title="Doing well" status="doingWell" color="var(--color-accent-2)" items={doingWell} />
          <Section title="Needs work" status="needsWork" color="var(--color-orange)" items={needsWork} />
          <Section title="Slipping" status="bad" color="var(--chart-danger)" items={bad} />
        </div>
      </div>
    </div>
  );
}
