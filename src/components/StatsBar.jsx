import { useEffect, useMemo, useState } from "react";
import { userData } from "../data/goals";
import { aggregateResultsPct, computeOverallPct } from "../lib/score";
import { useGoalsStore } from "../store/useGoalsStore";

const TRACK = "rgba(var(--tint-rgb), 0.10)"; // calm ring base on the frosted card
const EXECUTION = "var(--chart-exec)"; // raspberry — execution series
const DAYS = "var(--chart-days)"; // slate teal — days
const MONEY = "var(--chart-money)"; // deep amber — money
const RESULTS = "var(--chart-results)"; // burnt orange — results
const EXPECTED = "var(--chart-expected)"; // small expected marker

export default function StatsBar({ cats }) {
  const [moneyHidden, setMoneyHidden] = useState(true);
  const dashboard = useGoalsStore((s) => s.dashboard);
  const selectedMonth = useGoalsStore((s) => s.selectedMonth);
  const viewingHistory = useGoalsStore((s) => s.viewingHistory);

  const now = new Date();
  const liveKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const liveChallenge =
    !viewingHistory && selectedMonth === liveKey && dashboard?.stats?.challenge
      ? dashboard.stats.challenge
      : null;

  const stats = useMemo(() => {
    const actives = (cats || []).filter((c) => !c.isRewards);
    const totalActions = actives.reduce(
      (sum, c) => sum + (c.actions || []).filter((a) => !a._deleted).length,
      0
    );
    // Count actions that have any progress at all, plus the ones already at
    // target. The old count only included `current >= target`, so a month of
    // real work (5 of 20, 9 of 20) reported as "0 / 27 actions" and the whole
    // dashboard read as empty. The subtitle now reflects what it measures.
    const hitCount = actives.reduce(
      (sum, c) =>
        sum +
        (c.actions || [])
          .filter(
            (a) =>
              !a._deleted &&
              a.target > 0 &&
              (a.current >= a.target || a.current > 0)
          )
          .length,
      0
    );

    const score = Math.round(computeOverallPct(cats));
    const resultsPct = Math.round(aggregateResultsPct(cats));

    // Money dashboard: sum every "$"-unit result across ALL categories so any
    // money added anywhere reflects in the Money stat.
    const moneyItems = (cats || [])
      .flatMap((c) => c.results || [])
      .filter((r) => r.unit === "$");
    const moneyCurrent = moneyItems.reduce((s, r) => s + (r.current || 0), 0);
    const moneyTarget = moneyItems.reduce((s, r) => s + (r.target || 0), 0) || 1000;
    const moneyPct = moneyTarget > 0 ? Math.min(Math.round((moneyCurrent / moneyTarget) * 100), 100) : 0;

    const expectedPct = liveChallenge
      ? Math.round(dashboard?.stats?.expectedPercent ?? liveChallenge.expected ?? 0)
      : Math.round((userData.daysPassed / userData.totalDays) * 100);

    return [
      {
        key: "execution",
        label: "Execution",
        pct: score,
        center: `${score}%`,
        sub: `${hitCount} / ${totalActions} in progress`,
        color: EXECUTION,
        textColor: EXECUTION,
      },
      {
        key: "money",
        label: "Money",
        pct: moneyPct,
        center: `${moneyPct}%`,
        sub: moneyHidden ? "$*** of $***" : `$${moneyCurrent} of $${moneyTarget}`,
        color: MONEY,
        textColor: MONEY,
        maskable: true,
      },
      {
        key: "results",
        label: "Results",
        pct: resultsPct,
        center: `${resultsPct}%`,
        sub: "tracked · scored",
        color: RESULTS,
        textColor: RESULTS,
      },
      {
        key: "days",
        label: "Days",
        pct: expectedPct,
        center: liveChallenge
          ? `${liveChallenge.day}/${liveChallenge.days}`
          : `${userData.daysPassed}/${userData.totalDays}`,
        sub: liveChallenge ? "of the challenge" : "of the month",
        color: DAYS,
        textColor: "var(--color-text-primary)",
      },
    ].map((s) => ({ ...s, expectedPct }));
  }, [cats, moneyHidden, liveChallenge, dashboard]);

  return (
    <div
      className="card card-lift flex flex-wrap items-center justify-center gap-6 sm:gap-12 px-4 py-6"
    >
      {stats.map(({ key, ...ring }) => (
        <StatRing
          key={key}
          {...ring}
          masked={moneyHidden}
          onToggleMask={ring.maskable ? () => setMoneyHidden((v) => !v) : undefined}
        />
      ))}
    </div>
  );
}

function StatRing({ label, center, sub, pct, color, textColor, expectedPct, maskable, masked, onToggleMask }) {
  const size = 124;
  const stroke = 6;
  const r = (size - stroke) / 2 - 1;
  const cx = size / 2;
  const cy = size / 2;
  const C = 2 * Math.PI * r;
  const [animated, setAnimated] = useState(0);

  useEffect(() => {
    const id = requestAnimationFrame(() => setAnimated(pct));
    return () => cancelAnimationFrame(id);
  }, [pct]);

  const clamped = Math.max(0, Math.min(100, animated));
  const expAngle = (Math.max(0, Math.min(100, expectedPct)) / 100) * 2 * Math.PI - Math.PI / 2;
  const ex = cx + r * Math.cos(expAngle);
  const ey = cy + r * Math.sin(expAngle);

  return (
    <div className="flex flex-col items-center">
      <div className="relative grid place-items-center" style={{ width: size, height: size }}>
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          aria-hidden="true"
          style={{ position: "absolute", inset: 0, overflow: "visible" }}
        >
          <g transform={`rotate(-90 ${cx} ${cy})`}>
            <circle cx={cx} cy={cy} r={r} fill="none" stroke={TRACK} strokeWidth={stroke} />
            <circle
              cx={cx}
              cy={cy}
              r={r}
              fill="none"
              stroke={color}
              strokeWidth={stroke}
              strokeLinecap="round"
              strokeDasharray={C}
              strokeDashoffset={C * (1 - clamped / 100)}
              style={{
                transition: "stroke-dashoffset 0.8s cubic-bezier(0.22, 1, 0.36, 1)",
                filter: "drop-shadow(0 1px 1.5px rgba(var(--shadow-rgb), 0.18))",
              }}
            />
          </g>
          {/* Start marker at 12 o'clock */}
          <circle cx={cx} cy={cy - r} r="2.8" fill={color} />
          {/* Small grey point at the expected position */}
          <circle cx={ex} cy={ey} r="2.4" fill={EXPECTED} />
        </svg>
        <div className="stat-num" style={{ color: textColor || color, fontWeight: 800, fontSize: center.length > 5 ? 17 : 20 }}>
          {center}
        </div>
      </div>
      <div
        className="mt-3 text-[11px] font-bold uppercase tracking-[0.14em]"
        style={{ color: "var(--color-text-primary)" }}
      >
        {label}
      </div>
      <div className="flex items-center gap-1 text-[11px]" style={{ color: "var(--color-text-secondary)" }}>
        <span>{sub}</span>
        {maskable && (
          <button
            type="button"
            onClick={onToggleMask}
            className="cursor-pointer transition-colors"
            style={{ color: "var(--color-text-secondary)" }}
            title={masked ? "Show amount" : "Hide amount"}
            aria-label={masked ? "Show amount" : "Hide amount"}
          >
            <EyeIcon off={masked} />
          </button>
        )}
      </div>
    </div>
  );
}

function EyeIcon({ off }) {
  return (
    <svg
      width="11"
      height="11"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {off ? (
        <>
          <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
          <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
          <line x1="1" y1="1" x2="23" y2="23" />
        </>
      ) : (
        <>
          <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z" />
          <circle cx="12" cy="12" r="3" />
        </>
      )}
    </svg>
  );
}