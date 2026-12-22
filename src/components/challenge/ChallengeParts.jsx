import { useState } from "react";
import { api } from "../../lib/api";
import { IconFlame } from "../Icons";
import { fmtDate, fmtDelta, chipTones, ghostBtn } from "./challengeUtils";

export function Chip({ children, tone = "neutral" }) {
  return (
    <span
      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold whitespace-nowrap"
      style={chipTones[tone] || chipTones.neutral}
    >
      {children}
    </span>
  );
}

export function Bar({ percent, tone, expected = null }) {
  const width = Math.max(0, Math.min(100, Number(percent) || 0));
  const exp = expected == null ? null : Math.max(0, Math.min(100, Number(expected) || 0));
  return (
    <div className="relative h-2 rounded-full" style={{ background: "var(--color-sunken)" }}>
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

export function SideCard({ label, m, highlight, showPace = false }) {
  const exp = showPace && m?.expected != null ? Math.max(0, Math.min(100, Number(m.expected) || 0)) : null;
  const delta = Number(m?.delta) || 0;
  return (
    <div
      className="rounded-xl p-3 flex flex-col"
      style={{
        background: highlight ? "var(--color-accent-muted)" : "var(--color-sunken)",
        border: highlight ? "1px solid var(--color-accent)" : "1px solid var(--color-border-subtle)",
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-bold truncate" style={{ color: "var(--color-heading)" }}>
          {label}
        </span>
        <span
          className="inline-flex items-center gap-1 text-[11px] font-semibold tabular-nums shrink-0"
          style={{ color: m.streak ? "var(--color-accent)" : "var(--color-text-tertiary)" }}
          title={`${m.streak || 0}-day streak`}
        >
          <IconFlame size={11} /> {m.streak || 0}
        </span>
      </div>
      <div className="mt-1 text-2xl font-extrabold tabular-nums" style={{ color: "var(--color-heading)" }}>
        {m.percent}%
      </div>
      <div className="mt-1.5">
        <Bar
          percent={m.percent}
          tone={highlight ? "var(--color-accent)" : "var(--color-accent-2)"}
          expected={exp}
        />
      </div>
      <div className="mt-2 flex flex-wrap gap-1">
        {exp != null && (
          <Chip tone={delta < 0 ? "warn" : "neutral"}>
            Pace {exp}% · {fmtDelta(delta)}
          </Chip>
        )}
        <Chip>Missed {m.missedDays}d</Chip>
        {m.lagPoints > 0 && <Chip>Lag +{m.lagPoints} pt</Chip>}
        {m.penaltyPoints > 0 && <Chip tone="warn">Penalty {m.penaltyPoints} pt</Chip>}
      </div>
    </div>
  );
}

const miniBtn = {
  background: "var(--color-sunken)",
  color: "var(--color-text-secondary)",
  border: "1px solid var(--color-border-subtle)",
};

export function MiniBtn({ onClick, disabled, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="px-2 py-0.5 rounded-md text-[10px] font-bold cursor-pointer"
      style={{ ...miniBtn, opacity: disabled ? 0.45 : 1 }}
    >
      {children}
    </button>
  );
}

export function PenaltyList({ tiers, you, partner, lagGap = 25, onAction, busy = false }) {
  const [editingId, setEditingId] = useState(null);
  const [draft, setDraft] = useState({ label: "", detail: "" });
  const [adding, setAdding] = useState(false);
  const [newDraft, setNewDraft] = useState({ label: "", detail: "" });

  const inputStyle = {
    background: "var(--color-sunken)",
    border: "1px solid var(--color-border-subtle)",
    color: "var(--color-text-primary)",
  };

  const startEdit = (t) => {
    setEditingId(t.id);
    setDraft({ label: t.label || "", detail: t.detail || "" });
  };

  const saveEdit = async (id) => {
    const label = draft.label.trim();
    if (!label || !onAction) return;
    const data = await onAction(
      () => api.updatePenalty(id, { label, detail: draft.detail.trim() }),
      "Penalty updated."
    );
    if (data) setEditingId(null);
  };

  const remove = async (id) => {
    if (!onAction) return;
    const data = await onAction(() => api.deletePenalty(id), "Penalty deleted.");
    if (data) setEditingId((cur) => (cur === id ? null : cur));
  };

  const toggleHold = async (t) => {
    if (!onAction) return;
    await onAction(
      () => api.updatePenalty(t.id, { held: !t.held }),
      t.held ? "Penalty resumed." : "Penalty put on hold."
    );
  };

  const move = async (index, dir) => {
    const target = index + dir;
    if (!onAction || target < 0 || target >= tiers.length) return;
    const ids = tiers.map((t) => t.id);
    [ids[index], ids[target]] = [ids[target], ids[index]];
    await onAction(() => api.reorderPenalties(ids), "Penalty order updated.");
  };

  const add = async () => {
    const label = newDraft.label.trim();
    if (!label || !onAction) return;
    const data = await onAction(
      () => api.createPenalty({ label, detail: newDraft.detail.trim() }),
      "Penalty added."
    );
    if (data) {
      setNewDraft({ label: "", detail: "" });
      setAdding(false);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold" style={{ color: "var(--color-heading)" }}>
            Penalties
          </h3>
          <p className="text-[11px] mt-0.5" style={{ color: "var(--color-text-tertiary)" }}>
            1 pt per missed day + 1 pt per lagging task (≥{lagGap}% behind in a category). Every tier reached is owed.
            Order sets the rank; put a tier on hold to skip it.
          </p>
        </div>
        {onAction && (
          <button
            type="button"
            onClick={() => setAdding((v) => !v)}
            disabled={busy}
            className="nav-btn nav-btn-deck shrink-0"
            style={{ ...ghostBtn, opacity: busy ? 0.6 : 1 }}
          >
            {adding ? "Close" : "Add"}
          </button>
        )}
      </div>

      {adding && (
        <div
          className="flex flex-col gap-1.5 rounded-lg p-2"
          style={{ background: "var(--color-sunken)", border: "1px solid var(--color-border-subtle)" }}
        >
          <input
            value={newDraft.label}
            onChange={(e) => setNewDraft((d) => ({ ...d, label: e.target.value }))}
            placeholder="Penalty label"
            aria-label="New penalty label"
            maxLength={120}
            className="w-full rounded-lg px-2 py-1.5 text-xs outline-none"
            style={inputStyle}
          />
          <input
            value={newDraft.detail}
            onChange={(e) => setNewDraft((d) => ({ ...d, detail: e.target.value }))}
            placeholder="Detail (optional)"
            aria-label="New penalty detail"
            maxLength={240}
            className="w-full rounded-lg px-2 py-1.5 text-xs outline-none"
            style={inputStyle}
          />
          <button
            type="button"
            onClick={add}
            disabled={busy || !newDraft.label.trim()}
            className="nav-btn nav-btn-primary self-start py-1.5 px-3"
            style={{
              background: "var(--color-accent)",
              color: "var(--color-on-accent)",
              opacity: busy || !newDraft.label.trim() ? 0.55 : 1,
            }}
          >
            Save penalty
          </button>
        </div>
      )}

      {tiers.length === 0 && (
        <p className="text-[11px]" style={{ color: "var(--color-text-tertiary)" }}>
          No penalties yet. Add one to set what each point costs.
        </p>
      )}

      <ul className="flex flex-col gap-1">
        {tiers.map((t, index) => {
          const held = !!t.held || t.points == null;
          const youOwe = t.points != null && (you?.penaltyPoints || 0) >= t.points;
          const theyOwe = !!partner && t.points != null && (partner.penaltyPoints || 0) >= t.points;
          const hit = youOwe || theyOwe;
          const editing = editingId === t.id;
          return (
            <li
              key={t.id}
              className="flex flex-col gap-2 px-3 py-2 rounded-lg"
              style={{
                background: hit ? "var(--color-sunken)" : "transparent",
                border: hit ? "1px solid var(--color-border-active)" : "1px solid var(--color-border-subtle)",
                opacity: hit ? 1 : held ? 0.55 : 0.72,
              }}
            >
              <div className="flex items-start gap-2">
                <span
                  className="grid place-items-center w-6 h-6 rounded-full text-[10px] font-bold tabular-nums shrink-0"
                  style={{
                    background: hit ? "rgba(var(--gold-rgb), 0.15)" : "var(--color-sunken)",
                    color: hit ? "var(--color-gold)" : "var(--color-text-tertiary)",
                  }}
                >
                  {t.points ?? "—"}
                </span>
                <div className="min-w-0 flex-1">
                  {editing ? (
                    <div className="flex flex-col gap-1.5">
                      <input
                        value={draft.label}
                        onChange={(e) => setDraft((d) => ({ ...d, label: e.target.value }))}
                        maxLength={120}
                        aria-label="Penalty label"
                        className="w-full rounded-lg px-2 py-1 text-xs outline-none"
                        style={inputStyle}
                      />
                      <input
                        value={draft.detail}
                        onChange={(e) => setDraft((d) => ({ ...d, detail: e.target.value }))}
                        maxLength={240}
                        placeholder="Detail (optional)"
                        aria-label="Penalty detail"
                        className="w-full rounded-lg px-2 py-1 text-xs outline-none"
                        style={inputStyle}
                      />
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => saveEdit(t.id)}
                          disabled={busy || !draft.label.trim()}
                          className="nav-btn nav-btn-primary py-1 px-2.5 text-[11px]"
                          style={{
                            background: "var(--color-accent)",
                            color: "var(--color-on-accent)",
                            opacity: busy || !draft.label.trim() ? 0.55 : 1,
                          }}
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          disabled={busy}
                          className="nav-btn nav-btn-deck py-1 px-2.5 text-[11px]"
                          style={ghostBtn}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="text-xs font-semibold" style={{ color: "var(--color-heading)" }}>
                        {t.label}
                      </div>
                      {t.detail && (
                        <div className="text-[11px] mt-0.5" style={{ color: "var(--color-text-tertiary)" }}>
                          {t.detail}
                        </div>
                      )}
                    </>
                  )}
                </div>
                <div className="flex flex-col items-end gap-1 shrink-0">
                  {held && <Chip>On hold</Chip>}
                  {youOwe && <Chip tone="warn">You</Chip>}
                  {theyOwe && <Chip>{partner.name}</Chip>}
                </div>
              </div>
              {onAction && !editing && (
                <div className="flex flex-wrap items-center gap-1 pl-8">
                  <MiniBtn onClick={() => startEdit(t)} disabled={busy}>
                    Edit
                  </MiniBtn>
                  <MiniBtn onClick={() => toggleHold(t)} disabled={busy}>
                    {held ? "Resume" : "Hold"}
                  </MiniBtn>
                  <MiniBtn onClick={() => move(index, -1)} disabled={busy || index === 0}>
                    Up
                  </MiniBtn>
                  <MiniBtn onClick={() => move(index, 1)} disabled={busy || index === tiers.length - 1}>
                    Down
                  </MiniBtn>
                  <MiniBtn onClick={() => remove(t.id)} disabled={busy}>
                    Delete
                  </MiniBtn>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function HistoryList({ history, onClear, busy }) {
  const [confirm, setConfirm] = useState(false);
  if (!Array.isArray(history) || history.length === 0) return null;
  const clear = () => {
    if (!confirm) {
      setConfirm(true);
      return;
    }
    setConfirm(false);
    onClear?.();
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold" style={{ color: "var(--color-heading)" }}>
          Past challenges
        </h3>
        {onClear && (
          <button
            type="button"
            onClick={clear}
            disabled={busy}
            className="nav-btn nav-btn-deck shrink-0"
            style={{ ...ghostBtn, opacity: busy ? 0.6 : 1 }}
          >
            {confirm ? "Tap again to clear" : "Clear history"}
          </button>
        )}
      </div>
      <ul className="flex flex-col gap-1.5">
        {history.map((h) => {
          const tone = h.result === "won" ? "accent" : h.result === "lost" ? "warn" : "neutral";
          const resultText = h.result === "won" ? "Won" : h.result === "lost" ? "Lost" : "Tie";
          return (
            <li
              key={h.id}
              className="rounded-lg px-3 py-2"
              style={{ background: "var(--color-sunken)", border: "1px solid var(--color-border-subtle)" }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold truncate" style={{ color: "var(--color-heading)" }}>
                  vs {h.partnerName}
                </span>
                <Chip tone={tone}>{resultText}</Chip>
              </div>
              <div className="text-[11px] mt-0.5" style={{ color: "var(--color-text-tertiary)" }}>
                {fmtDate(h.startDate)} → {fmtDate(h.endDate)} · {h.days}d{h.endedEarly ? " · ended early" : ""}
              </div>
              <div className="text-[11px] mt-1 tabular-nums" style={{ color: "var(--color-text-secondary)" }}>
                You {h.you?.percent ?? 0}% ({h.you?.penaltyPoints ?? 0} pt) · {h.partnerName} {h.partner?.percent ?? 0}% (
                {h.partner?.penaltyPoints ?? 0} pt)
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
