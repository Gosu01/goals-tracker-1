import { useEffect, useRef, useState } from "react";
import useDialogBehavior from "../lib/useDialogBehavior";
import FlipClock from "./FlipClock";
import { scopeKey } from "../lib/storageScope";
import { api, getAccessToken } from "../lib/api";
import { useGoalsStore } from "../store/useGoalsStore";

const STORAGE_BASE = "paceline-pomodoro";
const ALERT_KEY = "paceline-alerts";
const REPEAT_MS = 10_000;

const SF =
  "-apple-system, BlinkMacSystemFont, 'SF Pro Display', 'SF Pro Text', system-ui, sans-serif";

import { SOUNDS, fireIdle, hasNotifPerm, soundIdFrom, getCtx } from "../lib/pomodoroAudio";

function pad2(n) {
  return String(n).padStart(2, "0");
}

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function loadState() {
  let s = readJson(scopeKey(STORAGE_BASE), null);
  // Migrate pre-account-split device data into the active identity.
  if (s === null) {
    const legacy = readJson(STORAGE_BASE, null);
    if (legacy !== null) {
      localStorage.setItem(scopeKey(STORAGE_BASE), JSON.stringify(legacy));
      s = legacy;
    }
  }
  const base = { workM: 25, breakM: 5, soundId: "tritone", phase: "work", pomodoros: 0, repeat: true, mode: "focus", fRunning: false, fEndAt: null, fHold: 0, tH: 0, tM: 10, tS: 0, tRunning: false, tEndAt: null };
  if (!s || typeof s !== "object") return base;
  const tEndNow = Date.now();
  return {
    workM: Number(s.workM) || base.workM,
    breakM: Number(s.breakM) || base.breakM,
    soundId: SOUNDS.some((x) => x.id === s.soundId) ? s.soundId : base.soundId,
    phase: s.phase === "break" ? "break" : "work",
    pomodoros: Number(s.pomodoros) || 0,
    repeat: s.repeat !== false,
    mode: s.mode === "timer" ? "timer" : "focus",
    // Keep a running focus session alive across a refresh: restore its absolute
    // end timestamp only if it is still in the future. Remaining focus time is
    // preserved while paused (so pause/resume and Stop keep progress).
    fRunning: !!s.fRunning,
    fEndAt: !!s.fRunning && Number(s.fEndAt) > Date.now() ? Number(s.fEndAt) : null,
    fHold: Math.max(0, Number(s.fHold) || 0),
    tH: Math.max(0, Math.min(99, Number(s.tH) || 0)),
    tM: Math.max(0, Math.min(59, Number(s.tM) || 0)),
    tS: Math.max(0, Math.min(59, Number(s.tS) || 0)),
    // Keep a running plain timer alive across a refresh: restore the absolute
    // end timestamp only if it is still in the future.
    tRunning: !!s.tRunning,
    tEndAt: !!s.tRunning && Number(s.tEndAt) > tEndNow ? Number(s.tEndAt) : null,
    // A paused plain timer keeps its remaining time across a refresh: without
    // this, Stop then reload snaps back to the full duration.
    tHold: Math.max(0, Number(s.tHold) || 0),
  };
}

function fmtClock(ms) {
  ms = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(ms / 3600);
  const m = Math.floor((ms % 3600) / 60);
  const s = ms % 60;
  return `${pad2(h)}:${pad2(m)}:${pad2(s)}`;
}

function endClock(endAt) {
  if (!endAt) return "";
  const d = new Date(endAt);
  const h = d.getHours();
  const m = d.getMinutes();
  return `Ends at ${pad2(h)}:${pad2(m)}`;
}

// Server timestamps may arrive as epoch ms (current) or an ISO string (older
// builds). Normalise to epoch ms so countdowns and finish checks stay numeric.
function toMs(v) {
  if (v == null) return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : t;
}

export default function Pomodoro() {
  const boot = useRef(loadState());
  const s = boot.current;

  // Server-backed sessions read/write through the API; localStorage stays the
  // offline cache.
  const isServerBacked = useGoalsStore((st) => st.isServerBacked === true);
  const [open, setOpen] = useState(false);
  const panelRef = useDialogBehavior(open, () => setOpen(false));
  const identity = useGoalsStore((st) => (st.isGuest ? "guest" : st.user?.email || "guest"));
  const [mode, setMode] = useState(s.mode);
  const [workM, setWorkM] = useState(s.workM);
  const [breakM, setBreakM] = useState(s.breakM);
  const [soundId, setSoundId] = useState(soundIdFrom(s));
  const [phase, setPhase] = useState(s.phase);
  const [pomodoros, setPomodoros] = useState(s.pomodoros);
  const [repeat, setRepeat] = useState(s.repeat);
  const [notif, setNotif] = useState(hasNotifPerm());

  const [running, setRunning] = useState(s.fRunning);
  const [endAt, setEndAt] = useState(s.fEndAt);
  const [now, setNow] = useState(Date.now());
  // Remaining focus time preserved while paused (so pause/resume keeps progress).
  const [hold, setHold] = useState(s.fHold || 0);

  // Plain timer (black clock).
  const [tH, setTH] = useState(s.tH);
  const [tM, setTM] = useState(s.tM);
  const [tS, setTS] = useState(s.tS);
  const [tRunning, setTRunning] = useState(s.tRunning);
  const [tEndAt, setTEndAt] = useState(s.tEndAt);
  const [tNow, setTNow] = useState(Date.now());
  // Remaining plain-timer time preserved while paused.
  const [tHold, setTHold] = useState(s.tHold || 0);

  // Fullscreen flip-clock overlay.
  const [flipOpen, setFlipOpen] = useState(false);

  // Active alert (finish event needing acknowledgement). A cached alert from a
  // previous visit is replayed on load so it "shows" again.
  const [alert, setAlert] = useState(() => {
    const cached = readJson(ALERT_KEY, []);
    return Array.isArray(cached) && cached.length > 0 ? cached[cached.length - 1] : null;
  });
  const repeatRef = useRef(null);
  const alertRef = useRef(alert);
  alertRef.current = alert;
  const soundRef = useRef(soundId);
  soundRef.current = soundId;
  const notifRef = useRef(notif);
  notifRef.current = notif;
  const repeatRefVal = useRef(repeat);
  repeatRefVal.current = repeat;
  // Live snapshot for the server load: it must not stop a timer that was
  // started here while the request was in flight.
  const liveRef = useRef({ running, endAt, tRunning, tEndAt });
  liveRef.current = { running, endAt, tRunning, tEndAt };
  // True once the account's copy has been read. Until then this device must
  // not push its idle clock over a timer that is running elsewhere.
  const [syncedFor, setSyncedFor] = useState(null);

  // Persist settings.
  useEffect(() => {
    const settings = { workM, breakM, soundId, phase, pomodoros, repeat, mode, fRunning: running, fEndAt: endAt, fHold: hold, tH, tM, tS, tRunning, tEndAt, tHold };
    localStorage.setItem(scopeKey(STORAGE_BASE), JSON.stringify(settings));
    if (isServerBacked && getAccessToken() && syncedFor === identity) {
      api.savePomodoro(settings).catch(() => {});
    }
  }, [workM, breakM, soundId, phase, pomodoros, repeat, mode, running, endAt, hold, tH, tM, tS, tRunning, tEndAt, tHold, isServerBacked, syncedFor, identity]);

  // Each identity owns its own timer and session. Without this, signing in or
  // out kept the previous account's clock and wrote it into the new slot.
  const lastPomodoroIdentity = useRef(identity);
  useEffect(() => {
    if (lastPomodoroIdentity.current === identity) return;
    lastPomodoroIdentity.current = identity;
    setSyncedFor(null);
    const next = loadState();
    setMode(next.mode || "focus");
    setWorkM(next.workM);
    setBreakM(next.breakM);
    setSoundId(soundIdFrom(next));
    setPhase(next.phase);
    setPomodoros(next.pomodoros);
    setRepeat(next.repeat);
    setRunning(!!next.fRunning);
    setEndAt(toMs(next.fEndAt));
    setHold(next.fHold || 0);
    setTH(next.tH);
    setTM(next.tM);
    setTS(next.tS);
    setTRunning(!!next.tRunning);
    setTEndAt(toMs(next.tEndAt));
    setTHold(next.tHold || 0);
    setAlert(null);
  }, [identity]);

  // Persist + clear cache once an alert is acknowledged or replaced.
  useEffect(() => {
    if (alert) {
      localStorage.setItem(ALERT_KEY, JSON.stringify([alert]));
    } else {
      localStorage.removeItem(ALERT_KEY);
    }
  }, [alert]);

  const tTotal = (tH * 3600 + tM * 60 + tS) * 1000;
  const tRemaining = tRunning && tEndAt ? Math.max(0, tEndAt - tNow) : tHold > 0 ? tHold : tTotal;

  // Pull the server's saved timer/settings once a session is live. The access
  // token exists only after restore/adoption, so wait for sessionRestoring to
  // clear before firing (a reload's first mount has the flag, no token yet).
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
      .getPomodoro()
      .then((remote) => {
        if (!alive) return;
        const r = remote?.settings;
        if (r) {
          const now = Date.now();
          const local = liveRef.current;
          const remoteFocusEnd = toMs(r.fEndAt);
          const remoteTimerEnd = toMs(r.tEndAt);
          const remoteFocusLive = !!r.fRunning && !!remoteFocusEnd && remoteFocusEnd > now;
          const remoteTimerLive = !!r.tRunning && !!remoteTimerEnd && remoteTimerEnd > now;
          // A timer started here while the request was in flight is newer than
          // the server's copy — keep it, the persist effect pushes it next.
          const keepLocalFocus = !!local.running && local.endAt > now;
          const keepLocalTimer = !!local.tRunning && local.tEndAt > now;

          setWorkM(r.workM ?? 25);
          setBreakM(r.breakM ?? 5);
          setSoundId(soundIdFrom(r));
          setPhase(r.phase ?? "work");
          setPomodoros(r.pomodoros ?? 0);
          setRepeat(r.repeat ?? true);
          setMode(r.mode ?? "focus");
          if (!keepLocalFocus) {
            setRunning(remoteFocusLive);
            setEndAt(remoteFocusLive ? remoteFocusEnd : null);
            // An expired session comes back idle, not as a frozen countdown.
            setHold(remoteFocusLive ? 0 : Math.max(0, Number(r.fHold) || 0));
          }
          setTH(r.tH ?? 0);
          setTM(r.tM ?? 0);
          setTS(r.tS ?? 0);
          if (!keepLocalTimer) {
            setTRunning(remoteTimerLive);
            setTEndAt(remoteTimerLive ? remoteTimerEnd : null);
            setTHold(remoteTimerLive ? 0 : Math.max(0, Number(r.tHold) || 0));
          }
        }
        setSyncedFor(identity);
      })
      .catch(() => {
        // Offline: keep the device's own timer running and retry on next mount.
        if (alive) setSyncedFor(identity);
      });
    return () => {
      alive = false;
    };
    // Runs once per successful restore; later edits flow through the persist
    // effect above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isServerBacked, sessionRestoring, identity]);

  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [running]);

  useEffect(() => {
    if (!tRunning) return;
    const id = setInterval(() => setTNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [tRunning]);

  /* ---------- alert machinery: play, repeat, notify ---------- */

  const fireSound = () => {
    const sound = SOUNDS.find((x) => x.id === soundRef.current) || SOUNDS[0];
    const ctx = getCtx();
    if (ctx && ctx.state === "suspended") ctx.resume();
    sound.play();
  };

  const pushNotif = (kind, label) => {
    if (notifRef.current === false && "Notification" in window && Notification.permission !== "granted") return;
    if ("Notification" in window && Notification.permission === "granted") {
      try {
        new Notification(label, { body: kind === "timer" ? "Countdown finished." : "Check your focus session.", tag: "goals-alert" });
      } catch {
        /* popup fallback below */
      }
    }
  };

  const startAlert = (a) => {
    setAlert(a);
    fireSound();
    pushNotif(a.kind, a.label);
    if (repeatRefVal.current) {
      clearInterval(repeatRef.current);
      repeatRef.current = setInterval(() => {
        if (alertRef.current) {
          fireSound();
          pushNotif(alertRef.current.kind, alertRef.current.label);
        }
      }, REPEAT_MS);
    }
  };

  const dismissAlert = () => {
    setAlert(null);
    clearInterval(repeatRef.current);
  };

  useEffect(() => {
    // Cached alert from a previous visit: fire it on load so it "shows".
    if (alert) startAlert(alert);
    return () => clearInterval(repeatRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const inviteNotif = async () => {
    if (!("Notification" in window)) return;
    if (Notification.permission === "default") await Notification.requestPermission();
    setNotif(Notification.permission === "granted");
  };

  /* ---------- focus (pomodoro) ---------- */

  const focusDur = (phase === "work" ? workM : breakM) * 60000;
  const fRemaining = running && endAt ? Math.max(0, endAt - now) : hold > 0 ? hold : focusDur;

  const startFocus = () => {
    if ((phase === "work" && workM <= 0) || (phase === "break" && breakM <= 0)) return;
    dismissAlert();
    const ctx = getCtx();
    if (ctx && ctx.state === "suspended") ctx.resume();
    if ("Notification" in window && Notification.permission === "default") {
      Notification.requestPermission().then(setNotif);
    }
    const resumeMs = hold > 0 ? hold : focusDur;
    setHold(0);
    setEndAt(Date.now() + resumeMs);
    setNow(Date.now());
    setRunning(true);
  };

  const pauseFocus = () => {
    const rem = running && endAt ? Math.max(0, endAt - Date.now()) : 0;
    setHold(rem > 0 ? rem : focusDur);
    setRunning(false);
    setEndAt(null);
  };

  const resetFocus = () => {
    setHold(0);
    setRunning(false);
    setEndAt(null);
  };

  // Focus finished -> switch phase + raise alert.
  useEffect(() => {
    if (!running || !endAt) return;
    if (!Number.isFinite(endAt)) return;
    if (endAt - now > 40) return;
    const justEnded = phaseRef.current;
    setRunning(false);
    setEndAt(null);
    setHold(0);
    const nextPhase = justEnded === "work" ? "break" : "work";
    if (justEnded === "work") setPomodoros((p) => p + 1);
    setPhase(nextPhase);
    startAlert({
      kind: justEnded,
      label: justEnded === "work" ? "Deep work done — time to rest" : "Rest over — back to deep work",
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [now, endAt, running]);

  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  /* ---------- plain timer ---------- */

  const startTimer = () => {
    const resumeMs = tHold > 0 ? tHold : tTotal;
    if (resumeMs <= 0) return;
    dismissAlert();
    const ctx = getCtx();
    if (ctx && ctx.state === "suspended") ctx.resume();
    if (notif && "Notification" in window && Notification.permission === "default") {
      Notification.requestPermission().then(setNotif);
    }
    setTEndAt(Date.now() + resumeMs);
    setTHold(0);
    setTNow(Date.now());
    setTRunning(true);
  };

  const stopTimer = () => {
    // Stop without reloading: freeze the remaining time and show Resume.
    const rem = tRunning && tEndAt ? Math.max(0, tEndAt - Date.now()) : 0;
    setTHold(rem > 0 ? rem : 0);
    setTRunning(false);
    setTEndAt(null);
  };

  const setTimer = (h, m, s) => {
    if (tRunning || h < 0 || m < 0 || s < 0) return;
    setTH(Math.min(99, h));
    setTM(Math.min(59, m));
    setTS(Math.min(59, s));
    setTHold(0);
  };

  // Applies a session patch coming from the fullscreen flip clock. The popup
  // and fullscreen share one plain-timer session (absolute end time, so it
  // stays consistent across refreshes too).
  const applyTimerSession = ({ running: r, endAt: e, hold: h, durMs }) => {
    if (r !== undefined) {
      if (r) {
        dismissAlert();
        const ctx = getCtx();
        if (ctx && ctx.state === "suspended") ctx.resume();
        if ("Notification" in window && Notification.permission === "default") {
          Notification.requestPermission().then(setNotif);
        }
      }
      setTRunning(r);
    }
    if (e !== undefined) setTEndAt(e);
    if (h !== undefined) setTHold(h);
    if (durMs !== undefined) {
      setTH(Math.max(0, Math.min(99, Math.floor(durMs / 3600000))));
      setTM(Math.max(0, Math.min(59, Math.floor((durMs % 3600000) / 60000))));
      setTS(Math.max(0, Math.min(59, Math.floor((durMs % 60000) / 1000))));
      setTHold(0);
    }
  };

  useEffect(() => {
    if (!tRunning || !tEndAt) return;
    if (!Number.isFinite(tEndAt)) return;
    if (tEndAt - tNow > 40) return;
    setTRunning(false);
    setTEndAt(null);
    setTHold(0);
    startAlert({ kind: "timer", label: "Timer finished" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tNow, tEndAt, tRunning]);

  /* ---------- render ---------- */

  const label = mode === "focus" ? "Focus" : "Timer";
  const livingRemaining = mode === "focus"
    ? (running ? fRemaining : null)
    : (tRunning ? tRemaining : null);

  return (
    <>
      <div className={`fab-focus fixed bottom-24 left-5 z-40 sm:bottom-20 sm:left-5${livingRemaining !== null ? " is-live" : ""}`}>
        <button
          onClick={() => setOpen(true)}
          className="flex items-center gap-2 px-4 py-3 rounded-full font-bold text-sm"
          style={{
            background: "linear-gradient(145deg, rgba(var(--glass-rgb), 0.92), rgba(var(--glass-rgb), 0.82))",
            color: "var(--color-accent)",
            border: "1px solid rgba(var(--edge-rgb), 0.9)",
            boxShadow:
              livingRemaining !== null
                ? "0 0 0 2px var(--color-accent), 0 10px 24px -10px rgba(var(--tint-rgb), 0.34)"
                : "inset 0 1px 0 rgba(var(--edge-rgb), 0.96), 0 0 0 1px rgba(var(--tint-rgb), 0.07), 0 10px 26px -12px rgba(var(--tint-rgb), 0.32)",
            fontFamily: SF,
          }}
          aria-label="Open timer"
          title={label}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="13" r="8" />
            <path d="M12 9v4l2.5 2.5M9 2h6" />
          </svg>
          <span className="fab-label">{label}</span>
          {livingRemaining !== null && (
            <span
              className="fab-count grid place-items-center min-w-[22px] h-5 px-1.5 rounded-full text-[11px] font-bold tabular-nums shrink-0 whitespace-nowrap"
              style={{ background: "var(--color-accent)", color: "var(--color-on-accent)" }}
            >
              {fmtClock(livingRemaining, mode === "timer")}
            </span>
          )}
        </button>
      </div>

      {open && (
        <div
          className="notes-backdrop-in fixed inset-0 z-50 flex items-end justify-center p-3 pb-0 sm:items-center sm:p-4"
          style={{ background: "var(--scrim)", backdropFilter: "blur(8px)", WebkitBackdropFilter: "blur(8px)" }}
          onClick={() => setOpen(false)}
        >
          <div
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-label={mode === "focus" ? "Focus timer" : "Timer"}
            tabIndex={-1}
            className="notes-pop w-full overflow-hidden rounded-t-[26px] sm:rounded-[26px] flex flex-col"
            style={{
              maxWidth: 480,
              maxHeight: "90vh",
              fontFamily: SF,
              background: "linear-gradient(145deg, rgba(var(--glass-rgb), 0.98), rgba(var(--glass-rgb), 0.94))",
              border: "1px solid rgba(var(--edge-rgb), 0.9)",
              boxShadow: "inset 0 1px 0 rgba(var(--edge-rgb), 0.98), 0 0 0 1px rgba(var(--shadow-rgb), 0.06), 0 34px 80px -30px rgba(var(--shadow-rgb), 0.42)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sm:hidden grid place-items-center pt-2 pb-1 shrink-0">
              <span className="block rounded-full" style={{ width: 38, height: 4, background: "var(--color-border-active)" }} />
            </div>

            {/* Cool glass header — matches the site. Accent turns red on an active alert */}
            <div
              className="relative flex items-center justify-between gap-3 px-4 py-2.5"
              style={{
                background: alert
                  ? "linear-gradient(180deg, rgba(255,234,236,0.96), rgba(255,245,246,0.86))"
                  : "linear-gradient(180deg, rgba(var(--glass-rgb), 0.9), rgba(var(--glass-rgb), 0.78))",
                backdropFilter: "blur(18px) saturate(1.4)",
                WebkitBackdropFilter: "blur(18px) saturate(1.4)",
                borderBottom: "1px solid var(--color-border-subtle)",
                boxShadow: "inset 0 1px 0 rgba(var(--edge-rgb), 0.96)",
              }}
            >
              <div className="flex items-center gap-2 min-w-0">
                {(["focus", "timer"]).map((m) => (
                  <button
                    key={m}
                    onClick={() => { setMode(m); dismissAlert(); }}
                    className="h-7 px-3 rounded-full text-[12px] font-bold cursor-pointer"
                    style={{
                      background: mode === m ? "var(--color-accent)" : "rgba(var(--tint-rgb), 0.06)",
                      color: mode === m ? "#FFFFFF" : "var(--color-text-secondary)",
                    }}
                  >
                    {m === "focus" ? "Focus" : "Timer"}
                  </button>
                ))}
              </div>
              {pomodoros > 0 && (
                <span
                  className="h-6 px-2.5 rounded-full grid place-items-center text-[11px] font-bold tabular-nums"
                  style={{ background: "var(--color-accent-muted)", color: "var(--color-accent)" }}
                >
                  {pomodoros}
                </span>
              )}
              <button
                onClick={() => setOpen(false)}
                aria-label="Close"
                className="grid place-items-center w-7 h-7 rounded-lg cursor-pointer"
                style={{ color: "var(--color-text-secondary)", background: "var(--color-sunken)" }}
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
              <span
                aria-hidden="true"
                className="absolute left-4 right-4 bottom-0 h-px"
                style={{ background: "linear-gradient(90deg, transparent, rgba(var(--accent-rgb), 0.35), transparent)" }}
              />
            </div>

            {/* Active alert banner — repeats until dismissed */}
            {alert ? (
              <div
                className="flex items-center justify-between gap-3 px-4 py-2.5"
                style={{
                  background: "linear-gradient(180deg, rgba(var(--danger-rgb), 0.16), rgba(var(--danger-rgb), 0.08))",
                  borderBottom: "1px solid rgba(var(--danger-rgb), 0.16)",
                }}
              >
                <span className="text-[13px] font-semibold" style={{ color: "var(--color-danger)" }}>
                  ⏰ {alert.label}
                </span>
                <button
                  onClick={dismissAlert}
                  className="h-7 px-3 rounded-full text-[12px] font-bold cursor-pointer"
                  style={{ background: "#B4234F", color: "#FFFFFF" }}
                >
                  Dismiss
                </button>
              </div>
            ) : null}

            {mode === "focus" ? (
              <FocusPanel
                phase={phase}
                running={running}
                remaining={fRemaining}
                dur={focusDur}
                workM={workM}
                breakM={breakM}
                pomodoros={pomodoros}
                onToggle={running ? pauseFocus : startFocus}
                onSkip={() => {
                  const j = phase;
                  if (j === "work") setPomodoros((p) => p + 1);
                  setPhase(j === "work" ? "break" : "work");
                  resetFocus();
                }}
                onSetWork={(v) => setWorkM(v)}
                onSetBreak={(v) => setBreakM(v)}
                onReset={() => { resetFocus(); setNow(Date.now()); }}
                soundId={soundId}
                onSound={(id) => { setSoundId(id); fireIdle(id); }}
                notif={notif}
                onNotif={inviteNotif}
                repeat={repeat}
                onRepeat={() => setRepeat((r) => !r)}
              />
            ) : (
              <TimerPanel
                h={tH}
                m={tM}
                s={tS}
                running={tRunning}
                paused={!tRunning && tHold > 0}
                remaining={tRemaining}
                endClock={endClock(tEndAt)}
                onSet={setTimer}
                onStart={startTimer}
                onStop={stopTimer}
                onFullscreen={() => setFlipOpen(true)}
                soundId={soundId}
                onSound={(id) => { setSoundId(id); fireIdle(id); }}
                notif={notif}
                onNotif={inviteNotif}
                repeat={repeat}
                onRepeat={() => setRepeat((r) => !r)}
              />
            )}
          </div>
        </div>
      )}
    {/* Fullscreen flip-clock timer — a controlled view of the plain Timer
        session, so the countdown continues in and out of fullscreen. */}
      <FlipClock
        open={flipOpen}
        onClose={() => setFlipOpen(false)}
        session={{ running: tRunning, endAt: tEndAt, hold: tHold, durMs: tTotal }}
        onSession={applyTimerSession}
      />
    </>
  );
}



function RevealLabel({ children }) {
  return <span className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--color-text-tertiary)" }}>{children}</span>;
}

function FocusPanel(props) {
  const { phase, running, remaining, dur, workM, breakM, pomodoros, onToggle, onSkip, onSetWork, onSetBreak, onReset, soundId, onSound, notif, onNotif, repeat, onRepeat } = props;
  const ringColor = phase === "work" ? "var(--chart-results)" : "var(--chart-success)";
  const ringSoft = phase === "work" ? "rgba(var(--orange-rgb), 0.10)" : "rgba(24,121,78,0.10)";
  const ringLine = phase === "work" ? "rgba(var(--orange-rgb), 0.26)" : "rgba(24,121,78,0.26)";
  const R = 105;
  const C = 2 * Math.PI * R;
  const frac = running ? (dur - remaining) / dur : 0;
  const mm = Math.floor(remaining / 60000);
  const ss = Math.floor((remaining % 60000) / 1000);

  return (
    <div
      className="flex flex-col"
      style={{
        background: "linear-gradient(180deg, rgba(var(--glass-rgb), 0.5), rgba(var(--glass-rgb), 0.24))",
      }}
    >
      <div className="flex items-center justify-center gap-2 pt-4">
        <span
          className="h-6 px-3 rounded-full text-[12px] font-bold grid place-items-center"
          style={{ background: ringSoft, color: ringColor, border: `1px solid ${ringLine}` }}
        >
          {phase === "work" ? "Deep Work" : "Rest"}
        </span>
        <RevealLabel>session {pomodoros > 0 ? pomodoros : 0}</RevealLabel>
      </div>

      <div className="relative grid place-items-center mx-auto" style={{ width: 236, height: 236, marginTop: 4 }}>
        <svg width="236" height="236" viewBox="0 0 236 236" style={{ transform: "rotate(-90deg)" }}>
          <circle cx="118" cy="118" r={R} fill="none" stroke="rgba(var(--tint-rgb), 0.09)" strokeWidth="12" />
          <circle
            cx="118" cy="118" r={R} fill="none"
            stroke={ringColor}
            strokeWidth="12"
            strokeLinecap="round"
            strokeDasharray={C}
            strokeDashoffset={running ? C * (1 - frac) : C}
            style={{ transition: "stroke-dashoffset 0.3s linear" }}
          />
        </svg>
        <div
          className="absolute grid place-items-center rounded-full"
          style={{
            width: 190,
            height: 190,
            background: "linear-gradient(160deg, rgba(var(--glass-rgb), 0.98), rgba(var(--glass-rgb), 0.86))",
            border: "1px solid rgba(var(--edge-rgb), 0.94)",
            boxShadow: "inset 0 2px 6px rgba(var(--shadow-rgb), 0.05), 0 14px 30px -16px rgba(var(--shadow-rgb), 0.26)",
          }}
        >
          <div className="flex flex-col items-center" style={{ fontVariantNumeric: "tabular-nums" }}>
            <span className="text-[54px] font-semibold leading-none" style={{ color: "var(--color-text-primary)", letterSpacing: "-0.02em" }}>
              {pad2(mm)}:{pad2(ss)}
            </span>
            <span className="mt-1.5 text-[11px] font-medium" style={{ color: "var(--color-text-tertiary)" }}>
              {phase === "work" ? "stay deep" : "recharge"}
            </span>
          </div>
        </div>
      </div>

      <div className="flex items-center justify-center gap-2.5 pt-3">
        <button
          onClick={onToggle}
          className="h-10 px-6 rounded-full font-bold text-[14px] cursor-pointer"
          style={{
            background: "var(--color-accent)",
            color: "var(--color-on-accent)",
            boxShadow: "inset 0 1px 0 rgba(var(--edge-rgb), 0.22), 0 8px 18px -8px rgba(var(--accent-rgb), 0.5)",
          }}
        >
          {running ? "Pause" : "Start"}
        </button>
        <button
          onClick={onSkip}
          className="h-10 px-4 rounded-full font-semibold text-[14px] cursor-pointer"
          style={{ background: "rgba(var(--edge-rgb), 0.58)", color: "var(--color-text-secondary)", border: "1px solid var(--color-border-subtle)" }}
        >
          Skip
        </button>
        <button
          onClick={onReset}
          className="h-10 w-10 grid place-items-center rounded-full cursor-pointer"
          style={{ background: "rgba(var(--edge-rgb), 0.58)", color: "var(--color-text-secondary)", border: "1px solid var(--color-border-subtle)" }}
          aria-label="Reset"
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
            <path d="M3 3v5h5" />
          </svg>
        </button>
      </div>

      <div className="flex items-center justify-center gap-4 px-5 pt-4 pb-3">
        {[
          { label: "Work", val: workM, set: onSetWork, color: "var(--chart-results)" },
          { label: "Rest", val: breakM, set: onSetBreak, color: "var(--chart-success)" },
        ].map((d) => (
          <div key={d.label} className="flex items-center gap-2">
            <span className="text-[11px] font-bold" style={{ color: d.color }}>{d.label}</span>
            <button
              onClick={() => d.set(Math.max(1, d.val - 1))}
              className="w-6 h-6 rounded-full grid place-items-center font-bold cursor-pointer"
              style={{ background: "var(--color-sunken)", color: "var(--color-text-secondary)" }}
              aria-label={`- ${d.label}`}
            >−</button>
            <span className="text-[14px] font-bold tabular-nums w-6 text-center" style={{ color: "var(--color-text-primary)" }}>{d.val}</span>
            <button
              onClick={() => d.set(Math.min(120, d.val + 1))}
              className="w-6 h-6 rounded-full grid place-items-center font-bold cursor-pointer"
              style={{ background: "var(--color-sunken)", color: "var(--color-text-secondary)" }}
              aria-label={`+ ${d.label}`}
            >+</button>
            <span className="text-[10px]" style={{ color: "var(--color-text-tertiary)" }}>min</span>
          </div>
        ))}
      </div>

      {/* Alert options */}
      <div
        className="flex items-center justify-between gap-3 px-4 py-2.5 flex-wrap"
        style={{ borderTop: "1px solid var(--color-border-subtle)", background: "rgba(var(--tint-rgb), 0.025)" }}
      >
        <RevealLabel>when time's up</RevealLabel>
        <div className="flex items-center gap-1.5 flex-wrap">
          {SOUNDS.map((sd) => (
            <button
              key={sd.id}
              onClick={() => onSound(sd.id)}
              className="h-6 px-2.5 rounded-full text-[11px] font-semibold cursor-pointer"
              style={{
                background: soundId === sd.id ? "var(--color-accent-muted)" : "rgba(var(--glass-rgb), 0.5)",
                border: soundId === sd.id ? "1px solid var(--color-accent)" : "1px solid var(--color-border-subtle)",
                color: soundId === sd.id ? "var(--color-accent)" : "var(--color-text-secondary)",
              }}
            >
              {sd.name}
            </button>
          ))}
        </div>
      </div>
      <div className="flex items-center justify-between gap-3 px-4 py-2.5" style={{ borderTop: "1px solid var(--color-border-subtle)" }}>
        <div className="flex items-center gap-4">
          <ToggleRow label="Repeat" on={repeat} onToggle={onRepeat} />
          <ToggleRow label="Alerts" on={notif} onToggle={onNotif} />
        </div>
        <span className="text-[10px]" style={{ color: "var(--color-text-tertiary)" }}>sound repeats until dismissed</span>
      </div>
    </div>
  );
}

function TimerPanel(props) {
  const { h, m, s, running, paused, remaining, endClock, onSet, onStart, onStop, onFullscreen, soundId, onSound, notif, onNotif, repeat, onRepeat } = props;
  const presets = [
    { label: "10 min", h: 0, m: 10, s: 0 },
    { label: "30 min", h: 0, m: 30, s: 0 },
    { label: "1 h", h: 1, m: 0, s: 0 },
    { label: "10 h", h: 10, m: 0, s: 0 },
  ];
  const hh = Math.floor(remaining / 3600000);
  const mm = Math.floor((remaining % 3600000) / 60000);
  const ss = Math.floor((remaining % 60000) / 1000);

  return (
    <div className="relative flex flex-col" style={{ background: "transparent" }}>
      {/* big black clock */}
      <div className="flex flex-col items-center pt-7 pb-6 px-4">
        <button
          onClick={onFullscreen}
          aria-label="Fullscreen timer"
          title="Fullscreen flip clock"
          className="absolute top-3 right-3 grid place-items-center w-8 h-8 rounded-lg cursor-pointer"
          style={{ color: "var(--color-text-secondary)", background: "rgba(var(--tint-rgb), 0.05)", border: "1px solid var(--color-border-subtle)" }}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3" />
          </svg>
        </button>
        <div className="flex items-end" style={{ fontVariantNumeric: "tabular-nums" }}>
          <span className="timer-digits font-medium leading-none" style={{ color: "var(--color-text-primary)", letterSpacing: "-0.03em" }}>{pad2(hh)}</span>
          <span className="timer-digits font-medium leading-none pb-[2px]" style={{ color: "var(--color-text-primary)", opacity: 0.7 }}>:</span>
          <span className="timer-digits font-medium leading-none" style={{ color: "var(--color-text-primary)", letterSpacing: "-0.03em" }}>{pad2(mm)}</span>
          <span className="timer-digits font-medium leading-none pb-[2px]" style={{ color: "var(--color-text-primary)", opacity: 0.7 }}>:</span>
          <span className="timer-digits font-medium leading-none" style={{ color: "var(--color-text-primary)", letterSpacing: "-0.03em" }}>{pad2(ss)}</span>
        </div>
        <span className="mt-2 text-[13px] font-semibold" style={{ color: "var(--color-text-tertiary)" }}>
          {running ? (endClock || "counting") : paused ? "paused" : "ready"}
        </span>
      </div>

      {/* set time */}
      <div className="flex items-center justify-center gap-3 px-4 pb-4" style={{ border: "none" }}>
        {[
          { label: "h", val: h, step: (v) => Math.min(99, Math.max(0, v)) },
          { label: "min", val: m, step: (v) => Math.min(59, Math.max(0, v)) },
          { label: "s", val: s, step: (v) => Math.min(59, Math.max(0, v)) },
        ].map((d, i) => (
          <div key={d.label} className="flex flex-col items-center gap-1">
            <button
              onClick={() => running ? null : bump(i, +1)}
              disabled={running}
              className="w-10 h-8 rounded-lg text-[15px] font-bold cursor-pointer disabled:opacity-30"
              style={{ background: "rgba(var(--tint-rgb), 0.05)", color: "var(--color-text-primary)" }}
              aria-label={`+ ${d.label}`}
            >+</button>
            <span className="text-[24px] font-medium tabular-nums w-12 text-center" style={{ color: "var(--color-text-primary)" }}>{pad2(d.val)}</span>
            <button
              onClick={() => running ? null : bump(i, -1)}
              disabled={running}
              className="w-10 h-8 rounded-lg text-[15px] font-bold cursor-pointer disabled:opacity-30"
              style={{ background: "rgba(var(--tint-rgb), 0.05)", color: "var(--color-text-primary)" }}
              aria-label={`- ${d.label}`}
            >−</button>
            <span className="text-[9px] font-semibold uppercase tracking-wider" style={{ color: "var(--color-text-tertiary)" }}>{d.label}</span>
          </div>
        ))}
      </div>

      <div className="flex items-center justify-center gap-2 px-4 pb-4">
        {presets.map((p) => (
          <button
            key={p.label}
            onClick={() => running ? null : onSet(p.h, p.m, p.s)}
            disabled={running}
            className="h-7 px-3 rounded-full text-[12px] font-semibold cursor-pointer disabled:opacity-30"
            style={{ background: "rgba(var(--tint-rgb), 0.05)", color: "var(--color-text-primary)" }}
          >
            {p.label}
          </button>
        ))}
      </div>

      <div className="flex items-center justify-center gap-3 px-4 pb-4">
        <button
          onClick={running ? onStop : onStart}
          className="h-12 px-8 rounded-full font-bold text-[15px] cursor-pointer"
          style={{ background: running ? "#B4234F" : "var(--color-accent)", color: running ? "#FFFFFF" : "var(--color-on-accent)", boxShadow: "inset 0 1px 0 rgba(var(--edge-rgb), 0.22), 0 8px 18px -8px rgba(var(--shadow-rgb), 0.35)" }}
        >
          {running ? "Stop" : paused ? "Resume" : "Start"}
        </button>
      </div>

      {/* Alert options */}
      <div
        className="flex items-center justify-between gap-3 px-4 py-2.5 flex-wrap"
        style={{ borderTop: "1px solid var(--color-border-subtle)", background: "rgba(var(--tint-rgb), 0.025)" }}
      >
        <span className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--color-text-tertiary)" }}>when time's up</span>
        <div className="flex items-center gap-1.5 flex-wrap">
          {SOUNDS.map((sd) => (
            <button
              key={sd.id}
              onClick={() => onSound(sd.id)}
              className="h-6 px-2.5 rounded-full text-[11px] font-semibold cursor-pointer"
              style={{
                background: soundId === sd.id ? "var(--color-accent-muted)" : "rgba(var(--glass-rgb), 0.5)",
                border: soundId === sd.id ? "1px solid var(--color-accent)" : "1px solid var(--color-border-subtle)",
                color: soundId === sd.id ? "var(--color-accent)" : "var(--color-text-secondary)",
              }}
            >
              {sd.name}
            </button>
          ))}
        </div>
      </div>
      <div className="flex items-center justify-between gap-3 px-4 py-2.5" style={{ borderTop: "1px solid var(--color-border-subtle)", background: "rgba(var(--tint-rgb), 0.025)" }}>
        <div className="flex items-center gap-4">
          <ToggleRow label="Repeat" on={repeat} onToggle={onRepeat} />
          <ToggleRow label="Alerts" on={notif} onToggle={onNotif} />
        </div>
        <span className="text-[10px]" style={{ color: "var(--color-text-tertiary)" }}>sound repeats until dismissed</span>
      </div>
    </div>
  );

  function bump(i, dir) {
    const deltas = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    const [dh, dm, ds] = deltas[i];
    const nv = [h + dh * dir, m + dm * dir, s + ds * dir];
    onSet(...normalize(nv));
  }
  function normalize([h, m, s]) {
    if (s < 0) { s += 60; m -= 1; }
    if (m < 0) { m += 60; h -= 1; }
    if (s > 59) { s = 0; m += 1; }
    if (m > 59) { m = 0; h += 1; }
    return [Math.max(0, h), Math.max(0, m), Math.max(0, s)];
  }
}

function ToggleRow({ label, on, onToggle }) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-[11px] font-semibold" style={{ color: "var(--color-text-tertiary)" }}>{label}</span>
      <button
        onClick={onToggle}
        role="switch"
        aria-checked={on}
        className="relative w-8 h-5 rounded-full transition-colors cursor-pointer"
        style={{ background: on ? "var(--color-accent)" : "rgba(var(--tint-rgb), 0.14)" }}
      >
        <span
          className="absolute top-0.5 w-4 h-4 rounded-full bg-white shadow"
          style={{ left: on ? 14 : 1.5, transition: "left 0.18s ease" }}
        />
      </button>
    </div>
  );
}
