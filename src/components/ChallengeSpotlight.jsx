import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { useGoalsStore } from "../store/useGoalsStore";
import { IconFlame } from "./Icons";
import ChallengeCategories from "./ChallengeCategories";

// Dashboard card for the challenge. When there is no challenge yet it is the
// visible "Start a challenge with a friend" call to action; when a challenge is
// active it shows the live head-to-head strip (percent, day, penalty points)
// plus the per-category race and its penalty slots. It only ever reads the
// aggregate comparison — never the partner's full task list.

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

const goldChip = {
  background: "rgba(232,180,75,0.12)",
  color: "var(--color-gold, #E8B44B)",
  border: "1px solid rgba(232,180,75,0.35)",
};

const primaryBtn = {
  background: "var(--color-accent)",
  color: "#101010",
};

const ghostBtn = {
  border: "1px solid var(--color-border-active)",
  color: "var(--color-text-secondary)",
  background: "linear-gradient(180deg, rgba(229,246,240,0.07), rgba(229,246,240,0.02))",
};

function MiniBar({ percent, tone, expected = null }) {
  const width = Math.max(0, Math.min(100, Number(percent) || 0));
  const exp = expected == null ? null : Math.max(0, Math.min(100, Number(expected) || 0));
  return (
    <div className="relative h-2 rounded-full flex-1" style={{ background: "var(--color-sunken)" }}>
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

function TrophyIcon({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4z" />
      <path d="M7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3" />
    </svg>
  );
}

export default function ChallengeSpotlight({ onOpen, refreshKey = 0, paused = false }) {
  const user = useGoalsStore((s) => s.user);
  const isGuest = useGoalsStore((s) => s.isGuest);
  const openAuth = useGoalsStore((s) => s.openAuth);
  const signedIn = !!user && !isGuest;
  const [data, setData] = useState(null);
  const seenRef = useRef({ id: null, rev: null, initialized: false });
  const dataRef = useRef(null);
  const pausedRef = useRef(paused);
  const inFlightRef = useRef(false);
  const queuedRef = useRef(false);
  const rescheduleRef = useRef(null);
  const loadRef = useRef(null);
  pausedRef.current = paused;

  // Same rev-triggered dashboard refresh as the challenge modal: when the
  // partner edits the shared task structure, pull the fresh setup into the
  // live store once per revision. The first snapshot after login is already
  // reflected in the dashboard, so only later id/rev changes trigger a refresh.
  const noteServerData = useCallback((d) => {
    const actData = d?.active;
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

  const load = useCallback(async () => {
    // One request at a time; a refresh asked for mid-flight runs right after.
    if (inFlightRef.current) {
      queuedRef.current = true;
      return;
    }
    inFlightRef.current = true;
    try {
      const d = await api.challenge();
      dataRef.current = d;
      setData(d);
      noteServerData(d);
    } catch {
      // Keep the last good state; the modal surfaces any error in detail.
    } finally {
      inFlightRef.current = false;
      rescheduleRef.current?.();
      if (queuedRef.current) {
        queuedRef.current = false;
        setTimeout(() => loadRef.current?.(), 0);
      }
    }
  }, [noteServerData]);
  loadRef.current = load;

  useEffect(() => {
    if (signedIn) return;
    seenRef.current = { id: null, rev: null, initialized: false };
    dataRef.current = null;
    setData(null);
  }, [signedIn]);

  useEffect(() => {
    if (!signedIn) return undefined;
    let cancelled = false;
    let idleId = null;
    let idleTimer = null;
    let pollTimer = null;

    // Pending invites refresh often so an accept shows up quickly; an active
    // challenge polls slower; no challenge at all polls slowest. Polling is
    // skipped while the tab is hidden or the challenge modal is open (the
    // modal runs its own poll).
    const schedule = () => {
      if (cancelled) return;
      if (pollTimer) clearTimeout(pollTimer);
      const d = dataRef.current;
      const delay = d?.incoming || d?.outgoing ? 8000 : d?.active ? 25000 : 60000;
      pollTimer = setTimeout(async () => {
        if (cancelled) return;
        if (!document.hidden && !pausedRef.current) await load();
        schedule();
      }, delay);
    };
    rescheduleRef.current = schedule;

    const run = () => {
      if (cancelled || document.hidden || pausedRef.current) return;
      load();
    };

    // Defer the first fetch until the browser is idle so the login paint and
    // first clicks are not competing with a background request.
    if (typeof window !== "undefined" && typeof window.requestIdleCallback === "function") {
      idleId = window.requestIdleCallback(run, { timeout: 1500 });
    } else {
      idleTimer = setTimeout(run, 500);
    }
    schedule();

    const onVisibility = () => {
      if (!document.hidden && !pausedRef.current) load();
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      cancelled = true;
      rescheduleRef.current = null;
      if (idleId != null && typeof window.cancelIdleCallback === "function") window.cancelIdleCallback(idleId);
      if (idleTimer) clearTimeout(idleTimer);
      if (pollTimer) clearTimeout(pollTimer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [signedIn, load]);

  // A challenge action in the modal bumps refreshKey: refresh right away
  // instead of waiting for the next poll.
  const lastKeyRef = useRef(refreshKey);
  useEffect(() => {
    if (!signedIn) return;
    if (lastKeyRef.current === refreshKey) return;
    lastKeyRef.current = refreshKey;
    load();
  }, [signedIn, refreshKey, load]);

  const active = data?.active || null;
  const incoming = data?.incoming || null;
  const outgoing = data?.outgoing || null;

  const shell = (children) => (
    <section
      className="card card-lift p-5"
      aria-label="Challenge"
      style={{
        background: "linear-gradient(135deg, var(--color-accent-muted), var(--color-surface) 70%)",
        border: "1px solid var(--color-accent)",
        position: "relative",
        overflow: "hidden",
      }}
    >
      {children}
    </section>
  );

  const heading = (text) => (
    <h2 className="text-base font-extrabold tracking-tight" style={{ color: "var(--color-heading)" }}>
      {text}
    </h2>
  );

  if (!signedIn) {
    return shell(
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3 min-w-0">
          <span
            className="grid place-items-center w-10 h-10 rounded-xl shrink-0"
            style={{ background: "var(--color-accent)", color: "#101010" }}
          >
            <TrophyIcon />
          </span>
          <div className="min-w-0">
            {heading("Challenge a friend — miya b miya")}
            <p className="text-xs mt-0.5" style={{ color: "var(--color-text-secondary)" }}>
              Sign in to start a head-to-head: same tasks, live % comparison, and a penalty slot per category for whoever lags.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={openAuth}
          className="nav-btn nav-btn-primary shrink-0"
          style={primaryBtn}
        >
          Log in to start a challenge
        </button>
      </div>
    );
  }

  if (active) {
    const you = active.you || {};
    const partner = active.partner || {};
    const statusLine =
      active.status === "upcoming"
        ? `Starts ${fmtDate(active.startDate)} · ${active.days} days`
        : active.status === "finished"
          ? `Finished ${fmtDate(active.endDate)}`
          : `Day ${active.day} of ${active.days} · ${active.daysLeft} day${active.daysLeft === 1 ? "" : "s"} left`;
    const lead =
      active.gap === 0
        ? "Dead even — miya b miya."
        : active.gap > 0
          ? `You lead by ${active.gap}%.`
          : `${partner.name} leads by ${Math.abs(active.gap)}%.`;
    return shell(
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[var(--color-accent)]">
              <TrophyIcon size={18} />
            </span>
            <h2 className="text-sm font-extrabold tracking-tight" style={{ color: "var(--color-heading)" }}>
              {active.days}-day challenge · You vs {partner.name}
            </h2>
            <span
              className="inline-flex items-center gap-1 text-[11px] font-semibold tabular-nums"
              style={{ color: you.streak ? "var(--color-accent)" : "var(--color-text-tertiary)" }}
              title={`${you.streak || 0}-day streak`}
            >
              <IconFlame size={11} /> {you.streak || 0}
            </span>
          </div>
          <button
            type="button"
            onClick={onOpen}
            className="nav-btn nav-btn-deck shrink-0"
            style={ghostBtn}
          >
            Open challenge
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1.5">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-xs font-bold truncate" style={{ color: "var(--color-heading)" }}>
                You
              </span>
              <span className="text-lg font-extrabold tabular-nums" style={{ color: "var(--color-accent)" }}>
                {you.percent ?? 0}%
              </span>
            </div>
            <MiniBar
              percent={you.percent}
              tone="var(--color-accent)"
              expected={active.status === "active" ? active.expected : null}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-xs font-bold truncate" style={{ color: "var(--color-heading)" }}>
                {partner.name}
              </span>
              <span className="text-lg font-extrabold tabular-nums" style={{ color: "var(--color-heading)" }}>
                {partner.percent ?? 0}%
              </span>
            </div>
            <MiniBar
              percent={partner.percent}
              tone="var(--color-teal, #6DF5E3)"
              expected={active.status === "active" ? active.expected : null}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px]" style={{ color: "var(--color-text-tertiary)" }}>
          <span>
            {statusLine} · <span style={{ color: "var(--color-text-secondary)", fontWeight: 600 }}>{lead}</span>
          </span>
          <span className="inline-flex flex-wrap items-center gap-2">
            {active.status === "active" && active.expected != null && (
              <span
                className="px-2 py-0.5 rounded-full font-semibold tabular-nums"
                style={
                  Number(you.delta) < 0 || Number(partner.delta) < 0
                    ? goldChip
                    : { background: "var(--color-sunken)", color: "var(--color-text-secondary)" }
                }
              >
                Pace {active.expected}% · You {fmtDelta(you.delta)} · {partner.name} {fmtDelta(partner.delta)}
              </span>
            )}
            <span className="px-2 py-0.5 rounded-full" style={{ background: "var(--color-sunken)", color: "var(--color-text-secondary)" }}>
              Missed: you {you.missedDays ?? 0}d · {partner.name} {partner.missedDays ?? 0}d
            </span>
            <span className="px-2 py-0.5 rounded-full font-semibold" style={goldChip}>
              Penalty: you {you.penaltyPoints ?? 0} · {partner.name} {partner.penaltyPoints ?? 0}
            </span>
          </span>
        </div>

        <ChallengeCategories
          categories={active.categories}
          partnerName={partner.name}
          lagGap={data?.lagGap ?? 25}
          expected={active.expected}
          showExpected={active.status === "active"}
        />
      </div>
    );
  }

  if (incoming) {
    return shell(
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3 min-w-0">
          <span
            className="grid place-items-center w-10 h-10 rounded-xl shrink-0"
            style={{ background: "var(--color-accent)", color: "#101010" }}
          >
            <TrophyIcon />
          </span>
          <div className="min-w-0">
            {heading(`${incoming.name} invited you to a ${incoming.days}-day challenge`)}
            <p className="text-xs mt-0.5" style={{ color: "var(--color-text-secondary)" }}>
              {fmtDate(incoming.startDate)} → {fmtDate(incoming.endDate)} · accepting copies the exact same tasks into your account at 0%.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onOpen}
          className="nav-btn nav-btn-primary shrink-0"
          style={primaryBtn}
        >
          Accept challenge
        </button>
      </div>
    );
  }

  if (outgoing) {
    return shell(
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3 min-w-0">
          <span
            className="grid place-items-center w-10 h-10 rounded-xl shrink-0"
            style={{ background: "var(--color-sunken)", color: "var(--color-accent)" }}
          >
            <TrophyIcon />
          </span>
          <div className="min-w-0">
            {heading(`Invite sent to ${outgoing.name}`)}
            <p className="text-xs mt-0.5" style={{ color: "var(--color-text-secondary)" }}>
              {outgoing.days}-day challenge · starts {fmtDate(outgoing.startDate)} → {fmtDate(outgoing.endDate)}. They need to accept it from their own account.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onOpen}
          className="nav-btn nav-btn-deck shrink-0"
          style={ghostBtn}
        >
          View invite
        </button>
      </div>
    );
  }

  const lastHistory = Array.isArray(data?.history) && data.history.length > 0 ? data.history[0] : null;

  return shell(
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-start gap-3 min-w-0">
        <span
          className="grid place-items-center w-10 h-10 rounded-xl shrink-0"
          style={{ background: "var(--color-accent)", color: "#101010" }}
        >
          <TrophyIcon />
        </span>
        <div className="min-w-0">
          {heading("Start a challenge with a friend")}
          <p className="text-xs mt-0.5" style={{ color: "var(--color-text-secondary)" }}>
            Pick a partner and a duration (1–90 days), head-to-head miya b miya. They accept, get the exact same tasks at 0%, and a penalty slot fills in any category where a task lags behind.
          </p>
          {lastHistory && (
            <p className="text-[11px] mt-1" style={{ color: "var(--color-text-tertiary)" }}>
              Last: {lastHistory.result === "won" ? "won" : lastHistory.result === "lost" ? "lost" : "tie"} vs{" "}
              {lastHistory.partnerName} · {lastHistory.you?.percent ?? 0}% vs {lastHistory.partner?.percent ?? 0}%
              {lastHistory.endedEarly ? " · ended early" : ""}
            </p>
          )}
        </div>
      </div>
      <button
        type="button"
        onClick={onOpen}
        className="nav-btn nav-btn-primary shrink-0"
        style={primaryBtn}
      >
        Start a challenge with a friend
      </button>
    </div>
  );
}
