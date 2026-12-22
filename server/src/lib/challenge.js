// Pure helpers for the head-to-head challenge. No I/O, no side effects, so the
// routes, the structure sync and the month-rollover guard can share one source
// of truth for dates, penalty tiers and the per-category race.
import { randomUUID } from "crypto";
import { cleanText } from "../validation/validate.js";
import {
  calculateCategoryPercent,
  calculateActionPercent,
  calculateResultPercent,
} from "./calc.js";

export const DAY_MS = 86400000;
export const DEFAULT_DAYS = 30;
export const MIN_DAYS = 1;
export const MAX_DAYS = 90;
// A single task/result counts as "lagging" when it sits at least this many
// percentage points behind the partner's same item. Small gaps are noise; a
// big gap fills the penalty slot of that category.
export const LAG_GAP = 25;
export const HISTORY_LIMIT = 20;
export const MAX_PENALTY_TIERS = 30;

// Penalties are shown exactly like rewards: a tier list, with a chip on every
// tier a player has already "unlocked" (i.e. owes). Points are assigned by
// position in the list, so reordering / holding tiers always renumbers them.
export const PENALTY_TIERS = [
  { id: "tier-1", label: "10 push-ups or a 10-minute walk", detail: "Do it right after you see this." },
  { id: "tier-2", label: "Write 3 things you are grateful for", detail: "Send them to your partner." },
  { id: "tier-3", label: "No social media for 24 hours", detail: "Apps off the home screen." },
  { id: "tier-4", label: "Wake up 30 minutes earlier tomorrow", detail: "Spend the extra time on your payout block." },
  { id: "tier-5", label: "Do your partner's most-hated chore", detail: "Their pick, your effort." },
  { id: "tier-6", label: "No sugar / no eating out for 24 hours", detail: "Home food only." },
  { id: "tier-7", label: "Send a 5-line voice note of what you shipped", detail: "To your partner, before midnight." },
  { id: "tier-8", label: "Buy or cook your partner a meal", detail: "Their choice." },
  { id: "tier-9", label: "30 minutes of deep cleaning or a 5 km run", detail: "Partner picks which one." },
  { id: "tier-10", label: "Public forfeit: post your Day-30 review and shout out the winner", detail: "Plus the tier 8 treat." },
];

export const bagOf = (settings) =>
  settings && typeof settings === "object" && !Array.isArray(settings) ? settings : {};

export function normalizeChallenge(settings) {
  const raw = bagOf(settings).challenge;
  const c = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  return {
    outgoing: c.outgoing || null,
    incoming: c.incoming || null,
    active: c.active || null,
    history: Array.isArray(c.history) ? c.history : [],
    penalties: Array.isArray(c.penalties) ? c.penalties : null,
  };
}

export const withChallenge = (settings, challenge) => ({ ...bagOf(settings), challenge });

export const utcKey = (d) => new Date(d).toISOString().slice(0, 10);
export const todayUtcKey = () => utcKey(new Date());
export const parseKey = (k) => new Date(`${k}T00:00:00.000Z`);
export const addDays = (k, n) => utcKey(new Date(parseKey(k).getTime() + n * DAY_MS));
export const diffDays = (a, b) => Math.round((parseKey(b) - parseKey(a)) / DAY_MS);

export function cleanDays(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_DAYS;
  return Math.min(MAX_DAYS, Math.max(MIN_DAYS, Math.round(n)));
}

export const normKey = (value) => String(value || "").trim().toLowerCase();
export const clampPct = (value) => Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));

export function defaultPenaltyList() {
  return PENALTY_TIERS.map((t) => ({ id: t.id, label: t.label, detail: t.detail, held: false }));
}

// A non-array (legacy account / never edited) falls back to the default list; an
// explicit empty array is honored so a member can clear every tier.
export function normalizePenaltyList(value) {
  if (!Array.isArray(value)) return defaultPenaltyList();
  const seen = new Set();
  const out = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const label = cleanText(raw.label, 120);
    if (!label) continue;
    const detail = cleanText(raw.detail, 160);
    let id = typeof raw.id === "string" && raw.id ? raw.id.slice(0, 100) : "";
    if (!id || seen.has(id)) id = `tier-${randomUUID()}`;
    seen.add(id);
    out.push({ id, label, detail, held: raw.held === true });
    if (out.length >= MAX_PENALTY_TIERS) break;
  }
  return out;
}

export const penaltiesOf = (ch) => normalizePenaltyList(ch ? ch.penalties : null);

// Points are derived from order: the first active (non-held) tier is worth 1,
// the next 2, and so on. A held tier keeps its place but is worth no points.
export function effectiveTiers(list) {
  let points = 0;
  return (list || []).map((t) => {
    if (t.held) return { ...t, points: null };
    points += 1;
    return { ...t, points };
  });
}

export function pushHistory(history, entry) {
  const list = Array.isArray(history) ? history : [];
  if (!entry || !entry.id) return list.slice(0, HISTORY_LIMIT);
  return [entry, ...list.filter((h) => h && h.id !== entry.id)].slice(0, HISTORY_LIMIT);
}

// The challenge is "live" (and its progress must not be wiped by a month
// rollover) only while today sits inside its inclusive window.
export function activeChallengeInWindow(settings, today = todayUtcKey()) {
  const act = normalizeChallenge(settings).active;
  if (!act || !act.startDate) return null;
  const endDate = addDays(act.startDate, cleanDays(act.days) - 1);
  return today >= act.startDate && today <= endDate ? act : null;
}

// Pace window for the live dashboard: while a challenge is upcoming or active,
// its day count and expected pace replace the calendar month's. Returns null
// once the window is over (or the stored dates are unusable) so the dashboard
// falls back to calendar math.
export function challengePaceWindow(settings, today = todayUtcKey()) {
  const act = normalizeChallenge(settings).active;
  if (!act || !act.startDate) return null;
  if (Number.isNaN(parseKey(act.startDate).getTime())) return null;
  const days = cleanDays(act.days);
  const endDate = addDays(act.startDate, days - 1);
  if (today > endDate) return null;
  const upcoming = today < act.startDate;
  const day = upcoming ? 0 : diffDays(act.startDate, today) + 1;
  const expected = upcoming ? 0 : Math.min(100, Math.round((day / days) * 100));
  return {
    id: act.id || null,
    startDate: act.startDate,
    endDate,
    days,
    status: upcoming ? "upcoming" : "active",
    day,
    daysLeft: upcoming ? days : Math.max(0, days - day),
    expected,
  };
}

// Real categories only: the Rewards list and categories with no actions are
// not part of the race score (same filter as calculateOverallQuality).
export const raceCategories = (categories) =>
  (categories || []).filter(
    (c) => (c.actions || []).length > 0 && normKey(c.name) !== "rewards"
  );

export function itemsOf(cat) {
  return [
    ...(cat.actions || []).map((a) => ({
      kind: "action",
      label: a.label,
      pct: clampPct(calculateActionPercent(a)),
    })),
    ...(cat.results || []).map((r) => ({
      kind: "result",
      label: r.label,
      pct: clampPct(calculateResultPercent(r)),
    })),
  ];
}

/**
 * Per-category head-to-head. Categories are matched by name (the invitee gets
 * a copy of the inviter's setup and later edits sync both ways, so names and
 * task labels line up). A task or result is "lagging" when it sits at least
 * LAG_GAP points behind the partner's same item; every lagging item adds one
 * penalty point to that category's slot. Only lagging labels are ever exposed
 * — never the full task list.
 */
export function compareCategories(youCats, partnerCats) {
  const youActive = raceCategories(youCats);
  const themActive = raceCategories(partnerCats);
  const themByName = new Map(themActive.map((c) => [normKey(c.name), c]));
  const used = new Set();

  return youActive.map((yc, i) => {
    let pc = themByName.get(normKey(yc.name)) || null;
    if (pc) used.add(pc);
    else if (themActive[i] && !used.has(themActive[i])) {
      pc = themActive[i];
      used.add(pc);
    }

    const youPct = Math.round(clampPct(calculateCategoryPercent(yc)));
    const partnerPct = pc ? Math.round(clampPct(calculateCategoryPercent(pc))) : 0;

    const themItems = pc ? itemsOf(pc) : [];
    const themByKey = new Map(
      themItems.map((it) => [`${it.kind}:${normKey(it.label)}`, it])
    );

    const lagging = [];
    let youPenalty = 0;
    let partnerPenalty = 0;
    for (const yi of itemsOf(yc)) {
      const ti = themByKey.get(`${yi.kind}:${normKey(yi.label)}`);
      if (!ti) continue;
      const y = Math.round(yi.pct);
      const t = Math.round(ti.pct);
      if (y - t >= LAG_GAP) {
        lagging.push({ label: yi.label, side: "you", youPct: y, partnerPct: t });
        youPenalty += 1;
      } else if (t - y >= LAG_GAP) {
        lagging.push({ label: yi.label, side: "partner", youPct: y, partnerPct: t });
        partnerPenalty += 1;
      }
    }

    return {
      name: yc.name,
      youPct,
      partnerPct,
      gap: youPct - partnerPct,
      youPenalty,
      partnerPenalty,
      lagging,
    };
  });
}
