import { useCallback, useEffect, useState } from "react";
import useDialogBehavior from "../lib/useDialogBehavior";
import { api, getAccessToken } from "../lib/api";
import { useGoalsStore } from "../store/useGoalsStore";
import { IconFlame } from "./Icons";

// 30-day head-to-head between two members. The server compares percentages,
// streaks and penalty points only — neither side ever receives the other's
// task list. A member invites by email or name; accepting copies the inviter's
// setup into the invitee's account so both start from the same tasks at 0%.

const fmtDate = (key) => {
  if (!key) return "";
  const d = new Date(`${key}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) return key;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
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

function Bar({ percent, tone }) {
  const width = Math.max(0, Math.min(100, Number(percent) || 0));
  return (
    <div className="h-2 rounded-full overflow-hidden" style={{ background: "var(--color-sunken)" }}>
      <div className="h-full rounded-full transition-all" style={{ width: `${width}%`, background: tone }} />
    </div>
  );
}

function SideCard({ label, m, highlight }) {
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
        <Bar percent={m.percent} tone={highlight ? "var(--color-accent)" : "var(--color-teal, #6DF5E3)"} />
      </div>
      <div className="mt-2 flex flex-wrap gap-1">
        <Chip>Missed {m.missedDays}d</Chip>
        {m.lagPoints > 0 && <Chip>Lag +{m.lagPoints} pt</Chip>}
        {m.penaltyPoints > 0 && <Chip tone="warn">Penalty {m.penaltyPoints} pt</Chip>}
      </div>
    </div>
  );
}

function PenaltyList({ tiers, you, partner }) {
  return (
    <div className="flex flex-col gap-2">
      <div>
        <h3 className="text-sm font-bold" style={{ color: "var(--color-heading)" }}>
          Penalties
        </h3>
        <p className="text-[11px] mt-0.5" style={{ color: "var(--color-text-tertiary)" }}>
          1 pt per missed day + 1 pt per 5% behind your partner. Every tier reached is owed.
        </p>
      </div>
      <ul className="flex flex-col gap-1">
        {tiers.map((t) => {
          const youOwe = (you?.penaltyPoints || 0) >= t.points;
          const theyOwe = !!partner && (partner.penaltyPoints || 0) >= t.points;
          const hit = youOwe || theyOwe;
          return (
            <li
              key={t.points}
              className="flex items-start gap-2 px-3 py-2 rounded-lg"
              style={{
                background: hit ? "var(--color-sunken)" : "transparent",
                border: hit ? "1px solid var(--color-border-active)" : "1px solid var(--color-border-subtle)",
                opacity: hit ? 1 : 0.72,
              }}
            >
              <span
                className="grid place-items-center w-6 h-6 rounded-full text-[10px] font-bold tabular-nums shrink-0"
                style={{
                  background: hit ? "rgba(232,180,75,0.15)" : "var(--color-sunken)",
                  color: hit ? "var(--color-gold, #E8B44B)" : "var(--color-text-tertiary)",
                }}
              >
                {t.points}
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold" style={{ color: "var(--color-heading)" }}>
                  {t.label}
                </div>
                {t.detail && (
                  <div className="text-[11px] mt-0.5" style={{ color: "var(--color-text-tertiary)" }}>
                    {t.detail}
                  </div>
                )}
              </div>
              <div className="flex flex-col items-end gap-1 shrink-0">
                {youOwe && <Chip tone="warn">You</Chip>}
                {theyOwe && <Chip>{partner.name}</Chip>}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export default function Challenge({ onClose }) {
  const panelRef = useDialogBehavior(true, onClose);
  const user = useGoalsStore((s) => s.user);
  const isGuest = useGoalsStore((s) => s.isGuest);
  const openAuth = useGoalsStore((s) => s.openAuth);
  const signedIn = !!user && !isGuest;

  const [state, setState] = useState({ loading: true, error: null, data: null });
  const [actionError, setActionError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [confirmLeave, setConfirmLeave] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const data = await api.challenge();
      setState({ loading: false, error: null, data });
      return data;
    } catch (err) {
      setState((s) => ({ loading: false, error: err?.message || "Could not load the challenge.", data: s.data }));
      return null;
    }
  }, []);

  useEffect(() => {
    if (!signedIn) return undefined;
    refresh();
    const timer = setInterval(refresh, 15000);
    return () => clearInterval(timer);
  }, [signedIn, refresh]);

  const act = async (fn, okText) => {
    setBusy(true);
    setActionError(null);
    setNotice(null);
    try {
      const data = await fn();
      if (data && typeof data === "object" && Array.isArray(data.tiers)) {
        setState({ loading: false, error: null, data });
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
    const q = query.trim();
    if (!q || busy) return;
    const body = q.includes("@") ? { email: q } : { name: q };
    const data = await act(() => api.inviteChallenge(body), "Invite sent. Waiting for them to accept.");
    if (data) setQuery("");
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

  const leave = async () => {
    if (!confirmLeave) {
      setConfirmLeave(true);
      return;
    }
    setConfirmLeave(false);
    await act(() => api.leaveChallenge(), "Challenge ended for both of you.");
  };

  const data = state.data;
  const active = data?.active || null;
  const you = active?.you || null;
  const partner = active?.partner || null;
  const tiers = data?.tiers || [];

  const subtitle = state.loading
    ? "Loading..."
    : active
      ? active.status === "upcoming"
        ? `Starts ${fmtDate(active.startDate)} - ${active.days} days`
        : active.status === "finished"
          ? `Finished - ${fmtDate(active.startDate)} to ${fmtDate(active.endDate)}`
          : `Day ${active.day} of ${active.days} - ${active.daysLeft} day${active.daysLeft === 1 ? "" : "s"} left`
      : "30-day head-to-head - miya b miya";

  const leadText = !active
    ? ""
    : active.gap === 0
      ? "Dead even - miya b miya."
      : active.gap > 0
        ? `You lead by ${active.gap}%.`
        : `${partner.name} leads by ${Math.abs(active.gap)}%.`;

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
                : "30-Day Challenge"}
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
              <form onSubmit={sendInvite} className="flex flex-col gap-2">
                <label
                  className="text-xs font-semibold"
                  style={{ color: "var(--color-text-secondary)" }}
                  htmlFor="challenge-invite"
                >
                  Invite a friend
                </label>
                <div className="flex gap-2">
                  <input
                    id="challenge-invite"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Email or name (e.g. gosu@gmail.com)"
                    autoComplete="off"
                    className="flex-1 min-w-0 rounded-lg px-3 py-2 text-sm outline-none"
                    style={{
                      background: "var(--color-sunken)",
                      border: "1px solid var(--color-border-subtle)",
                      color: "var(--color-text-primary)",
                    }}
                  />
                  <button
                    type="submit"
                    disabled={busy || !query.trim()}
                    className="nav-btn nav-btn-primary px-3"
                    style={{
                      background: "var(--color-accent)",
                      color: "#101010",
                      opacity: busy || !query.trim() ? 0.55 : 1,
                    }}
                  >
                    Invite
                  </button>
                </div>
                <p className="text-[11px]" style={{ color: "var(--color-text-tertiary)" }}>
                  When they accept they get the exact same tasks as you, starting at 0%.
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
                        : `Finished - ${partner.name} won by ${Math.abs(active.gap)}%.`}
                  </p>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <SideCard label="You" m={you} highlight />
                  <SideCard label={partner.name} m={partner} highlight={false} />
                </div>

                <p className="text-xs text-center font-semibold" style={{ color: "var(--color-text-secondary)" }}>
                  {leadText}
                </p>

                <PenaltyList tiers={tiers} you={you} partner={partner} />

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

            {!active && tiers.length > 0 && (
              <>
                <PenaltyList tiers={tiers} you={null} partner={null} />
                <p className="text-[11px]" style={{ color: "var(--color-text-tertiary)" }}>
                  Only percentages, streaks and penalty points are compared - never task lists.
                </p>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
