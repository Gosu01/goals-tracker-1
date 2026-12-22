// Pure helpers extracted from useGoalsStore: local profile storage, hashing,
// IDs, date keys, category normalization, snapshot write coalescing and
// onboarding/settings defaults. No React or Zustand here.
import { categories as seedCategories, generateRewardTiers } from "../data/goals";
import { api } from "../lib/api";
import {
  scopeKey,
  setStoredRefreshToken,
  getStoredRefreshToken,
  clearStoredRefreshToken,
} from "../lib/storageScope";
import { LOCAL_SALT, LEGACY_LOCAL_SALT } from "../lib/brandMigration";

export const GUEST_KEY = "paceline-guest-v2";
export const PROFILES_KEY = "paceline-profiles";

// Server snapshot writes are coalesced: a burst of clicks used to fire one PUT
// per click. Latest data per month wins; one request in flight at a time.
const SNAPSHOT_DEBOUNCE_MS = 2500;
let snapshotTimer = null;
let snapshotInFlight = false;
const pendingSnapshots = new Map(); // month -> data

export function queueSnapshotSave(month, data) {
  pendingSnapshots.set(month, data);
  if (snapshotTimer) clearTimeout(snapshotTimer);
  snapshotTimer = setTimeout(() => {
    snapshotTimer = null;
    drainSnapshotSaves();
  }, SNAPSHOT_DEBOUNCE_MS);
}

export async function drainSnapshotSaves() {
  if (snapshotInFlight) return;
  snapshotInFlight = true;
  try {
    while (pendingSnapshots.size > 0) {
      const [month, data] = pendingSnapshots.entries().next().value;
      pendingSnapshots.delete(month);
      try {
        await api.saveSnapshot(month, data);
      } catch {
        /* non-fatal: local snapshot is kept; next edit retries */
      }
    }
  } finally {
    snapshotInFlight = false;
  }
}

export function cancelSnapshotSaves() {
  if (snapshotTimer) {
    clearTimeout(snapshotTimer);
    snapshotTimer = null;
  }
  pendingSnapshots.clear();
}

export function flushPendingSnapshotSave() {
  if (snapshotTimer) {
    clearTimeout(snapshotTimer);
    snapshotTimer = null;
  }
  if (pendingSnapshots.size > 0) drainSnapshotSaves();
}

// ── Local profiles (frontend-only accounts) ────────────
// Each user is a profile stored in localStorage on this device:
//   { [email]: { name, passHash, categories } }
// No backend involved — data never leaves this browser.
export function readScopedState(identity) {
  try {
    const raw = localStorage.getItem(scopeKey(GUEST_KEY, identity));
    if (!raw) return null;
    return JSON.parse(raw)?.state || null;
  } catch {
    return null;
  }
}

export function readProfiles() {
  try {
    return JSON.parse(localStorage.getItem(PROFILES_KEY)) || {};
  } catch {
    return {};
  }
}
export function writeProfiles(map) {
  localStorage.setItem(PROFILES_KEY, JSON.stringify(map));
}

// The refresh token is persisted per identity outside the state blob. The server
// sends it in auth responses so session restore no longer depends on the
// cross-site httpOnly cookie, which browsers drop when the app and API are on
// different sites.
export const saveRefreshToken = setStoredRefreshToken;
export const readRefreshToken = getStoredRefreshToken;
export const clearRefreshToken = clearStoredRefreshToken;

export async function sha256(text) {
  const data = new TextEncoder().encode(text);
  const buf = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function hashPassword(pw) {
  return sha256(LOCAL_SALT + pw);
}

// Check a local profile's stored hash. A profile created before the rename was
// hashed with the old salt: it is accepted once and then re-hashed with the
// current one, so the old salt eventually stops being needed.
export async function verifyLocalPassword(pw, stored) {
  if (await sha256(LOCAL_SALT + pw) === stored) return { ok: true, legacy: false };
  if (await sha256(LEGACY_LOCAL_SALT + pw) === stored) return { ok: true, legacy: true };
  return { ok: false, legacy: false };
}

// Client generates UUIDs for offline/optimistic items before server assigns real ones.
export function uid() {
  return typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `tmp-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

// Replayable mutation journal. Every queued edit is a plain {op, args} record
// (never a closure) so the queue survives a reload and flushes to the server
// after the session comes back. Without this, "saving on this device" while
// offline was a lie: the queue lived in memory, vanished on reload, and the tap
// was gone forever.
export function mutationCall(op, args) {
  switch (op) {
    case "category/create": return api.createCategory(args.body);
    case "category/update": return api.updateCategory(args.id, args.body);
    case "category/delete": return api.deleteCategory(args.id);
    case "category/reorder": return api.reorderCategories(args.ids);
    case "action/create": return api.createAction(args.catId, args.body);
    case "action/update": return api.updateAction(args.id, args.body);
    case "action/delete": return api.deleteAction(args.id);
    case "action/reorder": return api.reorderActions(args.catId, args.ids);
    case "result/create": return api.createResult(args.catId, args.body);
    case "result/update": return api.updateResult(args.id, args.body);
    case "result/delete": return api.deleteResult(args.id);
    case "result/reorder": return api.reorderResults(args.catId, args.ids);
    case "reward/create": return api.createReward(args.catId, args.body);
    case "reward/update": return api.updateReward(args.id, args.body);
    case "reward/delete": return api.deleteReward(args.id);
    case "reward/claim": return api.claimReward(args.id);
    default: return null;
  }
}

// "YYYY-MM" key for a Date's month (current real month by default).
export function monthKeyOf(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
export function localMonthKey() {
  return monthKeyOf();
}
// Device's local calendar-date key ("YYYY-M-D"). Purely local — never UTC.
export function localDayKey(date = new Date()) {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}
// Device's local midnight as a naive (zone-less) ISO, so re-parsing with
// `new Date(...)` always stays on the same LOCAL day even if the device
// clock/timezone changes by an hour.
export function localMidnightISO(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}T00:00:00`;
}
// Padded "YYYY-MM-DD" key for a Date's local calendar day (sortable; used for
// daily history snapshots).
export function paddedDayKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
export function dateOfMonthKey(key) {
  const [y, m] = key.split("-").map(Number);
  return new Date(y, (m || 1) - 1, 1);
}
// "YYYY-MM" key of the month before the given key (null if unparseable).
export function prevMonthKey(key) {
  const [y, m] = String(key || "").split("-").map(Number);
  if (!y || !m) return null;
  return monthKeyOf(new Date(y, m - 2, 1));
}
// Padded "YYYY-MM-DD" key for a progress log, preferring the server's own
// `date` so the day matches what the server recorded.
export function paddedDayKeyOfLog(l) {
  if (l.date) {
    const d = new Date(l.date);
    if (!Number.isNaN(d.getTime())) return paddedDayKey(d);
  }
  if (l.year && l.month && l.dayOfMonth) {
    return `${l.year}-${String(l.month).padStart(2, "0")}-${String(l.dayOfMonth).padStart(2, "0")}`;
  }
  return null;
}

export function mapServerLogs(progress) {
  return (progress?.logs || []).map((l) => ({
    id: l.id,
    year: l.year,
    month: l.month,
    dayOfMonth: l.dayOfMonth,
    qualityScore: l.qualityScore,
    expectedScore: l.expectedScore,
    resultsScore: l.resultsScore,
    dateKey: l.dateKey || paddedDayKeyOfLog(l),
  }));
}

// Targeted immutable update: replace only the matching category (cloned) so the
// references of sibling categories stay stable. This lets React.memo on cards
// skip re-rendering unaffected categories. Returns the SAME array reference if
// the category is not found, so callers can bail without scheduling a render.
export function replaceCategory(cats, catId, mutator) {
  let found = false;
  const next = cats.map((c) => {
    if (c.id !== catId) return c;
    found = true;
    return mutator(deepClone(c));
  });
  return found ? next : cats;
}

// Client seed uses `color` hex; normalize to `dotColor` token and add fields
// components/schema expect. `isRewards` defaults to false.
const HEX_TO_DOT = {
  // Current light sea-glass seed colors.
  "#0b7c73": "turquoise",
  "#2b6f96": "blue",
  "#7a4c9e": "purple",
  "#2f7d4f": "green",
  "#c23b6b": "pink",
  "#b85616": "orange",
  "#c2951b": "yellow",
  "#b4234f": "red",
  // Older saved seeds: keep mapping so existing guest data migrates cleanly.
  "#6df5e3": "turquoise",
  "#2dd4bf": "turquoise",
  "#ffffff": "white",
  "#4d8dff": "blue",
  "#b44cff": "purple",
  "#63e94f": "green",
  "#ff4d8d": "pink",
  "#ff6b35": "orange",
  "#ffe14d": "yellow",
  "#ff3b47": "red",
};

// Default cards get a lively color each; a card is only recolored while it is
// still on the old plain turquoise/white defaults, so manual picks stay.
const DEFAULT_CAT_COLORS = {
  finance: "turquoise",
  business: "blue",
  faith: "purple",
  health: "green",
  learning: "pink",
  social: "orange",
  family: "yellow",
  discipline: "red",
  rewards: "turquoise",
};

// Older imported data omitted resetType on most actions, so those read back as
// undefined. Defaulting them to "monthly" is what makes "monthly stays until
// the month ends" hold: an explicit value, not a missing one.
export function normalizeResetTypes(cats) {
  let changed = false;
  const next = cats.map((c) => {
    if (c.isRewards || !c.actions) return c;
    let touched = false;
    const actions = c.actions.map((a) => {
      if (a.resetType) return a;
      touched = true;
      return { ...a, resetType: "monthly" };
    });
    if (!touched) return c;
    changed = true;
    return { ...c, actions };
  });
  return changed ? next : cats;
}

export function migrateDefaultColors(cats) {
  let changed = false;
  const next = cats.map((c) => {
    const want = DEFAULT_CAT_COLORS[c.id];
    if (!want) return c;
    const isDefaultish = c.dotColor === "turquoise" || c.dotColor === "white";
    if (!isDefaultish || want === c.dotColor) return c;
    changed = true;
    return { ...c, dotColor: want };
  });
  return changed ? next : cats;
}

// NaN weight/target only reach the store through the old add forms (and get
// persisted from there), so a 0-weight or 0-target row can exist purely as a
// botched default. A result with a 0 weight or target is invisible to every
// aggregate — the results line stayed pinned at 0. Repair only the broken
// defaults here; an explicit 0 (the user's own edit) is left alone.
export function repairBrokenRows(cats) {
  const repairRow = (row) => {
    const weight = Number.isFinite(row.weight) ? row.weight : 50;
    const target = Number.isFinite(row.target) && row.target > 0 ? row.target : 1;
    if (weight !== row.weight || target !== row.target) {
      return { ...row, weight, target };
    }
    return row;
  };
  let changed = false;
  const next = cats.map((c) => {
    let touched = false;
    const results = (c.results || []).map((r) => {
      const fixed = repairRow(r);
      if (fixed !== r) touched = true;
      return fixed;
    });
    const actions = (c.actions || []).map((a) => {
      const fixed = repairRow(a);
      if (fixed !== a) touched = true;
      return fixed;
    });
    if (!touched) return c;
    changed = true;
    return { ...c, results, actions };
  });
  return changed ? next : cats;
}

// Normalize a category into the schema shape used everywhere.
export function seedClone() {
  return deepClone(seedCategories).map((c) => {
    const dotColor =
      c.dotColor ||
      (c.color ? HEX_TO_DOT[c.color.toLowerCase()] || "turquoise" : "turquoise");
    const isRewards = !!c.isRewards;
    return {
      id: c.id || uid(),
      name: c.name,
      dotColor,
      expanded: c.expanded !== false,
      isRewards,
      actions: (c.actions || []).map((a) => ({ ...a, id: a.id || uid(), invert: !!a.invert })),
      results: (c.results || []).map((r) => ({ ...r, id: r.id || uid(), isBadge: !!r.isBadge, invert: !!r.invert })),
      rewards: (c.rewards || []).map((r) => ({
        id: r.id || uid(),
        name: r.name,
        cost: r.cost,
        threshold: r.threshold,
        thresholdType: r.thresholdType || "score",
        period: r.period || "monthly",
        claimed: !!r.claimed,
      })),
    };
  });
}

// Stale snapshots (pre-rewards, or sessions saved before tier changes) may
// carry a Rewards category with zero rewards or a missing isRewards flag.
// Detect the rewards card by name (mirrors calc.js/score.js), refill tiers
// from generated output. Returns the SAME array reference when untouched.
export function ensureRewardTiers(cats) {
  let changed = false;
  const next = cats.map((c) => {
    const isRewards = !!c.isRewards || c.name?.toLowerCase() === "rewards";
    if (!isRewards) return c;
    if (!c.isRewards) changed = true;
    if ((c.rewards || []).length > 0) return { ...c, isRewards: true };
    changed = true;
    return {
      ...c,
      isRewards: true,
      rewards: generateRewardTiers().map((r) => ({ ...r, id: r.id || uid() })),
    };
  });
  return changed ? next : cats;
}

// ── Onboarding + account settings ───────────────────────────
// Both live in the persisted blob, so a half-finished onboarding survives a
// reload and a member's preferences follow them on the device.
export function defaultOnboarding() {
  return {
    started: false,
    step: 0,
    done: false,
    areas: [],
    cadence: "",
    status: "",
    country: "",
    currency: "",
    phone: "",
    heardFrom: "",
    goals: [],
    targets: {},
  };
}

export function defaultSettings() {
  return {
    hideFromLeaderboard: false,
    emailReminders: true,
    emailWeekly: true,
    emailMonth: true,
    authProvider: "email",
    country: "",
    currency: "USD",
    phone: "",
  };
}
