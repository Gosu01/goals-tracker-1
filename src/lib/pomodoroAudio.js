// Web Audio notification sounds and permission helpers for the focus timer.

// Notification sounds, synthesized with the Web Audio API.
export const SOUNDS = [
  { id: "tritone", name: "Tri-Tone", play: triTone },
  { id: "chime", name: "Chime", play: chime },
  { id: "dingdong", name: "Ding-Dong", play: dingDong },
  { id: "calypso", name: "Calypso", play: calypso },
  { id: "beep", name: "Beep", play: beep },
];

export function fireIdle(id) {
  const sound = SOUNDS.find((x) => x.id === id) || SOUNDS[0];
  const ctx = getCtx();
  if (ctx && ctx.state === "suspended") ctx.resume();
  sound.play();
}

export function hasNotifPerm() {
  return typeof window !== "undefined" && "Notification" in window && Notification.permission === "granted";
}

export function soundIdFrom(s) {
  return SOUNDS.some((x) => x.id === s.soundId) ? s.soundId : "tritone";
}

/* ---------- Web Audio alarm generators ---------- */

let audioCtx = null;
export function getCtx() {
  if (typeof window === "undefined") return null;
  if (!audioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    audioCtx = new AC();
  }
  if (audioCtx.state === "suspended") audioCtx.resume();
  return audioCtx;
}

export function note(ctx, { freq, time, dur, type = "sine", gain = 0.2 }) {
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, time);
  g.gain.exponentialRampToValueAtTime(gain, time + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, time + dur);
  osc.connect(g);
  g.connect(ctx.destination);
  osc.start(time);
  osc.stop(time + dur + 0.05);
}

export function triTone() {
  const ctx = getCtx();
  if (!ctx) return;
  const t = ctx.currentTime;
  [[880, 0], [740, 0.32], [587, 0.64]].forEach(([f, o], i) => {
    note(ctx, { freq: f, time: t + o, dur: 0.5, gain: 0.16 });
    note(ctx, { freq: f * 2, time: t + o, dur: 0.5, gain: 0.04, type: "sine" });
    if (i === 2) note(ctx, { freq: f, time: t + o + 0.5, dur: 1.2, gain: 0.14 });
  });
}

export function chime() {
  const ctx = getCtx();
  if (!ctx) return;
  const t = ctx.currentTime;
  [[1046, 0], [1318, 0.12], [1568, 0.24]].forEach(([f, o]) => {
    note(ctx, { freq: f, time: t + o, dur: 0.9, gain: 0.1, type: "sine" });
    note(ctx, { freq: f * 2, time: t + o, dur: 0.8, gain: 0.03 });
  });
}

export function dingDong() {
  const ctx = getCtx();
  if (!ctx) return;
  const t = ctx.currentTime;
  note(ctx, { freq: 660, time: t, dur: 1.0, gain: 0.18 });
  note(ctx, { freq: 523, time: t + 0.55, dur: 1.2, gain: 0.16 });
}

export function calypso() {
  const ctx = getCtx();
  if (!ctx) return;
  const t = ctx.currentTime;
  [[784, 0], [659, 0.15], [587, 0.3], [523, 0.45], [587, 0.6], [659, 0.75]].forEach(([f, o]) => {
    note(ctx, { freq: f, time: t + o, dur: 0.35, gain: 0.14, type: "triangle" });
  });
}

export function beep() {
  const ctx = getCtx();
  if (!ctx) return;
  const t = ctx.currentTime;
  for (let i = 0; i < 3; i++) {
    note(ctx, { freq: 1200, time: t + i * 0.35, dur: 0.22, gain: 0.15, type: "square" });
  }
}
