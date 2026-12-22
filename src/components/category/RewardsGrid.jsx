import { useState } from "react";
import { useGoalsStore } from "../../store/useGoalsStore";
import { checkRewardUnlock, computeOverallPct } from "../../lib/score";
import { PencilIcon, XIcon } from "./CategoryCardParts";

const ACCENT = "var(--color-accent)";

const PERIOD_GROUPS = [
  { key: "daily", title: "Daily Rewards" },
  { key: "weekly", title: "Weekly Rewards" },
  { key: "monthly", title: "Monthly Rewards" },
];

function rewardCostLabel(r) {
  if (r.thresholdType === "daily") return "When all today's daily tasks are done";
  if (r.thresholdType === "weekly") return "When all this week's tasks are done";
  if (r.thresholdType === "revenue") return typeof r.cost === "number" ? `$${r.cost}` : r.cost;
  if (r.thresholdType === "score") return `When score reaches ${r.cost}%`;
  if (r.thresholdType === "action" || r.thresholdType === "result") {
    const pct = r.linkedPercent ?? 100;
    const id = r.linkedActionId || r.linkedResultId;
    const allCats = useGoalsStore.getState().categories || [];
    let catName = "";
    let item = null;
    for (const c of allCats) {
      const found = (r.linkedActionId ? c.actions || [] : c.results || []).find((x) => x.id === id);
      if (found) { item = found; catName = c.isRewards ? "" : c.name; break; }
    }
    if (!item) return `When the linked task reaches ${pct}%`;
    const label = item.label || item.name || "task";
    const prefix = catName ? `${catName} – ${label}` : label;
    if (isMoneyItem(item) && item.target) {
      const amount = Math.round((pct / 100) * item.target);
      return `When ${prefix} reaches $${amount}/${Math.round(item.target)}`;
    }
    return `When ${prefix} reaches ${pct}%`;
  }
  return typeof r.cost === "number" ? `$${r.cost}` : r.cost;
}

function isMoneyItem(it) {
  const u = String(it?.unit || "").toLowerCase();
  const label = String(it?.label || "").toLowerCase();
  return u === "$" || u.includes("dollar") || /[$]|\bmoney\b|\bsaving\b|\bincome\b|\bearning\b/.test(label);
}

function findCategoryOfLinked(categories, reward) {
  if (!reward?.linkedActionId && !reward?.linkedResultId) return null;
  const id = reward.linkedActionId || reward.linkedResultId;
  return (categories || []).find((c) =>
    (c.actions || []).some((a) => a.id === id) || (c.results || []).some((r) => r.id === id)
  ) || null;
}

function RewardEditForm({ category, initial, onSubmit, onCancel }) {
  const allCategories = useGoalsStore((s) => s.categories);
  const [name, setName] = useState(initial?.name || "");
  const [linkType, setLinkType] = useState(
    initial?.thresholdType === "action" ? "action"
      : initial?.thresholdType === "result" ? "result" : "none"
  );
  const linkedCat = findCategoryOfLinked(allCategories, initial);
  const [linkCategoryId, setLinkCategoryId] = useState(linkedCat?.id || category?.id || allCategories?.[0]?.id || "");
  const [linkId, setLinkId] = useState(initial?.linkedActionId || initial?.linkedResultId || "");
  const [pct, setPct] = useState(String(initial?.linkedPercent ?? 100));
  const [period, setPeriod] = useState(initial?.period || "monthly");
  const [scoreCost, setScoreCost] = useState(String(initial?.cost ?? 80));
  const [price, setPrice] = useState(initial?.price != null ? String(initial.price) : "");

  const linkCategory = allCategories.find((c) => c.id === linkCategoryId) || category;
  const items = (linkType === "action" ? linkCategory?.actions : linkCategory?.results) || [];
  const selected = items.find((it) => it.id === linkId);
  const money = linkType !== "none" && isMoneyItem(selected);

  const submit = (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    const linkedActionId = linkType === "action" && linkId ? linkId : null;
    const linkedResultId = linkType === "result" && linkId ? linkId : null;
    const thresholdType = linkType === "action" ? "action" : linkType === "result" ? "result" : (initial?.thresholdType || "score");
    const isScore = linkType === "none" && (initial?.thresholdType == null || initial?.thresholdType === "score");
    const cost = isScore
      ? Math.max(0, Math.min(100, parseFloat(scoreCost) || 0))
      : initial?.cost ?? 0;
    onSubmit({
      name: name.trim(),
      period,
      thresholdType,
      ...(isScore ? { cost, threshold: cost } : {}),
      price: price === "" ? null : Math.max(0, parseFloat(price) || 0),
      linkedActionId,
      linkedResultId,
      linkedPercent: linkType === "none" ? null : Math.max(0, Math.min(100, parseFloat(pct) || 0)),
    });
  };

  const onPickCategory = (id) => {
    setLinkCategoryId(id);
    setLinkId("");
    setPct("100");
  };

  return (
    <form onSubmit={submit} className="slide-down flex flex-col gap-2 mb-3 rounded-lg p-3"
      style={{ background: "var(--color-sunken)", border: "1px solid var(--color-border-subtle)" }}>
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Reward name"
        className="w-full bg-elevated text-heading text-sm rounded-lg px-3 py-2 outline-none"
        style={{ border: "1px solid var(--color-border-subtle)" }}
      />
      <div className="flex items-center gap-1">
        <span className="text-text-tertiary text-xs">$</span>
        <input
          type="number"
          min="0"
          step="0.01"
          value={price}
          onChange={(e) => setPrice(e.target.value)}
          placeholder="Price it costs you (e.g. 25)"
          className="flex-1 bg-elevated text-heading text-sm rounded-lg px-3 py-2 outline-none"
          style={{ border: "1px solid var(--color-border-subtle)" }}
        />
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <label className="flex items-center gap-1 text-text-tertiary">Unlock when</label>
        <select
          value={linkType}
          onChange={(e) => { setLinkType(e.target.value); setLinkId(""); setPct("100"); }}
          className="bg-elevated text-heading text-xs rounded-lg px-2 py-1.5 outline-none"
          style={{ border: "1px solid var(--color-border-subtle)" }}
        >
          <option value="none" style={{ background: "var(--color-elevated)" }}>Score reaches</option>
          <option value="action" style={{ background: "var(--color-elevated)" }}>A task reaches</option>
          <option value="result" style={{ background: "var(--color-elevated)" }}>A result reaches</option>
        </select>
        {linkType === "none" ? (
          <div className="flex items-center gap-1">
            <input
              type="number"
              min="0"
              max="100"
              value={scoreCost}
              onChange={(e) => setScoreCost(e.target.value)}
              className="w-14 bg-elevated text-heading text-xs rounded-lg px-2 py-1.5 outline-none text-right"
              style={{ border: "1px solid var(--color-border-subtle)" }}
            />
            <span className="text-text-tertiary">%</span>
          </div>
        ) : (
          <>
            <select
              value={linkCategoryId}
              onChange={(e) => onPickCategory(e.target.value)}
              className="bg-elevated text-heading text-xs rounded-lg px-2 py-1.5 outline-none max-w-[150px]"
              style={{ border: "1px solid var(--color-border-subtle)" }}
              aria-label="Category"
            >
              {(allCategories || []).map((c) => (
                <option key={c.id} value={c.id} style={{ background: "var(--color-elevated)" }}>{c.name}</option>
              ))}
            </select>
            <select
              value={linkId}
              onChange={(e) => { setLinkId(e.target.value); setPct("100"); }}
              className="bg-elevated text-heading text-xs rounded-lg px-2 py-1.5 outline-none max-w-[150px]"
              style={{ border: "1px solid var(--color-border-subtle)" }}
              aria-label={linkType === "action" ? "Task" : "Result"}
            >
              <option value="" disabled style={{ background: "var(--color-elevated)" }}>
                {linkType === "action" ? "Choose task…" : "Choose result…"}
              </option>
              {items.map((it) => (
                <option key={it.id} value={it.id} style={{ background: "var(--color-elevated)" }}>
                  {it.label || it.name}{it.unit ? ` (${it.unit})` : ""}
                </option>
              ))}
            </select>
            <div className="flex items-center gap-1">
              {money ? (
                <>
                  <span className="text-text-tertiary">$</span>
                  <input
                    type="number"
                    min="0"
                    value={selected?.target ? String(Math.round(((parseFloat(pct) || 0) / 100) * selected.target)) : "0"}
                    onChange={(e) => {
                      const amt = Math.max(0, parseFloat(e.target.value) || 0);
                      const target = selected?.target;
                      setPct(target ? String(Math.min(100, (amt / target) * 100)) : "0");
                    }}
                    className="w-16 bg-elevated text-heading text-xs rounded-lg px-2 py-1.5 outline-none text-right"
                    style={{ border: "1px solid var(--color-border-subtle)" }}
                  />
                  <span className="text-text-tertiary">/ ${Math.round(selected?.target || 0)}</span>
                </>
              ) : (
                <>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    value={pct}
                    onChange={(e) => setPct(e.target.value)}
                    className="w-14 bg-elevated text-heading text-xs rounded-lg px-2 py-1.5 outline-none text-right"
                    style={{ border: "1px solid var(--color-border-subtle)" }}
                  />
                  <span className="text-text-tertiary">%</span>
                </>
              )}
            </div>
          </>
        )}
        <select
          value={period}
          onChange={(e) => setPeriod(e.target.value)}
          className="bg-elevated text-heading text-xs rounded-lg px-2 py-1.5 outline-none"
          style={{ border: "1px solid var(--color-border-subtle)" }}
        >
          <option value="daily" style={{ background: "var(--color-elevated)" }}>Daily</option>
          <option value="weekly" style={{ background: "var(--color-elevated)" }}>Weekly</option>
          <option value="monthly" style={{ background: "var(--color-elevated)" }}>Monthly</option>
        </select>
      </div>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="text-xs px-3 py-1.5 rounded-lg text-muted">Cancel</button>
        <button type="submit" className="text-xs px-3 py-1.5 rounded-lg font-semibold" style={{ background: ACCENT, color: "var(--color-on-accent)" }}>
          {initial ? "Save" : "Add reward"}
        </button>
      </div>
    </form>
  );
}

export default function RewardsGrid({ category, rewards, onClaim, onUnclaim, onAddReward, onUpdateReward, onDeleteReward }) {
  const allCategories = useGoalsStore((s) => s.categories);
  const qualityPercent = useGoalsStore((s) => s.dashboard?.stats?.qualityPercent ?? Math.round(computeOverallPct(allCategories)));
  const [editingId, setEditingId] = useState(null);
  const [adding, setAdding] = useState(false);

  const groups = PERIOD_GROUPS.map((g) => ({
    ...g,
    items: (rewards || []).filter((r) => (r.period || "monthly") === g.key),
  }));

  return (
    <div className="flex flex-col gap-5">
      {groups.map((g) => (
        <div key={g.key}>
          <h4 className="caption text-text-tertiary font-bold uppercase tracking-wide text-[11px] mb-2">
            {g.title}
          </h4>
          {g.items.length === 0 && !adding ? (
            <div className="text-xs text-text-tertiary">
              No {g.title} set yet
              <button onClick={() => setAdding(true)} className="ml-2 font-semibold" style={{ color: "var(--color-accent)" }}>
                + Add
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 max-sm:grid-cols-1 gap-3">
              {g.items.map((r) => {
                const unlocked = checkRewardUnlock(r, { categories: allCategories, stats: { qualityPercent } });
                const editing = editingId === r.id;
                return (
                  <div
                    key={r.id}
                    className="rounded-[10px] p-3.5 border flex flex-col justify-between gap-2 min-h-[96px] relative"
                    style={{
                      background: "var(--color-sunken)",
                      borderColor: r.claimed
                        ? "rgba(var(--accent-rgb), 0.45)"
                        : unlocked
                        ? "rgba(24,121,78,0.36)"
                        : "var(--color-border-subtle)",
                      opacity: r.claimed ? 0.75 : 1,
                    }}
                  >
                    {!editing && (
                      <div className="absolute top-1.5 right-1.5 flex items-center gap-1">
                        <button
                          onClick={() => { setAdding(false); setEditingId(r.id); }}
                          aria-label="Edit reward"
                          title="Edit reward"
                          className="p-0.5 cursor-pointer text-text-tertiary hover:text-heading transition-colors"
                        >
                          <PencilIcon show={false} />
                        </button>
                        <button
                          onClick={() => onDeleteReward(category.id, r.id)}
                          aria-label="Delete reward"
                          title="Remove reward"
                          className="p-0.5 cursor-pointer text-danger opacity-60 hover:opacity-100 transition-opacity"
                        >
                          <XIcon />
                        </button>
                      </div>
                    )}
                    {editing ? (
                      <RewardEditForm
                        category={category}
                        initial={r}
                        onSubmit={(data) => { onUpdateReward(category.id, r.id, data); setEditingId(null); }}
                        onCancel={() => setEditingId(null)}
                      />
                    ) : (
                      <>
                        <div className="flex items-start justify-between gap-1">
                          <div>
                            <div className="flex items-center gap-1.5">
                              <div className="text-heading text-sm font-bold leading-tight">{r.name}</div>
                            </div>
                            <div className="text-muted text-xs mt-0.5">{rewardCostLabel(r)}</div>
                          </div>
                          {r.claimed && (
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full shrink-0" style={{ background: "var(--color-accent-muted)", color: "var(--color-accent)" }}>
                              Claimed
                            </span>
                          )}
                        </div>
                        <div className="flex justify-between items-center gap-1.5">
                          <div className="flex items-center gap-1.5 min-w-0">
                            {r.price != null && (
                              <span className="text-[11px] font-bold shrink-0 rounded-full px-2 py-0.5" style={{ background: "rgba(var(--orange-rgb), 0.10)", color: "var(--color-orange)" }}>
                                ${Math.round(r.price)}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0 ml-auto">
                          {r.claimed && (
                            <button
                              onClick={() => onUnclaim(r.id)}
                              title="Redo / unclaim this reward"
                              className="btn-lift text-[10px] font-semibold px-2 py-1 rounded-full"
                              style={{ background: "var(--color-sunken)", color: "var(--color-text-tertiary)", border: "1px solid var(--color-border-subtle)" }}
                            >
                              Redo
                            </button>
                          )}
                          <button
                            disabled={!unlocked || r.claimed}
                            onClick={() => onClaim(r.id)}
                            className="btn-lift text-[11px] font-semibold px-3 py-1.5 rounded-full"
                            style={
                              r.claimed
                                ? { background: "rgba(24,121,78,0.10)", color: "var(--color-success)", border: "1px solid rgba(24,121,78,0.28)", cursor: "default" }
                                : unlocked
                                ? { background: "var(--color-accent-muted)", color: "var(--color-accent)", border: "1px solid rgba(var(--accent-rgb), 0.28)" }
                                : { background: "rgba(var(--danger-rgb), 0.09)", color: "var(--color-danger)", border: "1px solid rgba(var(--danger-rgb), 0.24)", opacity: 0.7 }
                            }
                          >
                            {r.claimed ? "Claimed" : unlocked ? "Claim" : "Locked"}
                          </button>
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
              {adding && (
                <RewardEditForm
                  category={category}
                  initial={null}
                  onSubmit={(data) => { onAddReward(category.id, data); setAdding(false); }}
                  onCancel={() => setAdding(false)}
                />
              )}
            </div>
          )}
        </div>
      ))}
      {!adding && (
        <button
          onClick={() => setAdding(true)}
          className="mt-1 text-xs font-semibold self-start"
          style={{ color: "var(--color-accent)" }}
        >
          + Add reward
        </button>
      )}
    </div>
  );
}
