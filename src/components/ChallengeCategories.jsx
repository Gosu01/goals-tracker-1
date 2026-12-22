// Per-category head-to-head board. Every category always shows a penalty slot
// (empty from day 0, visible from the start) and fills it in gold when any
// task/result inside that category sits at least `lagGap` percentage points
// behind the partner's same item. Only lagging items are ever listed — never
// the partner's full task list.

const GOLD = "var(--color-gold, #E8B44B)";
const TEAL = "var(--color-teal, #6DF5E3)";

function MiniBar({ percent, tone, expected = null }) {
  const width = Math.max(0, Math.min(100, Number(percent) || 0));
  const exp = expected == null ? null : Math.max(0, Math.min(100, Number(expected) || 0));
  return (
    <div className="relative h-1.5 rounded-full" style={{ background: "var(--color-elevated, rgba(0,0,0,0.25))" }}>
      <div className="h-full rounded-full transition-all" style={{ width: `${width}%`, background: tone }} />
      {exp != null && (
        <span
          aria-hidden="true"
          title={`Pace ${exp}%`}
          className="absolute top-[-2px] bottom-[-2px] w-[2px] rounded-full"
          style={{ left: `calc(${exp}% - 1px)`, background: "var(--color-text-tertiary)", opacity: 0.85 }}
        />
      )}
    </div>
  );
}

function PenaltySlot({ youPenalty, partnerPenalty, partnerName }) {
  const youHit = youPenalty > 0;
  const theyHit = partnerPenalty > 0;
  const filled = youHit || theyHit;
  return (
    <span
      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold whitespace-nowrap"
      style={{
        background: filled ? "rgba(232,180,75,0.14)" : "transparent",
        border: filled ? "1px solid rgba(232,180,75,0.45)" : "1px dashed var(--color-border-subtle)",
        color: filled ? GOLD : "var(--color-text-tertiary)",
      }}
      title="Penalty slot: fills when any task in this category lags behind your partner"
    >
      <span aria-hidden="true">{filled ? "\u25B2" : "\u25CB"}</span>
      {filled ? (
        <>
          {youHit && <span>You +{youPenalty}</span>}
          {youHit && theyHit && <span>·</span>}
          {theyHit && <span>{partnerName} +{partnerPenalty}</span>}
        </>
      ) : (
        <span>Penalty slot clear</span>
      )}
    </span>
  );
}

export default function ChallengeCategories({
  categories,
  partnerName = "Partner",
  lagGap = 25,
  expected = null,
  showExpected = false,
}) {
  const list = Array.isArray(categories) ? categories : [];
  if (list.length === 0) return null;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
        <h3 className="text-xs font-bold" style={{ color: "var(--color-heading)" }}>
          Category race &amp; penalty slots
        </h3>
        <span className="text-[10px]" style={{ color: "var(--color-text-tertiary)" }}>
          A slot fills when a task lags ≥{lagGap}% behind {partnerName}
        </span>
      </div>
      <ul className="flex flex-col gap-2">
        {list.map((c) => {
          const youPct = Math.max(0, Math.min(100, Number(c.youPct) || 0));
          const partnerPct = Math.max(0, Math.min(100, Number(c.partnerPct) || 0));
          const lagging = Array.isArray(c.lagging) ? c.lagging : [];
          const filled = (c.youPenalty || 0) > 0 || (c.partnerPenalty || 0) > 0;
          const expRaw = c.expected ?? expected;
          const exp = expRaw == null ? null : Math.max(0, Math.min(100, Number(expRaw) || 0));
          const showPace = showExpected && exp != null;
          return (
            <li
              key={c.name}
              className="rounded-xl p-2.5 flex flex-col gap-2"
              style={{
                background: "var(--color-sunken)",
                border: filled ? "1px solid rgba(232,180,75,0.4)" : "1px solid var(--color-border-subtle)",
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 min-w-0">
                  <span className="text-xs font-bold truncate" style={{ color: "var(--color-heading)" }}>
                    {c.name}
                  </span>
                  {showPace && (
                    <span
                      className="px-1.5 py-0.5 rounded-full text-[9px] font-bold tabular-nums shrink-0"
                      style={{
                        background: "var(--color-elevated, rgba(0,0,0,0.25))",
                        color: "var(--color-text-tertiary)",
                      }}
                      title="Expected progress by today"
                    >
                      Pace {exp}%
                    </span>
                  )}
                </span>
                <PenaltySlot
                  youPenalty={Number(c.youPenalty) || 0}
                  partnerPenalty={Number(c.partnerPenalty) || 0}
                  partnerName={partnerName}
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="flex flex-col gap-1 min-w-0">
                  <div className="flex items-baseline justify-between gap-1 text-[10px]">
                    <span style={{ color: "var(--color-text-secondary)" }}>You</span>
                    <span className="font-bold tabular-nums" style={{ color: "var(--color-accent)" }}>
                      {youPct}%
                    </span>
                  </div>
                  <MiniBar percent={youPct} tone="var(--color-accent)" expected={showPace ? exp : null} />
                </div>
                <div className="flex flex-col gap-1 min-w-0">
                  <div className="flex items-baseline justify-between gap-1 text-[10px]">
                    <span className="truncate" style={{ color: "var(--color-text-secondary)" }}>
                      {partnerName}
                    </span>
                    <span className="font-bold tabular-nums" style={{ color: "var(--color-heading)" }}>
                      {partnerPct}%
                    </span>
                  </div>
                  <MiniBar percent={partnerPct} tone={TEAL} expected={showPace ? exp : null} />
                </div>
              </div>

              {lagging.length > 0 && (
                <ul className="flex flex-col gap-1">
                  {lagging.map((it) => (
                    <li
                      key={`${it.side}-${it.label}`}
                      className="flex flex-wrap items-baseline justify-between gap-x-2 text-[10px] font-semibold"
                      style={{ color: GOLD }}
                    >
                      <span className="min-w-0 truncate">
                        {"\u25B2"} {it.label} — {it.side === "you" ? "you" : partnerName} behind
                      </span>
                      <span className="tabular-nums shrink-0">
                        You {it.youPct}% · {partnerName} {it.partnerPct}%
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
