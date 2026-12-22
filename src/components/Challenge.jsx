import { useCallback, useEffect, useRef, useState } from "react";
import useDialogBehavior from "../lib/useDialogBehavior";
import { api, getAccessToken } from "../lib/api";
import { useGoalsStore } from "../store/useGoalsStore";
import { IconFlame } from "./Icons";
import ChallengeCategories from "./ChallengeCategories";
import { readChallengeCache, writeChallengeCache } from "../lib/challengeCache";

// Head-to-head between two members. The server compares percentages, streaks
// and penalty points only — neither side ever receives the other's full task
// list (only a lagging task label is shown when it sits far behind). A member
// picks a site member and a duration (1-90 days); accepting copies the inviter's
// setup into the invitee's account so both start from the same tasks at 0%.

const DAY_PRESETS = [7, 14, 30, 60, 90];
const clampDays = (value) => {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return 30;
  return Math.max(1, Math.min(90, n));
};

const todayKey = () => new Date().toISOString().slice(0, 10);
const addDaysKey = (key, n) => {
  const d = new Date(`${key}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const START_MAX_OFFSET = 30;

const fmtDate = (key) => {
  if (!key) return "";
  const d = new Date(`${key}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) return key;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
};

const fmtDelta = (value) => {
  const n = Math.round(Number(value) || 0);
  const sign = n > 0 ? "+" : n < 0 ? "-" : "±";
  return `${sign}${Math.abs(n)}%`;
};

const chipTones = {
  neutral: {
    background: "var(--color-sunken)",
    color: "var(--color-text-secondary)",
    border: "1px solid var(--color-border-subtle)",
  },
  accent: {
    background: "var(--color-accent-muted)",
    color: "var(--color-accent)",
    border: "1px solid var(--color-accent)",
  },
  warn: {
    background: "rgba(232,180,75,0.12)",
    color: "var(--color-gold, #E8B44B)",
    border: "1px solid rgba(232,180,75,0.35)",
  },
};

const ghostBtn = {
  border: "1px solid var(--color-border-active)",
  color: "var(--color-text-secondary)",
  background: "linear-gradient(180deg, rgba(229,246,240,0.07), rgba(229,246,240,0.02))",
};

function Chip({ children, tone = "neutral" }) {
  return (
    <span
      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold whitespace-nowrap"
      style={chipTones[tone] || chipTones.neutral}
    >
      {children}
    </span>
  );
}

function Bar({ percent, tone, expected = null }) {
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

function SideCard({ label, m, highlight, showPace = false }) {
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
          tone={highlight ? "var(--color-accent)" : "var(--color-teal, #6DF5E3)"}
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

function MiniBtn({ onClick, disabled, children }) {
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

function PenaltyList({ tiers, you, partner, lagGap = 25, onAction, busy = false }) {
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
              color: "#101010",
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
                    background: hit ? "rgba(232,180,75,0.15)" : "var(--color-sunken)",
                    color: hit ? "var(--color-gold, #E8B44B)" : "var(--color-text-tertiary)",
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
                            color: "#101010",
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

function HistoryList({ history, onClear, busy }) {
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

export default function Challenge({ onClose, onChanged }) {
  const panelRef = useDialogBehavior(true, onClose);
  const user = useGoalsStore((s) => s.user);
  const isGuest = useGoalsStore((s) => s.isGuest);
  const openAuth = useGoalsStore((s) => s.openAuth);
  const signedIn = !!user && !isGuest;
  const identity = signedIn ? user?.email || null : null;

  // Open on the shared cached snapshot (already painted on the dashboard card)
  // and revalidate in the background; only show the spinner on a cold cache.
  const [state, setState] = useState(() => {
    const cached = readChallengeCache(identity);
    return { loading: !cached, error: null, data: cached };
  });
  const [actionError, setActionError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [daysInput, setDaysInput] = useState("30");
  const [startInput, setStartInput] = useState(() => addDaysKey(todayKey(), 1));
  const [partner, setPartner] = useState(null);
  const [members, setMembers] = useState({ loading: false, list: [], error: null });
  const [confirmLeave, setConfirmLeave] = useState(false);
  const seenRef = useRef({ id: null, rev: null, initialized: false });

  const days = clampDays(daysInput);
  const today = todayKey();
  const minStart = today;
  const maxStart = addDaysKey(today, START_MAX_OFFSET);
  const startDate = startInput >= minStart && startInput <= maxStart ? startInput : addDaysKey(today, 1);

  // When the partner changes the shared task structure the server bumps
  // setupRev on both sides. Pull the fresh dashboard into the live store once
  // per revision; retry on the next poll if unsent local edits blocked it.
  // The first snapshot after login is already reflected in the dashboard, so
  // only later id/rev changes trigger a refresh.
  const noteServerData = useCallback((data) => {
    const actData = data?.active;
    const prev = seenRef.current;
    if (!actData) {
      seenRef.current = { id: null, rev: null, initialized: true };
      return;
    }
    const rev = Number(actData.setupRev) || 0;
    if (!prev.initialized) {
      seenRef.current = { id: actData.id, rev, initialized: true };
      return;
    }
    const changed = prev.id !== actData.id || (prev.rev != null && prev.rev !== rev);
    if (changed) {
      Promise.resolve(useGoalsStore.getState().refreshFromServer?.())
        .then((ok) => {
          if (ok) seenRef.current = { id: actData.id, rev, initialized: true };
        })
        .catch(() => {});
      return;
    }
    seenRef.current = { id: actData.id, rev, initialized: true };
  }, []);

  const refresh = useCallback(async () => {
    try {
      const data = await api.challenge();
      setState({ loading: false, error: null, data });
      writeChallengeCache(identity, data);
      noteServerData(data);
      return data;
    } catch (err) {
      setState((s) => ({ loading: false, error: err?.message || "Could not load the challenge.", data: s.data }));
      return null;
    }
  }, [noteServerData, identity]);

  useEffect(() => {
    if (!signedIn) {
      seenRef.current = { id: null, rev: null, initialized: false };
      return undefined;
    }
    refresh();
    // Poll only while the tab is visible; refresh immediately on return.
    const timer = setInterval(() => {
      if (!document.hidden) refresh();
    }, 15000);
    const onVisibility = () => {
      if (!document.hidden) refresh();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [signedIn, refresh]);

  const active = state.data?.active || null;
  const formOpen = signedIn && !!state.data && !active && !state.data?.outgoing && !state.data?.incoming;

  // Debounced search over site members for the partner picker.
  useEffect(() => {
    if (!formOpen || partner) return undefined;
    let alive = true;
    setMembers((m) => ({ ...m, loading: true, error: null }));
    const timer = setTimeout(async () => {
      try {
        const res = await api.challengeUsers(query.trim());
        if (!alive) return;
        setMembers({ loading: false, list: Array.isArray(res?.users) ? res.users : [], error: null });
      } catch (err) {
        if (!alive) return;
        setMembers({ loading: false, list: [], error: err?.message || "Could not load members." });
      }
    }, 250);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [formOpen, partner, query]);

  const act = async (fn, okText) => {
    setBusy(true);
    setActionError(null);
    setNotice(null);
    try {
      const data = await fn();
      if (data && typeof data === "object" && Array.isArray(data.tiers)) {
        setState({ loading: false, error: null, data });
        writeChallengeCache(identity, data);
        noteServerData(data);
        // Tell the dashboard card right away instead of waiting for its poll.
        onChanged?.();
      }
      if (okText) setNotice(okText);
      return data;
    } catch (err) {
      setActionError(err?.message || "Something went wrong. Try again.");
      return null;
    } finally {
      setBusy(false);
    }
  };

  const sendInvite = async (e) => {
    e?.preventDefault?.();
    if (busy) return;
    let body = null;
    if (partner) {
      body = { partnerId: partner.id, days, startDate };
    } else {
      const q = query.trim();
      if (q) body = q.includes("@") ? { email: q, days, startDate } : { name: q, days, startDate };
    }
    if (!body) {
      setActionError("Pick a member or enter an email or name");
      return;
    }
    const data = await act(
      () => api.inviteChallenge(body),
      `Invite sent for ${days} day${days === 1 ? "" : "s"}, starting ${fmtDate(startDate)}. Waiting for them to accept.`
    );
    if (data) {
      setQuery("");
      setPartner(null);
    }
  };

  const respond = async (accept) => {
    const data = await act(() => api.respondChallenge(accept), accept ? null : "Invite declined.");
    if (accept && data?.active) {
      // Accepting replaced this account's setup with a copy of the inviter's.
      // Pull the fresh dashboard into the live store so the tasks show up now.
      try {
        const token = getAccessToken();
        const me = useGoalsStore.getState().user;
        if (token && me) await useGoalsStore.getState().adoptServerSession(token, me);
      } catch {
        // The next reload fetches the fresh setup anyway.
      }
    }
  };

  const cancelInvite = () => act(() => api.cancelChallengeInvite(), "Invite cancelled.");
  const clearHistory = () => act(() => api.clearChallengeHistory(), "History cleared.");

  const leave = async () => {
    if (!confirmLeave) {
      setConfirmLeave(true);
      return;
    }
    setConfirmLeave(false);
    const data = await act(() => api.leaveChallenge(), "Challenge ended for both of you.");
    if (data) {
      // Leaving drops the live challenge window: pull the calendar dashboard.
      try {
        await Promise.resolve(useGoalsStore.getState().refreshFromServer?.());
      } catch {
        // The next reload fetches the calendar dashboard anyway.
      }
    }
  };

  const data = state.data;
  const you = active?.you || null;
  const partnerSide = active?.partner || null;
  const tiers = data?.tiers || [];
  const lagGap = data?.lagGap ?? 25;

  const subtitle = state.loading
    ? "Loading..."
    : active
      ? active.status === "upcoming"
        ? `Starts ${fmtDate(active.startDate)} - ${active.days} days`
        : active.status === "finished"
          ? `Finished - ${fmtDate(active.startDate)} to ${fmtDate(active.endDate)}`
          : `Day ${active.day} of ${active.days} - ${active.daysLeft} day${active.daysLeft === 1 ? "" : "s"} left`
      : "Head-to-head miya b miya - pick a friend and a duration";

  const leadText = !active
    ? ""
    : active.gap === 0
      ? "Dead even - miya b miya."
      : active.gap > 0
        ? `You lead by ${active.gap}%.`
        : `${partnerSide.name} leads by ${Math.abs(active.gap)}%.`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: "rgba(0,0,0,0.55)" }}
      onClick={onClose}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="challenge-title"
        tabIndex={-1}
        className="w-full max-w-lg max-h-[88vh] overflow-y-auto rounded-2xl p-5 flex flex-col gap-4"
        style={{ background: "var(--color-surface)", border: "1px solid var(--color-border-subtle)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="challenge-title" className="text-base font-bold" style={{ color: "var(--color-heading)" }}>
              {!active && !data?.incoming && !data?.outgoing
                ? "Start a challenge with a friend"
                : active
                  ? `${active.days}-Day Challenge`
                  : "Challenge"}
            </h2>
            <p className="text-xs mt-0.5" style={{ color: "var(--color-text-tertiary)" }}>
              {signedIn ? subtitle : "Sign in to start a challenge"}
            </p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close challenge"
            className="grid place-items-center w-7 h-7 rounded-lg cursor-pointer shrink-0"
            style={{ color: "var(--color-text-secondary)", background: "var(--color-sunken)" }}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        {!signedIn ? (
          <div className="flex flex-col gap-3">
            <p className="text-sm" style={{ color: "var(--color-text-secondary)" }}>
              A challenge links two accounts, so it only works for a signed-in member. Guests
              keep their progress on this device.
            </p>
            <button
              onClick={() => {
                onClose();
                openAuth?.();
              }}
              className="nav-btn nav-btn-primary py-2"
              style={{ background: "var(--color-accent)", color: "#101010" }}
            >
              Log in
            </button>
          </div>
        ) : state.error && !data ? (
          <p className="text-sm" style={{ color: "var(--color-danger, #e5484d)" }}>
            {state.error}
          </p>
        ) : state.loading && !data ? (
          <div className="space-y-2">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-12 rounded-lg animate-pulse" style={{ background: "var(--color-sunken)" }} />
            ))}
          </div>
        ) : (
          <>
            {actionError && (
              <p
                className="text-xs px-3 py-2 rounded-lg"
                style={{ background: "rgba(232,180,75,0.10)", border: "1px solid rgba(232,180,75,0.35)", color: "var(--color-gold, #E8B44B)" }}
              >
                {actionError}
              </p>
            )}
            {notice && (
              <p
                className="text-xs px-3 py-2 rounded-lg"
                style={{ background: "var(--color-accent-muted)", border: "1px solid var(--color-accent)", color: "var(--color-accent)" }}
              >
                {notice}
              </p>
            )}

            {data?.incoming && !active && (
              <div
                className="rounded-xl p-3 flex flex-col gap-2"
                style={{ background: "var(--color-accent-muted)", border: "1px solid var(--color-accent)" }}
              >
                <div className="text-sm font-semibold" style={{ color: "var(--color-heading)" }}>
                  {data.incoming.name} invited you
                </div>
                <div className="text-xs" style={{ color: "var(--color-text-secondary)" }}>
                  {data.incoming.days}-day head-to-head - {fmtDate(data.incoming.startDate)} to {fmtDate(data.incoming.endDate)}.
                  Accepting copies their exact tasks into your account (fresh at 0%) and starts the race.
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => respond(true)}
                    disabled={busy}
                    className="nav-btn nav-btn-primary flex-1 py-2"
                    style={{ background: "var(--color-accent)", color: "#101010", opacity: busy ? 0.6 : 1 }}
                  >
                    Accept
                  </button>
                  <button
                    type="button"
                    onClick={() => respond(false)}
                    disabled={busy}
                    className="nav-btn nav-btn-deck flex-1 py-2"
                    style={{ ...ghostBtn, opacity: busy ? 0.6 : 1 }}
                  >
                    Decline
                  </button>
                </div>
              </div>
            )}

            {data?.outgoing && !active && (
              <div
                className="rounded-xl p-3 flex flex-col gap-2"
                style={{ background: "var(--color-sunken)", border: "1px solid var(--color-border-subtle)" }}
              >
                <div className="text-sm font-semibold" style={{ color: "var(--color-heading)" }}>
                  Invite sent to {data.outgoing.name}
                </div>
                <div className="text-xs" style={{ color: "var(--color-text-secondary)" }}>
                  {data.outgoing.days}-day challenge - starts {fmtDate(data.outgoing.startDate)} to {fmtDate(data.outgoing.endDate)}.
                  They need to accept it from their own account.
                </div>
                <button
                  type="button"
                  onClick={cancelInvite}
                  disabled={busy}
                  className="nav-btn nav-btn-deck self-start"
                  style={{ ...ghostBtn, opacity: busy ? 0.6 : 1 }}
                >
                  Cancel invite
                </button>
              </div>
            )}

            {!active && !data?.outgoing && !data?.incoming && (
              <form onSubmit={sendInvite} className="flex flex-col gap-3">
                <div className="flex flex-col gap-2">
                  <span className="text-xs font-semibold" style={{ color: "var(--color-text-secondary)" }}>
                    Pick your partner
                  </span>
                  {partner ? (
                    <div
                      className="flex items-center justify-between gap-2 rounded-lg px-3 py-2"
                      style={{ background: "var(--color-accent-muted)", border: "1px solid var(--color-accent)" }}
                    >
                      <span className="text-sm font-semibold truncate" style={{ color: "var(--color-heading)" }}>
                        {partner.name}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setPartner(null);
                          setQuery("");
                        }}
                        className="nav-btn nav-btn-deck shrink-0"
                        style={ghostBtn}
                      >
                        Change
                      </button>
                    </div>
                  ) : (
                    <>
                      <input
                        id="challenge-invite"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="Search site members by name"
                        autoComplete="off"
                        className="w-full rounded-lg px-3 py-2 text-sm outline-none"
                        style={{
                          background: "var(--color-sunken)",
                          border: "1px solid var(--color-border-subtle)",
                          color: "var(--color-text-primary)",
                        }}
                      />
                      <div
                        className="rounded-lg overflow-y-auto"
                        style={{
                          maxHeight: 168,
                          background: "var(--color-sunken)",
                          border: "1px solid var(--color-border-subtle)",
                        }}
                      >
                        {members.loading && members.list.length === 0 ? (
                          <p className="px-3 py-2 text-xs" style={{ color: "var(--color-text-tertiary)" }}>
                            Loading members...
                          </p>
                        ) : members.error ? (
                          <p className="px-3 py-2 text-xs" style={{ color: "var(--color-gold, #E8B44B)" }}>
                            {members.error}
                          </p>
                        ) : members.list.length === 0 ? (
                          <p className="px-3 py-2 text-xs" style={{ color: "var(--color-text-tertiary)" }}>
                            {query.trim() ? "No site member matches that name." : "No other members yet."} You can still
                            invite by email or name below.
                          </p>
                        ) : (
                          <ul className="flex flex-col">
                            {members.list.map((u) => (
                              <li key={u.id}>
                                <button
                                  type="button"
                                  onClick={() => setPartner({ id: u.id, name: u.name })}
                                  className="w-full text-left px-3 py-2 text-sm cursor-pointer hover:opacity-80"
                                  style={{
                                    color: "var(--color-text-primary)",
                                    borderBottom: "1px solid var(--color-border-subtle)",
                                  }}
                                >
                                  {u.name}
                                  {u.hint && (
                                    <span className="text-[11px]" style={{ color: "var(--color-text-tertiary)" }}>
                                      {" "}
                                      · {u.hint}
                                    </span>
                                  )}
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                      <p className="text-[11px]" style={{ color: "var(--color-text-tertiary)" }}>
                        Not listed? Type their full email or account name and press Invite.
                      </p>
                    </>
                  )}
                </div>

                <div className="flex flex-col gap-2">
                  <label
                    className="text-xs font-semibold"
                    style={{ color: "var(--color-text-secondary)" }}
                    htmlFor="challenge-start"
                  >
                    Start date
                  </label>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <input
                      id="challenge-start"
                      type="date"
                      min={minStart}
                      max={maxStart}
                      value={startDate}
                      onChange={(e) => setStartInput(e.target.value || addDaysKey(today, 1))}
                      className="rounded-lg px-3 py-1.5 text-xs outline-none tabular-nums"
                      style={{
                        background: "var(--color-sunken)",
                        border: "1px solid var(--color-border-subtle)",
                        color: "var(--color-text-primary)",
                        colorScheme: "dark",
                      }}
                    />
                    <span className="text-[11px]" style={{ color: "var(--color-text-tertiary)" }}>
                      Today to {START_MAX_OFFSET} days ahead
                    </span>
                  </div>
                </div>

                <div className="flex flex-col gap-2">
                  <label
                    className="text-xs font-semibold"
                    style={{ color: "var(--color-text-secondary)" }}
                    htmlFor="challenge-days"
                  >
                    Duration (days)
                  </label>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {DAY_PRESETS.map((p) => {
                      const on = days === p && String(daysInput).trim() !== "";
                      return (
                        <button
                          key={p}
                          type="button"
                          onClick={() => setDaysInput(String(p))}
                          className="px-2.5 py-1 rounded-full text-[11px] font-bold cursor-pointer"
                          style={{
                            background: on ? "var(--color-accent)" : "var(--color-sunken)",
                            color: on ? "#101010" : "var(--color-text-secondary)",
                            border: on ? "1px solid var(--color-accent)" : "1px solid var(--color-border-subtle)",
                          }}
                        >
                          {p}d
                        </button>
                      );
                    })}
                    <input
                      id="challenge-days"
                      type="number"
                      min={1}
                      max={90}
                      step={1}
                      value={daysInput}
                      onChange={(e) => setDaysInput(e.target.value.replace(/[^\d]/g, "").slice(0, 3))}
                      onBlur={() => setDaysInput(String(clampDays(daysInput)))}
                      aria-label="Custom duration in days"
                      className="w-16 rounded-lg px-2 py-1 text-xs text-center outline-none tabular-nums"
                      style={{
                        background: "var(--color-sunken)",
                        border: "1px solid var(--color-border-subtle)",
                        color: "var(--color-text-primary)",
                      }}
                    />
                    <span className="text-[11px]" style={{ color: "var(--color-text-tertiary)" }}>
                      1-90 days
                    </span>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={busy || (!partner && !query.trim())}
                  className="nav-btn nav-btn-primary py-2"
                  style={{
                    background: "var(--color-accent)",
                    color: "#101010",
                    opacity: busy || (!partner && !query.trim()) ? 0.55 : 1,
                  }}
                >
                  {partner ? `Invite ${partner.name} - ${days} day${days === 1 ? "" : "s"}` : "Invite"}
                </button>
                <p className="text-[11px]" style={{ color: "var(--color-text-tertiary)" }}>
                  {startDate === today
                    ? "Starts today (day 1 is today)."
                    : startDate === addDaysKey(today, 1)
                      ? "Starts tomorrow (day 1 is the day after you send the invite)."
                      : `Starts ${fmtDate(startDate)} (day 1 is that day).`}{" "}
                  When they accept they get your exact same tasks, starting at 0%. Each category gets a penalty slot that
                  fills when one of your tasks lags behind your partner.
                </p>
              </form>
            )}

            {active && (
              <>
                {active.status === "upcoming" && (
                  <p className="text-xs px-3 py-2 rounded-lg" style={{ background: "var(--color-sunken)", color: "var(--color-text-secondary)" }}>
                    The race starts on {fmtDate(active.startDate)}. Use the time to line up your tasks.
                  </p>
                )}
                {active.status === "finished" && (
                  <p
                    className="text-sm font-semibold px-3 py-2 rounded-lg"
                    style={{ background: "var(--color-accent-muted)", border: "1px solid var(--color-accent)", color: "var(--color-heading)" }}
                  >
                    {active.gap === 0
                      ? "Finished in a tie - miya b miya."
                      : active.gap > 0
                        ? `Finished - you won by ${active.gap}%.`
                        : `Finished - ${partnerSide.name} won by ${Math.abs(active.gap)}%.`}
                  </p>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <SideCard label="You" m={you} highlight showPace={active.status === "active"} />
                  <SideCard
                    label={partnerSide.name}
                    m={partnerSide}
                    highlight={false}
                    showPace={active.status === "active"}
                  />
                </div>

                <p className="text-xs text-center font-semibold" style={{ color: "var(--color-text-secondary)" }}>
                  {leadText}
                </p>

                {active.status === "active" && active.expected != null && (
                  <p className="text-[11px] text-center tabular-nums" style={{ color: "var(--color-text-tertiary)" }}>
                    Pace {active.expected}% · You {fmtDelta(you?.delta)} · {partnerSide.name} {fmtDelta(partnerSide.delta)}
                  </p>
                )}

                <ChallengeCategories
                  categories={active.categories}
                  partnerName={partnerSide.name}
                  lagGap={lagGap}
                  expected={active.expected}
                  showExpected={active.status === "active"}
                />

                <PenaltyList
                  tiers={tiers}
                  you={you}
                  partner={partnerSide}
                  lagGap={lagGap}
                  onAction={act}
                  busy={busy}
                />

                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-[11px]" style={{ color: "var(--color-text-tertiary)" }}>
                    Only percentages, streaks and penalty points are compared - never task lists.
                  </span>
                  <button
                    type="button"
                    onClick={leave}
                    disabled={busy}
                    className="nav-btn nav-btn-deck shrink-0"
                    style={{ ...ghostBtn, opacity: busy ? 0.6 : 1 }}
                  >
                    {confirmLeave ? "Tap again to end" : "End challenge"}
                  </button>
                </div>
              </>
            )}

            {!active && (
              <>
                <PenaltyList
                  tiers={tiers}
                  you={null}
                  partner={null}
                  lagGap={lagGap}
                  onAction={act}
                  busy={busy}
                />
                <p className="text-[11px]" style={{ color: "var(--color-text-tertiary)" }}>
                  Only percentages, streaks and penalty points are compared - never task lists.
                </p>
                <HistoryList history={data?.history} onClear={clearHistory} busy={busy} />
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
