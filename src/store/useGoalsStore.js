import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { categories as seedCategories, generateRewardTiers } from "../data/goals";
import { calculateDashboardState, aggregateResultsPct, setChallengeWindow } from "../lib/score";
import { api, setAccessToken, getAccessToken } from "../lib/api";
import { generateGuestLogs } from "../lib/guestLogs";
import { seedGuestProgress } from "../lib/seedExamples";
import {
  setIdentityScope,
  restoreIdentityScope,
  migrateLegacyBlob,
  scopeKey,
  identityStorage,
  debouncedIdentityStorage,
  setStoredRefreshToken,
  getStoredRefreshToken,
  clearStoredRefreshToken,
} from "../lib/storageScope";
import { LEGACY_LOCAL_SALT, LOCAL_SALT, migrateBrandKeys } from "../lib/brandMigration";
import { dayKey } from "../lib/streak";

const GUEST_KEY = "paceline-guest-v2";
const PROFILES_KEY = "paceline-profiles";

// Debounce handle for pushing the streak to the account. Module-level so a
// render never stores a timer in state.
let activitySyncTimer = null;

function scheduleActivitySync() {
  if (activitySyncTimer) clearTimeout(activitySyncTimer);
  activitySyncTimer = setTimeout(() => {
    activitySyncTimer = null;
    useGoalsStore.getState().flushActivity();
  }, 3000);
}

// Server snapshot writes are coalesced: a burst of clicks used to fire one PUT
// per click. Latest data per month wins; one request in flight at a time.
const SNAPSHOT_DEBOUNCE_MS = 2500;
let snapshotTimer = null;
let snapshotInFlight = false;
const pendingSnapshots = new Map(); // month -> data

function queueSnapshotSave(month, data) {
  pendingSnapshots.set(month, data);
  if (snapshotTimer) clearTimeout(snapshotTimer);
  snapshotTimer = setTimeout(() => {
    snapshotTimer = null;
    drainSnapshotSaves();
  }, SNAPSHOT_DEBOUNCE_MS);
}

async function drainSnapshotSaves() {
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

function cancelSnapshotSaves() {
  if (snapshotTimer) {
    clearTimeout(snapshotTimer);
    snapshotTimer = null;
  }
  pendingSnapshots.clear();
}

function flushPendingSnapshotSave() {
  if (snapshotTimer) {
    clearTimeout(snapshotTimer);
    snapshotTimer = null;
  }
  if (pendingSnapshots.size > 0) drainSnapshotSaves();
}

// The product was renamed. Move whatever is still sitting under the old
// storage keys onto the new ones before anything reads them, so nobody loses
// a month of progress to a rename.
migrateBrandKeys();

// Decide which namespace to read before the store is constructed. The legacy
// unscoped blob is folded into the identity it really belonged to, so the
// signed-in user's own state survives this change while every other account
// starts clean.
const bootIdentity = migrateLegacyBlob(GUEST_KEY) || restoreIdentityScope();
setIdentityScope(bootIdentity);

// ── Local profiles (frontend-only accounts) ────────────
// Each user is a profile stored in localStorage on this device:
//   { [email]: { name, passHash, categories } }
// No backend involved — data never leaves this browser.
function readScopedState(identity) {
  try {
    const raw = localStorage.getItem(scopeKey(GUEST_KEY, identity));
    if (!raw) return null;
    return JSON.parse(raw)?.state || null;
  } catch {
    return null;
  }
}

function readProfiles() {
  try {
    return JSON.parse(localStorage.getItem(PROFILES_KEY)) || {};
  } catch {
    return {};
  }
}
function writeProfiles(map) {
  localStorage.setItem(PROFILES_KEY, JSON.stringify(map));
}

// The refresh token is persisted per identity outside the state blob. The server
// sends it in auth responses so session restore no longer depends on the
// cross-site httpOnly cookie, which browsers drop when the app and API are on
// different sites.
const saveRefreshToken = setStoredRefreshToken;
const readRefreshToken = getStoredRefreshToken;
const clearRefreshToken = clearStoredRefreshToken;

async function sha256(text) {
  const data = new TextEncoder().encode(text);
  const buf = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function hashPassword(pw) {
  return sha256(LOCAL_SALT + pw);
}

// Check a local profile's stored hash. A profile created before the rename was
// hashed with the old salt: it is accepted once and then re-hashed with the
// current one, so the old salt eventually stops being needed.
async function verifyLocalPassword(pw, stored) {
  if (await sha256(LOCAL_SALT + pw) === stored) return { ok: true, legacy: false };
  if (await sha256(LEGACY_LOCAL_SALT + pw) === stored) return { ok: true, legacy: true };
  return { ok: false, legacy: false };
}

// Client generates UUIDs for offline/optimistic items before server assigns real ones.
function uid() {
  return typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `tmp-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

// Replayable mutation journal. Every queued edit is a plain {op, args} record
// (never a closure) so the queue survives a reload and flushes to the server
// after the session comes back. Without this, "saving on this device" while
// offline was a lie: the queue lived in memory, vanished on reload, and the tap
// was gone forever.
function mutationCall(op, args) {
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
function monthKeyOf(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
function localMonthKey() {
  return monthKeyOf();
}
// Device's local calendar-date key ("YYYY-M-D"). Purely local — never UTC.
function localDayKey(date = new Date()) {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}
// Device's local midnight as a naive (zone-less) ISO, so re-parsing with
// `new Date(...)` always stays on the same LOCAL day even if the device
// clock/timezone changes by an hour.
function localMidnightISO(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}T00:00:00`;
}
// Padded "YYYY-MM-DD" key for a Date's local calendar day (sortable; used for
// daily history snapshots).
function paddedDayKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
function dateOfMonthKey(key) {
  const [y, m] = key.split("-").map(Number);
  return new Date(y, (m || 1) - 1, 1);
}
// "YYYY-MM" key of the month before the given key (null if unparseable).
function prevMonthKey(key) {
  const [y, m] = String(key || "").split("-").map(Number);
  if (!y || !m) return null;
  return monthKeyOf(new Date(y, m - 2, 1));
}
// Padded "YYYY-MM-DD" key for a progress log, preferring the server's own
// `date` so the day matches what the server recorded.
function paddedDayKeyOfLog(l) {
  if (l.date) {
    const d = new Date(l.date);
    if (!Number.isNaN(d.getTime())) return paddedDayKey(d);
  }
  if (l.year && l.month && l.dayOfMonth) {
    return `${l.year}-${String(l.month).padStart(2, "0")}-${String(l.dayOfMonth).padStart(2, "0")}`;
  }
  return null;
}

function mapServerLogs(progress) {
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

// Dedupe concurrent partner-structure refreshes across the modal and spotlight.
let refreshInFlight = null;

// Targeted immutable update: replace only the matching category (cloned) so the
// references of sibling categories stay stable. This lets React.memo on cards
// skip re-rendering unaffected categories. Returns the SAME array reference if
// the category is not found, so callers can bail without scheduling a render.
function replaceCategory(cats, catId, mutator) {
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
function normalizeResetTypes(cats) {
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

function migrateDefaultColors(cats) {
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
function repairBrokenRows(cats) {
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
function seedClone() {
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
function ensureRewardTiers(cats) {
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
function defaultOnboarding() {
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

function defaultSettings() {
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

const emptyState = () => ({
  user: null,
  isGuest: true,
  sessionStarted: false,
  bootstrapped: false,
  // True while a rehydrated session is trading its refresh cookie for a fresh
  // access token. The dashboard waits on this so it never renders data it
  // cannot save.
  sessionRestoring: false,
  loading: false,
  error: null,
  lastSyncedAt: null,
  progressLogs: [],
  // Which days the user actually moved a goal, as "YYYY-MM-DD" keys. Drives the
  // streak and is mirrored to the account so the leaderboard sees the same
  // number on every device.
  activityDays: {},
  undoStack: [],
  pendingMutations: [],
  flushing: false,
  editMode: false,
  monthOffset: 0,
  selectedMonth: localMonthKey(),
  viewingHistory: false,
  liveCategories: null,
  monthlySnapshots: {},
  serverSnapshotMonths: [],
  // Archived day-of-checklist history, keyed by "YYYY-MM-DD". Grows on a daily
  // rollover, so a refresh or next-day visit sees the previous day as history.
  dailySnapshots: {},
  // Padded "YYYY-MM-DD" of the last day checkDailyResets() processed.
  lastDayKey: null,
  // "YYYY-MM" of the last month checkMonthRollover() started. When the device
  // crosses into a new month, the finished month is archived and the live
  // month starts at zero.
  lastMonthKey: null,
  // True once the guest demo (sample goals filled to a plausible progress) has
  // been applied, so real guest edits are never overwritten on reload.
  demoSeeded: false,
  // Onboarding answers. Kept in the persisted blob so a user can leave half
  // way through and pick up where they left off.
  onboarding: defaultOnboarding(),
  // Account preferences. The account-level ones are mirrored to the server so
  // they follow the member across devices.
  settings: defaultSettings(),
  // The how-to tour auto-opens once, right after onboarding.
  tourSeen: false,
  // Exactly one dialog is open at a time. Everything that shows a popup goes
  // through here so the rule holds across the whole app.
  dialog: null,
});

export const useGoalsStore = create(
  persist(
    (set, get) => ({
      ...emptyState(),
      categories: seedClone(),

      derive() {
        let cats = get().categories;
        const migrated = migrateDefaultColors(cats);
        if (migrated !== cats) set({ categories: migrated });
        cats = repairBrokenRows(migrated);
        if (cats !== migrated) set({ categories: cats });
        const dashboard = calculateDashboardState(cats, new Date(), get().monthOffset);
        set({ dashboard, bootstrapped: true });
        return dashboard;
      },

      setMonthOffset(offset) {
        const monthOffset = Number(offset) || 0;
        const dashboard = calculateDashboardState(get().categories, new Date(), monthOffset);
        set({ monthOffset, dashboard, bootstrapped: true });
      },

      // ── Month snapshots & history viewing ───────────────
      // Save the current live categories under the selected (live) month so we
      // can restore them page-wide later. Non-guest users also persist to the
      // server for cross-device history.
      captureSnapshot() {
        const s = get();
        if (s.viewingHistory) return;
        const key = monthKeyOf();
        if (!key) return;
        const data = deepClone(s.categories);
        set((st) => ({
          monthlySnapshots: {
            ...st.monthlySnapshots,
            [key]: data,
          },
        }));
        if (!get().isGuest) {
          queueSnapshotSave(key, data);
        }
      },

      async loadSnapshotMonths() {
        if (get().isGuest) return;
        try {
          const { months } = await api.snapshots();
          set({ serverSnapshotMonths: Array.isArray(months) ? months : [] });
        } catch {
          /* non-fatal: fall back to local month cache */
        }
      },

      goLive() {
        const s = get();
        const liveKey = monthKeyOf();
        const categories = s.liveCategories ? deepClone(s.liveCategories) : s.categories;
        const dashboard = calculateDashboardState(categories, new Date(), 0);
        set({
          selectedMonth: liveKey,
          viewingHistory: false,
          liveCategories: null,
          categories,
          dashboard,
          bootstrapped: true,
        });
      },

      async switchMonth(key) {
        if (!key) return;
        const liveKey = monthKeyOf();
        if (key === liveKey) {
          get().goLive();
          return;
        }

        const s = get();
        const liveCategories = s.liveCategories || deepClone(s.categories);

        const apply = (snapshot) => {
          const data = Array.isArray(snapshot) ? snapshot : [];
          const dashboard = calculateDashboardState(data, dateOfMonthKey(key), 0, null);
          set({
            selectedMonth: key,
            viewingHistory: true,
            liveCategories,
            categories: deepClone(data),
            dashboard,
            bootstrapped: true,
            ...(data.length ? { monthlySnapshots: { ...get().monthlySnapshots, [key]: data } } : {}),
          });
        };

        if (s.monthlySnapshots[key]) {
          apply(s.monthlySnapshots[key]);
          return;
        }

        if (!get().isGuest && s.serverSnapshotMonths.includes(key)) {
          try {
            const { data } = await api.snapshot(key);
            apply(data);
          } catch {
            apply([]);
          }
          return;
        }

        apply([]);
      },

      switchDay(dayKey) {
        const data = get().dailySnapshots[dayKey];
        if (!Array.isArray(data) || data.length === 0) return;
        const [y, m, d] = String(dayKey || "").split("-").map(Number);
        if (!y || !m) return;
        const liveCategories = get().liveCategories || deepClone(get().categories);
        const dashboard = calculateDashboardState(data, new Date(y, m - 1, d || 1), 0, null);
        set({
          selectedMonth: monthKeyOf(new Date(y, m - 1, 1)),
          viewingHistory: true,
          liveCategories,
          categories: deepClone(data),
          dashboard,
          bootstrapped: true,
        });
      },

      pushUndo() {
        set((s) => ({ undoStack: [...s.undoStack.slice(-9), deepClone(s.categories)] }));
      },

      // ── Boot ────────────────────────────────────────────
      bootstrap: () => {
        let categories = get().categories;
        if (get().viewingHistory && get().liveCategories) {
          // Reloaded while viewing a past month — return to live editing mode.
          categories = deepClone(get().liveCategories);
          set({ categories, viewingHistory: false, liveCategories: null });
        }
        categories = normalizeResetTypes(ensureRewardTiers(categories));
        categories = repairBrokenRows(categories);
        // Only seed the synthetic past-month history when nothing has ever been
        // recorded. Recorded days stay frozen — never regenerated after this.
        if ((get().progressLogs || []).length === 0) {
          set({ progressLogs: generateGuestLogs() });
        }
        const dashboard = calculateDashboardState(categories, new Date(), get().monthOffset);
        set({ categories, dashboard, bootstrapped: true });
        // Server-backed sessions roll over in adoptServerSession(), once the
        // server's own data has loaded, so the archive is the real end state.
        if (!get().isServerBacked) get().checkMonthRollover();
        // A first-time guest gets the demo goals filled in with a plausible
        // month of progress, so the dashboard/chart/check-in are not all zero.
        // Runs after any rollover (which zeroes the month) and once only.
        if (get().isGuest && !get().demoSeeded) {
          const seeded = normalizeResetTypes(seedGuestProgress(get().categories));
          set({
            categories: seeded,
            demoSeeded: true,
            lastMonthKey: get().lastMonthKey || localMonthKey(),
          });
          get().derive();
        }
        get().ensureDailyLog(get().categories, get().dashboard);
      },

      // A saved payload can be half-written (quota, an interrupted write, an
      // old schema). Never let that pin the whole app on the loading screen.
      boot: () => {
        try {
          get().bootstrap();
        } catch (err) {
          console.error("Paceline could not restore the saved tracker:", err);
          const fresh = repairBrokenRows(normalizeResetTypes(ensureRewardTiers(seedClone())));
          set({
            categories: fresh,
            progressLogs: [],
            dashboard: calculateDashboardState(fresh, new Date(), 0),
            bootstrapped: true,
          });
        }
      },

      // Switch to the guest identity. Guest is its OWN namespace: every field
      // derived from the signed-in account (chart history, snapshots, the month
      // being viewed) has to be cleared, or the account's progress shows up in
      // guest mode. Then rehydrate the guest slot so a guest who had their own
      // data before logging in gets it back.
      enterGuest: ({ error = null, sessionStarted = true } = {}) => {
        setIdentityScope(null);
        setChallengeWindow(null);
        // A guest blob that carries a signed-in identity is really account
        // state written here before the scope switched (the persist subscriber
        // ran after the write). Showing it would resurrect the account as
        // "guest", so drop it.
        let legacyGuestWithData = false;
        try {
          const key = scopeKey(GUEST_KEY, "guest");
          const raw = localStorage.getItem(key);
          const st = raw ? JSON.parse(raw)?.state : null;
          if (st && (st.isServerBacked === true || st.user?.email)) {
            localStorage.removeItem(key);
          } else if (st && st.demoSeeded !== true && Array.isArray(st.categories)) {
            // A guest blob from before the demo seed existed, but with real
            // progress already in it — keep it, do not overwrite with the demo.
            legacyGuestWithData = st.categories.some(
              (c) =>
                (c.actions || []).some((a) => Number(a.current) > 0) ||
                (c.results || []).some((r) => Number(r.current) > 0)
            );
          }
        } catch {
          /* storage unavailable */
        }
        set({
          isServerBacked: false,
          isGuest: true,
          user: null,
          error,
          categories: seedClone(),
          progressLogs: generateGuestLogs(),
          demoSeeded: legacyGuestWithData,
          monthlySnapshots: {},
          serverSnapshotMonths: [],
          dailySnapshots: {},
          liveCategories: null,
          viewingHistory: false,
          selectedMonth: localMonthKey(),
          monthOffset: 0,
          lastDayKey: null,
          lastMonthKey: null,
          undoStack: [],
          pendingMutations: [],
          lastSyncedAt: null,
        });
        // Layer the guest identity's own persisted data over the clean
        // baseline; this also runs bootstrap() to seed/derive normally. Set the
        // session flags after, so a stale flag in the guest blob cannot decide
        // whether the auth screen shows.
        const settled = useGoalsStore.persist.rehydrate();
        const finalize = () => {
          set({ isGuest: true, user: null, isServerBacked: false, sessionStarted, error });
          get().derive();
        };
        if (settled && typeof settled.finally === "function") settled.finally(finalize);
        else finalize();
      },

      startGuest: () => {
        get().enterGuest({ sessionStarted: true });
      },

      openAuth: () => {
        set({ sessionStarted: false });
        if (typeof window !== "undefined") window.location.hash = "/login";
      },

      // ── Auth lifecycle (frontend-only local profiles) ──
      // No backend: "accounts" are name+password entries stored in this
      // browser's localStorage, each holding that user's own categories.

      // Persist the currently logged-in user's categories back into their
      // profile slot so edits survive logout and future visits.
      persistLocalProfile: () => {
        const s = get();
        if (!s.user?.email) return;
        const map = readProfiles();
        const slot = map[s.user.email];
        if (!slot) return;
        map[s.user.email] = { ...slot, categories: deepClone(s.categories) };
        writeProfiles(map);
      },

      applyLocalProfile: (email, { name = "User", categories = [] } = {}) => {
        // Bind the namespace to this account before any state is written, so
        // its blob cannot land in the guest slot.
        setIdentityScope(email);
        setChallengeWindow(null);
        // Account-level flags come from this account's own blob. Without this
        // a half-finished signup on another account followed the user in and
        // ran the goal picker (which prunes) on an account full of history.
        const scoped = readScopedState(email);
        const hasHistory =
          (categories || []).some((c) =>
            [...(c.actions || []), ...(c.results || [])].some((x) => Number(x.current) > 0)
          );
        set({
          user: { email, name },
          isGuest: false,
          sessionStarted: true,
          error: null,
          // A local profile carries no chart history, and the previous
          // identity's days must not follow us into this account.
          progressLogs: [],
          onboarding: hasHistory
            ? { ...(scoped?.onboarding || defaultOnboarding()), started: true, done: true }
            : scoped?.onboarding || defaultOnboarding(),
          tourSeen: scoped?.tourSeen ?? hasHistory,
          settings: { ...defaultSettings(), ...(scoped?.settings || {}) },
          activityDays: scoped?.activityDays || {},
          lastSyncedAt: new Date().toISOString(),
        });
        get().derive();
        get().ensureDailyLog();
      },

      // Pull this account's data down from the server and make it the live
      // state. The server is the source of truth once a session is server-backed;
      // the local profile slot is only a cache for offline/guest use.
      adoptServerSession: async (accessToken, user, initialDashboard = null, initialProgress = null) => {
        setAccessToken(accessToken);
        // A queued snapshot from the previous identity must not be sent under
        // this account's token.
        cancelSnapshotSaves();
        // Switch the persist namespace BEFORE any state is written, otherwise
        // the first set() after login lands in whichever blob was loaded at boot
        // and the next reload rehydrates the previous account's data.
        setIdentityScope(user.email);

        const [dashboard, progress] = await Promise.all([
          initialDashboard ? Promise.resolve(initialDashboard) : api.dashboard(),
          // Login/refresh already return the logs; only older callers fall back
          // to the separate /progress request.
          initialProgress
            ? Promise.resolve({ logs: initialProgress })
            : api.progress({}).catch(() => ({ logs: [] })),
        ]);
        // The server is the source of truth for history. Reusing whatever was
        // cached in the browser is what let a new account draw a chart built
        // from someone else's days.
        // The server sends `date` (an ISO timestamp); the charts filter and
        // group on `dateKey` ("YYYY-MM-DD"). Dropping it here meant every
        // server-backed log failed the chart's month filter, so a signed-in
        // user saw an empty chart while guest mode worked.
        const logs = mapServerLogs(progress);

        // Onboarding belongs to the account, not to the browser. A fresh
        // signup sets it explicitly after this call; every other login must
        // read this account's own flags, never whatever the previous identity
        // left in memory. That leak is how an old account was dragged through
        // "pick your goals" and had its untouched goals deleted.
        const scoped = readScopedState(user.email);
        const hasHistory =
          logs.length > 1 ||
          (dashboard.categories || []).some((c) =>
            [...(c.actions || []), ...(c.results || [])].some((x) => Number(x.current) > 0)
          );
        const onboarding = hasHistory
          ? { ...(scoped?.onboarding || defaultOnboarding()), started: true, done: true }
          : scoped?.onboarding || { ...defaultOnboarding(), started: true, done: false };

        set({
          user: { email: user.email, name: user.name },
          isGuest: false,
          isServerBacked: true,
          sessionStarted: true,
          error: null,
          onboarding,
          tourSeen: scoped?.tourSeen ?? hasHistory,
          activityDays: scoped?.activityDays || {},
          categories: normalizeResetTypes(
            ensureRewardTiers(deepClone(dashboard.categories || []))
          ),
          progressLogs: logs,
          // Fresh session on another account must not inherit history.
          viewingHistory: false,
          // The live month, not null: the dashboard reads selectedMonth to
          // decide what to render, so null left the month picker and every
          // month-scoped panel with nothing to work from.
          selectedMonth: localMonthKey(),
          liveCategories: null,
          undoStack: [],
          pendingMutations: [],
          lastSyncedAt: new Date().toISOString(),
        });
        // The bottom subscriber already mirrors categories into the local
        // profile slot, so no explicit persistLocalProfile() here.
        setChallengeWindow(dashboard?.stats?.challenge || null);
        const d = calculateDashboardState(get().categories, new Date(), get().monthOffset);
        set({ dashboard: d, bootstrapped: true });
        // A guest bootstrap has already stamped lastMonthKey with the current
        // month before login, so trust the server's own history here instead.
        get().checkMonthRollover({ ignoreStored: true });
        get().derive();
        get().ensureDailyLog(get().categories, get().dashboard);
        get().syncSettingsFromServer();
      },

      register: async (credentials) => {
        const email = String(credentials?.email || "").trim().toLowerCase();
        const password = String(credentials?.password || "");
        const name = String(credentials?.name || "").trim() || "User";
        if (!email || !/.+@.+\..+/.test(email)) {
          set({ error: "Enter a valid email address", loading: false });
          throw new Error("Enter a valid email address");
        }
        if (password.length < 4) {
          set({ error: "Password must be at least 4 characters", loading: false });
          throw new Error("Password must be at least 4 characters");
        }
        try {
          const { accessToken, user, refreshToken, dashboard, progressLogs } = await api.register({ email, password, name });
          await get().adoptServerSession(accessToken, user, dashboard, progressLogs);
          saveRefreshToken(refreshToken);
          // A brand-new account starts onboarding at step one, and it resumes
          // from wherever it was left if the tab is closed midway.
          set({ onboarding: { ...defaultOnboarding(), started: true, step: 0 }, tourSeen: false });
          return;
        } catch (err) {
          if (err?.status === 409) {
            const msg = "An account with this email already exists. Log in instead.";
            set({ error: msg, loading: false });
            throw new Error(msg);
          }
          // No HTTP status means the request never got an answer. Creating a
          // device-only account here looks like a successful signup, then the
          // same email "does not exist" on any other device. Say what happened
          // and let the attempt be retried once the connection is back.
          if (!err?.status) {
            const msg = "Can't reach Paceline. Check your connection and try again.";
            set({ error: msg, loading: false });
            throw new Error(msg);
          }
        }
        const map = readProfiles();
        if (map[email]) {
          const msg = "An account with this email already exists. Log in instead.";
          set({ error: msg, loading: false });
          throw new Error(msg);
        }
        const passHash = await hashPassword(password);
        map[email] = { name, passHash, categories: seedClone() };
        writeProfiles(map);
        get().applyLocalProfile(email, map[email]);
        // Same contract as the server-backed path: a brand-new account starts
        // onboarding at step one.
        set({ onboarding: { ...defaultOnboarding(), started: true, step: 0 }, tourSeen: false });
      },

      login: async (credentials) => {
        const email = String(credentials?.email || "").trim().toLowerCase();
        const password = String(credentials?.password || "");
        let networkError = null;
        if (!email || !password) {
          set({ error: "Enter your email and password", loading: false });
          throw new Error("Enter your email and password");
        }
        try {
          const { accessToken, user, refreshToken, dashboard, progressLogs } = await api.login({ email, password });
          await get().adoptServerSession(accessToken, user, dashboard, progressLogs);
          saveRefreshToken(refreshToken);
          return;
        } catch (err) {
          // Remember that this was a transport failure, not a verdict from the
          // server. If no local profile matches, the message below must say so
          // instead of claiming the email does not exist — that sent people to
          // "register first" when the tunnel was simply unreachable.
          if (!err?.status) networkError = err;
          // The server gave a definitive answer — never let the local cache
          // contradict it. Falling through here used to turn a rate-limit (429)
          // or an unreachable API into a misleading "Incorrect password".
          if (err?.status) {
            const msg =
              err.status === 429
                ? "Too many attempts. Wait 15 minutes, then try again."
                : err.status === 401 || err.status === 400
                  ? "Incorrect email or password."
                  : err.message || "Could not reach the server.";
            set({ error: msg, loading: false });
            throw new Error(msg);
          }
          // No response at all (API down, offline). Fall back to a local
          // profile so the guest-first app still works.
        }
        const map = readProfiles();
        const slot = map[email];
        if (!slot) {
          const msg = networkError
            ? "Can't reach Paceline. Check your connection and try again."
            : "No account found with that email. Register first.";
          set({ error: msg, loading: false });
          throw new Error(msg);
        }
        const passHash = await hashPassword(password);
        const check = await verifyLocalPassword(password, slot.passHash);
        if (!check.ok) {
          const msg = "Incorrect password. Try again.";
          set({ error: msg, loading: false });
          throw new Error(msg);
        }
        if (check.legacy) {
          // Re-hash with the current salt so the old one is never needed again.
          slot.passHash = passHash;
          writeProfiles(map);
        }
        get().commit(slot.categories, { silent: true }); // load this user's own stats
        get().applyLocalProfile(email, slot);
      },

      // Restore a server session from the refresh cookie so a reload does not
      // bounce the user back to the auth screen.
      resumeServerSession: async () => {
        try {
          const { accessToken, user, refreshToken, dashboard, progressLogs } = await api.refresh(readRefreshToken());
          await get().adoptServerSession(accessToken, user, dashboard, progressLogs);
          saveRefreshToken(refreshToken);
          return true;
        } catch {
          setAccessToken(null);
          return false;
        }
      },

      logout: () => {
        if (get().isServerBacked) api.logout(readRefreshToken()).catch(() => {});
        // Save the account's own categories and clear its token while the
        // identity scope still points at this account; enterGuest then flips to
        // the guest namespace and clears the account-derived state.
        get().persistLocalProfile();
        // Push any debounced snapshot while the token is still valid.
        flushPendingSnapshotSave();
        clearRefreshToken();
        setAccessToken(null);
        get().enterGuest({ sessionStarted: false });
        if (typeof window !== "undefined") window.location.hash = "/";
      },

      // Called once on boot. A page reload rehydrates a logged-in state from
      // localStorage, but the access token lived only in a module variable, so
      // it came back null: the app looked signed in and every write 401'd. The
      // refresh cookie is still valid, so mint a new access token and, if that
      // fails, fall back to the honest state instead of pretending to be synced.
      restoreSession: async () => {
        const s = get();
        if (s.isGuest || !s.user?.email) return false;
        if (getAccessToken()) return true;
        set({ sessionRestoring: true });
        try {
          const {
            accessToken,
            user,
            refreshToken,
            dashboard: refreshedDashboard,
            progressLogs: refreshedLogs,
          } = await api.refresh(readRefreshToken());
          setAccessToken(accessToken);
          saveRefreshToken(refreshToken);
          cancelSnapshotSaves();
          // Drain edits queued while the session was gone BEFORE pulling the
          // dashboard. When the fetch ran first it painted the server's
          // pre-queue numbers over the locally-correct ones, so a refresh
          // showed the right values for the ~2s the request took and then
          // appeared to undo them. Awaiting the push means the fetched
          // dashboard already reflects every queued edit.
          const hadQueue = get().pendingMutations.length > 0;
          if (hadQueue) {
            // Never let a stalled server hold the dashboard hostage: give the
            // queue a few seconds, then load anyway. Anything still queued
            // keeps retrying in the background.
            await Promise.race([
              get().flush(),
              new Promise((resolve) => setTimeout(resolve, 5000)),
            ]);
          }
          // /auth/refresh already returns the dashboard and logs built from the
          // token's user; only refetch them when the queue may have changed them.
          const [dashboard, progress] = await Promise.all([
            hadQueue || !refreshedDashboard ? api.dashboard() : Promise.resolve(refreshedDashboard),
            hadQueue || !refreshedLogs
              ? api.progress({}).catch(() => ({ logs: [] }))
              : Promise.resolve({ logs: refreshedLogs }),
          ]);
          const logs = mapServerLogs(progress);
          set({
            user: { email: user.email, name: user.name },
            isGuest: false,
            isServerBacked: true,
            sessionStarted: true,
            error: null,
            categories: normalizeResetTypes(
              ensureRewardTiers(deepClone(dashboard.categories || []))
            ),
            progressLogs: logs,
            viewingHistory: false,
            selectedMonth: s.selectedMonth || localMonthKey(),
            liveCategories: null,
            // Keep the pending mutation queue: edits queued while the server
            // was unreachable are flushed below, and wiping them here would
            // lose every offline change made during the outage.
            lastSyncedAt: new Date().toISOString(),
          });
          setChallengeWindow(dashboard?.stats?.challenge || null);
          get().checkMonthRollover();
          get().derive();
          get().ensureDailyLog(get().categories, get().dashboard);
          // The session may have come back while edits queued against a dead
          // server; push them now that a token exists.
          get().flush();
          set({ sessionRestoring: false });
          return true;
        } catch (err) {
          // Refresh rejected: the token is gone or expired. Only forget it when
          // the server actually rejected it, not on a transient network error.
          //
          // The message has to distinguish those two cases. A dead API (the
          // stack was down, the tunnel URL rotated away) is not an expired
          // session, and telling the user to log in again sent them off to
          // reset a password that was always fine. No status means the request
          // never reached the server at all.
          const rejected = err?.status === 401;
          if (rejected) {
            clearRefreshToken();
            setAccessToken(null);
            get().enterGuest({
              sessionStarted: false,
              error: "Session expired. Log in again to save changes.",
            });
            set({ sessionRestoring: false });
          } else {
            // The server is unreachable or misrouted (tunnel rotated, API down).
            // That is not an expired session: keep the signed-in identity and the
            // locally edited categories, stop outgoing API calls, and let the
            // reconnect loop in App bring the session back without a login flash.
            set({
              isServerBacked: false,
              sessionRestoring: false,
              error: "Can't reach the server. Changes are saved on this device and will sync when it's back.",
            });
          }
          get().derive();
          return false;
        }
      },

      // Pull the dashboard again after the partner changes the shared task
      // structure. Never overwrite unsent local edits; the caller retries on
      // its next poll when this returns false.
      refreshFromServer: async () => {
        const s = get();
        if (s.isGuest || !s.isServerBacked || s.viewingHistory) return false;
        if (s.pendingMutations.length > 0 || s.flushing || !getAccessToken()) return false;
        if (refreshInFlight) return refreshInFlight;
        refreshInFlight = (async () => {
          try {
            const [dashboard, progress] = await Promise.all([
              api.dashboard(),
              api.progress({}).catch(() => null),
            ]);
            const cur = get();
            if (
              cur.isGuest ||
              !cur.isServerBacked ||
              cur.viewingHistory ||
              cur.pendingMutations.length > 0 ||
              cur.flushing
            ) {
              return false;
            }
            const patch = {
              categories: normalizeResetTypes(
                ensureRewardTiers(deepClone(dashboard.categories || []))
              ),
              lastSyncedAt: new Date().toISOString(),
            };
            if (progress) patch.progressLogs = mapServerLogs(progress);
            set(patch);
            setChallengeWindow(dashboard?.stats?.challenge || null);
            get().derive();
            get().ensureDailyLog(get().categories, get().dashboard);
            return true;
          } catch {
            return false;
          } finally {
            refreshInFlight = null;
          }
        })();
        return refreshInFlight;
      },

      syncToAccount: async (mode = "merge") => {
        if (get().isGuest) throw new Error("Not authenticated");
        const payload = { mode, categories: get().categories };
        const { dashboard } = await api.sync(payload);
        setChallengeWindow(dashboard?.stats?.challenge || null);
        set({ categories: ensureRewardTiers(deepClone(dashboard.categories)), lastSyncedAt: new Date().toISOString() });
        const d = calculateDashboardState(get().categories, new Date(), get().monthOffset);
        set({ dashboard: d, bootstrapped: true });
        get().ensureDailyLog(get().categories, d);
      },

      // ── Generic persist+sync after a local mutation ──
      commit: (nextCategories, { op, args, silent } = {}) => {
        get().pushUndo();
        const s = get();
        const now = new Date();
        const dashboard = calculateDashboardState(nextCategories, now, s.monthOffset);
        const y = now.getFullYear();
        const m = now.getMonth() + 1;
        const d = now.getDate();
        const resultsScore = Math.round(aggregateResultsPct(nextCategories) * 10) / 10;
        const qualityScore = dashboard?.stats?.qualityPercent ?? 0;
        const daysInMonth = dashboard?.meta?.daysInMonth ?? 30;
        const expectedScore = dashboard?.stats?.challenge
          ? Math.round(dashboard.stats.expectedPercent * 10) / 10
          : Math.round(((d / daysInMonth) * 100) * 10) / 10;
        const progressLogs = [
          ...(s.progressLogs || []).filter((l) => !(l.year === y && l.month === m && l.dayOfMonth === d)),
          { year: y, month: m, dayOfMonth: d, qualityScore, expectedScore, resultsScore },
        ];

        // One set() for the whole click: categories, dashboard, daily log,
        // streak, queued op and month snapshot land together, so React and the
        // persist subscriber see one update instead of six.
        const patch = {
          categories: nextCategories,
          dashboard,
          bootstrapped: true,
          lastSyncedAt: now.toISOString(),
          progressLogs,
        };

        // Anything that changes the goals is a day the user moved something,
        // which is what keeps the streak alive. Loads pass `silent`.
        if (!silent) {
          const key = dayKey(now);
          const prev = s.activityDays || {};
          if (!prev[key]) {
            patch.activityDays = { ...prev, [key]: true };
            if (!s.isGuest && s.user) scheduleActivitySync();
          }
        }

        if (op) {
          patch.pendingMutations = [
            ...s.pendingMutations,
            { id: uid(), timestamp: Date.now(), op, args },
          ];
        }

        if (!s.viewingHistory) {
          const key = monthKeyOf(now);
          if (key) {
            const data = deepClone(nextCategories);
            patch.monthlySnapshots = { ...s.monthlySnapshots, [key]: data };
            if (!s.isGuest) queueSnapshotSave(key, data);
          }
        }

        set(patch);

        // Only flush when there is actually a token: an offline-but-signed-in
        // session would otherwise hit 401 and scream "Session expired" while
        // the server is merely unreachable. The queue stays put and flushes on
        // reconnect.
        if (op && !get().isGuest && getAccessToken()) get().flush();
        return nextCategories;
      },

      // Record today's real execution + results scores into the daily log so
      // the chart shows true day-by-day stats (each day frozen at what it was).
      recordDailyLog: (categories, dashboard) => {
        const now = new Date();
        const y = now.getFullYear();
        const m = now.getMonth() + 1;
        const d = now.getDate();
        const resultsScore = Math.round(aggregateResultsPct(categories || get().categories) * 10) / 10;
        const qualityScore = dashboard?.stats?.qualityPercent ?? get().dashboard?.stats?.qualityPercent ?? 0;
        const daysInMonth = dashboard?.meta?.daysInMonth
          ?? get().dashboard?.meta?.daysInMonth
          ?? 30;
        const challenge = dashboard?.stats?.challenge ?? get().dashboard?.stats?.challenge ?? null;
        const expectedPercent =
          dashboard?.stats?.expectedPercent ?? get().dashboard?.stats?.expectedPercent ?? 0;
        const expectedScore = challenge
          ? Math.round(expectedPercent * 10) / 10
          : Math.round(((d / daysInMonth) * 100) * 10) / 10;
        const logs = (get().progressLogs || []).filter(
          (l) => !(l.year === y && l.month === m && l.dayOfMonth === d)
        );
        set({
          progressLogs: [
            ...logs,
            { year: y, month: m, dayOfMonth: d, qualityScore, expectedScore, resultsScore },
          ],
        });
      },

      // Make sure today is represented in the daily log. It only EVER inserts
      // or refreshes TODAY's entry — every older day is left untouched, so a
      // day's score freezes at whatever it was before 00:00.
      ensureDailyLog: (categories = get().categories, dashboard = get().dashboard) => {
        const now = new Date();
        const y = now.getFullYear();
        const m = now.getMonth() + 1;
        const d = now.getDate();
        const logs = get().progressLogs || [];
        if (logs.some((l) => l.year === y && l.month === m && l.dayOfMonth === d)) return;
        const resultsScore = Math.round(aggregateResultsPct(categories) * 10) / 10;
        const qualityScore = dashboard?.stats?.qualityPercent ?? 0;
        const daysInMonth = dashboard?.meta?.daysInMonth ?? 30;
        const expectedScore = dashboard?.stats?.challenge
          ? Math.round(dashboard.stats.expectedPercent * 10) / 10
          : Math.round(((d / daysInMonth) * 100) * 10) / 10;
        set({
          progressLogs: [
            ...logs,
            { year: y, month: m, dayOfMonth: d, qualityScore, expectedScore, resultsScore },
          ],
        });
      },

      // ── Optimistic + queue mutation ─────────────────────
      enqueue: (entry) => {
        set((s) => ({
          pendingMutations: [...s.pendingMutations, { id: uid(), timestamp: Date.now(), ...entry }],
        }));
        // Only flush when there is actually a token: an offline-but-signed-in
        // session would otherwise hit 401 and scream "Session expired" while
        // the server is merely unreachable. The queue stays put and flushes on
        // reconnect.
        if (!get().isGuest && getAccessToken()) get().flush();
      },

      // Actually run the queued mutations. This used to just empty the queue —
      // a leftover from the frontend-only build — so every edit looked like it
      // saved and then came back from the server at its old value on the next
      // load. Now each entry's `op` is really executed, and failures are
      // classified instead of stopping the whole burst:
      //   - 401/403: the access token expired mid-session (15 min TTL). Mint a
      //     fresh one from the refresh token and retry the same op; the queue
      //     used to wedge here and wait for a manual reload.
      //   - other 4xx: the server owns the truth (row deleted elsewhere,
      //     business rule rejected it). Drop the op and keep going so one dead
      //     head can't stall the other nine taps.
      //   - network/5xx: transient. Rotate the op to the back and drain the
      //     rest; it gets another chance on the next flush instead of blocking
      //     everything behind it forever.
      //
      // The queue is drained from the head rather than from a snapshot taken
      // before the loop. A snapshot missed anything queued while an execute was
      // in flight: flush was already running, so the new entry's own flush call
      // returned early, and nothing ever came back for it. Dragging two rows in
      // quick succession is enough to hit that, and the second move was lost.
      flush: async () => {
        if (get().flushing) return;
        set({ flushing: true });
        let reauthed = false;
        let passes = 0;
        try {
          for (;;) {
            if (++passes > 200) {
              // A companion bug used to make this loop spin forever (calling a
              // promise as if it were a function). Cap the pass count so a
              // regression can never wedge the whole tab again.
              break;
            }
            const next = get().pendingMutations[0];
            if (!next) break;
            const drop = () => set((s) => ({ pendingMutations: s.pendingMutations.filter((x) => x.id !== next.id) }));
            // mutationCall INVOKES the api method and returns its promise;
            // legacy queued entries carry their own `execute` function. Accept
            // either shape instead of assuming one.
            const dispatched = mutationCall(next.op, next.args);
            const call =
              typeof dispatched === "function"
                ? dispatched
                : dispatched && typeof dispatched.then === "function"
                  ? () => dispatched
                  : typeof next.execute === "function"
                    ? next.execute
                    : null;
            if (!call) { drop(); continue; }
            try {
              await call();
              // Only drop the ones that actually made it.
              drop();
            } catch (err) {
              const status = err?.status;
              if (status === 401 || status === 403) {
                // Minted at most once per pass: a second 401 right after a
                // fresh token means the row itself is gone, not the session.
                if (reauthed) {
                  break;
                }
                try {
                  const { accessToken, refreshToken } = await api.refresh(readRefreshToken());
                  setAccessToken(accessToken);
                  saveRefreshToken(refreshToken);
                  reauthed = true;
                  set({ error: null });
                  continue; // retry the same op with the fresh token
                } catch (reauthErr) {
                  if (reauthErr?.status === 401 || reauthErr?.status === 403) {
                    clearRefreshToken();
                    set({ isServerBacked: false, error: "Session expired. Log in again to save changes." });
                  }
                  break;
                }
              }
              // A definitive rejection is the server saying "that row is gone
              // or that edit is invalid" — no retry will fix it. Dropping it
              // keeps the burst alive; the server state is the truth here.
              if (typeof status === "number" && status < 500 && status !== 429) { drop(); continue; }
              // Offline or a transient 5xx should not lose data, but it must
              // not spin the loop either. Park the failed head at the back,
              // drain the edits behind it, and let a later flush (or the next
              // edit, or a reconnect) give it another pass.
              const rest = get().pendingMutations.filter((x) => x.id !== next.id);
              if (rest.length === 0) break;
              set({ pendingMutations: [...rest, next] });
            }
          }
        } finally {
          set({ flushing: false });
        }
      },

      retryAll: () => get().flush(),

      // ── UI edit mode ─────────────────────────────────────
      // Off: cards are clean — check-in + minus only.
      // On: reveals create/delete/edit controls everywhere.
      toggleEditMode: () => set((s) => ({ editMode: !s.editMode })),

      // ── Dialogs ───────────────────────────────────────────
      // One dialog at a time, app-wide. A new one replaces whatever was open.
      openDialog: (dialog) => set({ dialog: dialog || null }),
      closeDialog: () => set({ dialog: null }),

      // ── Onboarding ────────────────────────────────────────
      setOnboarding: (patch) =>
        set((s) => ({ onboarding: { ...s.onboarding, ...(typeof patch === "function" ? patch(s.onboarding) : patch) } })),

      // ── Account settings ──────────────────────────────────
      // Saved instantly. The account-level ones are mirrored to the server so
      // they follow the member to another device.
      setSettings: (patch) => {
        const next = { ...get().settings, ...(typeof patch === "function" ? patch(get().settings) : patch) };
        set({ settings: next });
        const user = get().user;
        if (get().isGuest || !user?.email) return next;
        api
          .saveSettings({ hideFromLeaderboard: next.hideFromLeaderboard, settings: next })
          .catch(() => {
            /* the toggle stays saved on the device; the server copy syncs later */
          });
        return next;
      },

      setTourSeen: (seen = true) => set({ tourSeen: seen }),

      // ── Streak bookkeeping ────────────────────────────────
      // A day counts once, and the account copy is pushed with a short debounce
      // so a burst of taps is one request, not eight.
      markActivity: () => {
        const key = dayKey(new Date());
        const prev = get().activityDays || {};
        if (prev[key]) return;
        set({ activityDays: { ...prev, [key]: true } });
        if (get().isGuest || !get().user) return;
        scheduleActivitySync();
      },

      flushActivity: () => {
        if (get().isGuest || !get().user) return;
        const days = Object.keys(get().activityDays || {})
          .filter((k) => get().activityDays[k])
          .sort()
          .slice(-120);
        api.saveSettings({ activity: days }).catch(() => {
          /* the local streak is still right; the server copy catches up later */
        });
      },

      // Pull the account's preferences and merged activity on sign-in.
      syncSettingsFromServer: async () => {
        if (get().isGuest || !get().user) return;
        try {
          const res = await api.getSettings();
          const remote = res?.settings || {};
          const merged = { ...(get().activityDays || {}) };
          for (const d of remote.activity || []) merged[d] = true;
          set({
            activityDays: merged,
            settings: { ...get().settings, ...(remote.prefs || {}) },
          });
        } catch {
          /* offline — the device's own copy is enough for now */
        }
      },

      // Delete the account for good: the server wipes it, the local blob goes
      // with it, and the app returns to the landing page.
      deleteAccount: async () => {
        const user = get().user;
        if (user?.email && !get().isGuest) {
          await api.deleteAccount();
        }
        try {
          localStorage.removeItem(scopeKey("paceline-guest-v2", user?.email));
          localStorage.removeItem(scopeKey("paceline-refresh-token", user?.email));
        } catch {
          /* storage unavailable */
        }
        // Forget the local profile too: otherwise the deleted email stays in
        // the offline account list and "logs in" with a month of ghost goals.
        if (user?.email) {
          const map = readProfiles();
          if (map[user.email]) {
            delete map[user.email];
            writeProfiles(map);
          }
        }
        // Back to the guest namespace so later writes cannot land in the blob
        // that belonged to the deleted account.
        cancelSnapshotSaves();
        setIdentityScope(null);
        setAccessToken(null);
        clearRefreshToken();
        set({
          user: null,
          isGuest: true,
          isServerBacked: false,
          sessionStarted: false,
          dialog: null,
          settings: defaultSettings(),
          onboarding: defaultOnboarding(),
          tourSeen: false,
          categories: seedClone(),
        });
        if (typeof window !== "undefined") window.location.hash = "/";
        return true;
      },

      // ── Undo ────────────────────────────────────────────
      undo: () => {
        const { undoStack, categories } = get();
        if (undoStack.length === 0) return false;
        const previous = undoStack[undoStack.length - 1];
        set((s) => ({
          undoStack: s.undoStack.slice(0, -1),
          categories: previous,
          undoPrev: categories,
        }));
        const dashboard = calculateDashboardState(previous, new Date(), get().monthOffset);
        set({ dashboard, bootstrapped: true });
        return true;
      },

      redo: () => {
        const { undoPrev } = get();
        if (!undoPrev) return false;
        set({ categories: undoPrev, undoPrev: undefined });
        const dashboard = calculateDashboardState(undoPrev, new Date(), get().monthOffset);
        set({ dashboard, bootstrapped: true });
        return true;
      },

      // ── CRUD actions (operate on categories, sync if authed) ──
      updateAction: (catId, idx, field, value) => {
        const cats = get().categories;
        const next = replaceCategory(cats, catId, (cat) => {
          const action = cat.actions[idx];
          if (action) action[field] = field === "current" ? Number(value) : value;
          return cat;
        });
        if (next === cats) return;
        const action = cats.find((c) => c.id === catId)?.actions?.[idx];
        const serverId = action && !String(action.id || "").startsWith("tmp-") ? action.id : null;
        const newValue = next.find((c) => c.id === catId)?.actions?.[idx]?.[field];
        get().commit(next, {
          op: serverId ? "action/update" : null,
          args: serverId
            ? {
                id: serverId,
                body: {
                  [field]: newValue,
                  ...(field === "weight" ? { autoNormalize: true } : {}),
                  // A deliberate edit that puts a monthly counter back to 0 is
                  // legitimate; the server rejects a bare 0 so a buggy client
                  // cannot wipe a month, and this is the client asking for it.
                  ...(field === "current" ? { allowZeroed: true } : {}),
                },
              }
            : null,
        });
      },

      incrementAction: (catId, idx, amount) => {
        const action = get().categories.find((c) => c.id === catId)?.actions?.[idx];
        if (!action) return;
        const step = amount ?? action.incrementBy ?? 1;
        const safeTarget = action.target > 0 ? action.target : 1;
        const nextVal = Math.max(0, Math.min(action.current + step, safeTarget));
        const next = replaceCategory(get().categories, catId, (cat) => {
          const a = cat.actions[idx];
          if (a) a.current = nextVal;
          return cat;
        });
        const serverId = action && !String(action.id || "").startsWith("tmp-") ? action.id : null;
        // A daily action's first increment of the day must also stamp its
        // window. Without this, lastResetAt stayed at the previous run's date,
        // so the very next load saw a stale window and reset the edit away —
        // which looked like the first tap of the day was being rejected.
        const patch = { current: nextVal };
        if (action.resetType === "daily") patch.lastResetAt = localMidnightISO(new Date());
        get().commit(next, {
          op: serverId ? "action/update" : null,
          args: serverId ? { id: serverId, body: patch } : null,
        });
      },

      // Reset daily actions whose window has rolled over (client-side, on load).
      // "Today" always means the DEVICE's local calendar day, so the roll-over
      // happens at device midnight 00:00 — never early (e.g. a UTC flip or a
      // device clock shifted by an hour).
      checkDailyResets: () => {
        const today = new Date();
        const todayKey = paddedDayKey(today);
        const sameDay = (d) => d && localDayKey(d) === localDayKey(today);

        // Day rollover: archive the finished day's checklist under its own
        // "YYYY-MM-DD" history key BEFORE the daily reset empties it.
        const prevKey = get().lastDayKey;
        if (prevKey && prevKey !== todayKey && !get().dailySnapshots[prevKey]) {
          set((st) => ({
            dailySnapshots: { ...st.dailySnapshots, [prevKey]: deepClone(get().categories) },
          }));
        }
        set({ lastDayKey: todayKey });

        const resets = [];
        const anyDaily = get().categories.some(
          (c) => !c.isRewards && (c.actions || []).some((a) => a.resetType === "daily")
        );
        if (!anyDaily) return;
        const next = get().categories.map((cat) => {
          if (cat.isRewards || !cat.actions) return cat;
          const actions = cat.actions.map((a) => {
            if (a.resetType !== "daily" || a.current === 0) return a;
            const last = a.lastResetAt ? new Date(a.lastResetAt) : null;
            if (last && sameDay(last)) return a;
            resets.push({ id: a.id, server: !String(a.id || "").startsWith("tmp-") });
            return { ...a, current: 0, lastResetAt: localMidnightISO(today) };
          });
          return { ...cat, actions };
        });
        if (resets.length === 0) return;
        get().commit(next);
        for (const r of resets) {
          if (!r.server) continue;
          get().enqueue({ op: "action/update", args: { id: r.id, body: { current: 0, lastResetAt: localMidnightISO(today) } } });
        }
      },

      // Month rollover (client-side, on load like the daily one). When the
      // device's local calendar crosses into a new month, the finished month is
      // archived to history and the new live month starts at zero: every task,
      // result and reward claim resets, but the goals structure carries over.
      // "Today" is the DEVICE's month, so this never fires early on a UTC flip.
      checkMonthRollover: (opts = {}) => {
        const s = get();
        const currentKey = localMonthKey();

        const liveSrc = s.liveCategories || s.categories;
        const hasProgress = (liveSrc || []).some(
          (c) =>
            (c.actions || []).some((a) => a.current > 0) ||
            (c.results || []).some((r) => r.current > 0) ||
            (c.rewards || []).some((r) => r.claimed)
        );

        // Which month does the live data belong to? Normally the recorded
        // lastMonthKey, but when there is none — the first run after this
        // shipped, or a fresh login where bootstrap() already stamped the
        // current month before any account data had loaded — infer it from the
        // newest month with recorded days. The live month's own snapshot is
        // written on every edit, so only the log history can answer this.
        let prevKey = opts.ignoreStored ? null : s.lastMonthKey;
        if (!prevKey) {
          const logMonths = [];
          for (const l of s.progressLogs || []) {
            if (l?.year && l?.month) {
              logMonths.push(`${l.year}-${String(l.month).padStart(2, "0")}`);
            }
          }
          logMonths.sort();
          const latest = logMonths.length ? logMonths[logMonths.length - 1] : null;
          // Only roll over when there is progress to clear and the newest
          // recorded day belongs to an earlier month. Requiring progress means
          // a second pass over an already-zeroed month is a no-op, so a reload
          // can never overwrite the finished month's archive with blank data.
          prevKey = hasProgress && latest && latest < currentKey ? latest : currentKey;
        }

        if (!prevKey || prevKey >= currentKey) {
          if (s.lastMonthKey !== currentKey) set({ lastMonthKey: currentKey });
          return;
        }

        // A server-backed month must reset atomically. The per-row queue used to
        // stop at the first rejected row and leave the rest of the month sitting
        // at last month's numbers, so the server archives, clears and re-snapshots
        // the whole month in one transaction and hands back the fresh one.
        if (get().isServerBacked) {
          // Claim the month now so a reload mid-request cannot start a second
          // pass; put it back on failure so the rollover retries on next load.
          set({ lastMonthKey: currentKey });
          get().persistLocalProfile();
          api
            .rollover(prevKey, currentKey)
            .then((serverDashboard) => {
              const categories = normalizeResetTypes(
                ensureRewardTiers(deepClone(serverDashboard.categories || []))
              );
              setChallengeWindow(serverDashboard?.stats?.challenge || null);
              const dashboard = calculateDashboardState(categories, new Date(), 0);
              set({
                categories,
                monthlySnapshots: { ...get().monthlySnapshots, [currentKey]: deepClone(categories) },
                liveCategories: null,
                viewingHistory: false,
                selectedMonth: currentKey,
                monthOffset: 0,
                lastMonthKey: currentKey,
                dashboard,
                bootstrapped: true,
                lastSyncedAt: new Date().toISOString(),
              });
              get().persistLocalProfile();
              get().derive();
              // Correct today's log, which was written against the un-cleared
              // month before this resolved.
              get().ensureDailyLog(categories, dashboard);
            })
            .catch(() => {
              set({ lastMonthKey: prevKey });
              get().persistLocalProfile();
            });
          return;
        }

        // Guest/local month: reset in place from the same goals.
        const live = deepClone(s.liveCategories || s.categories);
        const next = live.map((cat) => ({
          ...cat,
          expanded: true,
          actions: (cat.actions || []).map((a) =>
            a.current ? { ...a, current: 0, lastResetAt: localMidnightISO(new Date()) } : a
          ),
          results: (cat.results || []).map((r) => (r.current ? { ...r, current: 0 } : r)),
          rewards: (cat.rewards || []).map((r) =>
            r.claimed ? { ...r, claimed: false, claimedAt: null } : r
          ),
        }));

        set((st) => ({
          monthlySnapshots: {
            ...st.monthlySnapshots,
            [prevKey]: deepClone(live),
            [currentKey]: deepClone(next),
          },
          categories: next,
          liveCategories: null,
          viewingHistory: false,
          selectedMonth: currentKey,
          lastMonthKey: currentKey,
          monthOffset: 0,
        }));
        const dashboard = calculateDashboardState(next, new Date(), 0);
        set({ dashboard, bootstrapped: true, lastSyncedAt: new Date().toISOString() });
        get().persistLocalProfile();
      },

      updateResult: (catId, idx, field, value) => {
        const cats = get().categories;
        const next = replaceCategory(cats, catId, (cat) => {
          const result = cat.results[idx];
          if (result) result[field] = field === "current" ? Number(value) : value;
          return cat;
        });
        if (next === cats) return;
        const result = cats.find((c) => c.id === catId)?.results?.[idx];
        const serverId = result && !String(result.id || "").startsWith("tmp-") ? result.id : null;
        const newValue = next.find((c) => c.id === catId)?.results?.[idx]?.[field];
        const body = { [field]: newValue };
        // resultType ("check"/"count") has no server column; the check state is
        // persisted through `invert`, which the UI already reads as its alias.
        // Without this the toggle reverted on the next load.
        if (field === "resultType") body.invert = newValue === "check";
        get().commit(next, {
          op: serverId ? "result/update" : null,
          args: serverId ? { id: serverId, body } : null,
        });
      },

      incrementResult: (catId, idx, amount) => {
        const result = get().categories.find((c) => c.id === catId)?.results?.[idx];
        if (!result) return;
        const step = amount ?? result.incrementBy ?? 1;
        const safeTarget = result && result.target > 0 ? result.target : 1;
        const nextVal = result.invert
          ? Math.max(0, result.current + step)
          : Math.max(0, Math.min(result.current + step, safeTarget));
        const next = replaceCategory(get().categories, catId, (cat) => {
          const r = cat.results[idx];
          if (r) r.current = nextVal;
          return cat;
        });
        const serverId = result && !String(result.id || "").startsWith("tmp-") ? result.id : null;
        get().commit(next, {
          op: serverId ? "result/update" : null,
          args: serverId ? { id: serverId, body: { current: nextVal } } : null,
        });
      },

      addAction: (catId, data) => {
        const cats = get().categories;
        const actionId = uid();
        // Leaving the weight or target blank sends NaN (parseInt/parseFloat of
        // an empty string). NaN survives `?? 50`, feeds the weight sums as a
        // falsy 0, and the action silently stops counting — or, with a NaN
        // target, never completes. Fall back to a real weight and target here.
        const weight = Number.isFinite(data.weight) ? data.weight : 50;
        const target = Number.isFinite(data.target) && data.target > 0 ? data.target : 1;
        const next = replaceCategory(cats, catId, (cat) => {
          cat.actions.push({ id: actionId, label: data.label, weight, current: 0, target, unit: data.unit || "", incrementBy: data.incrementBy ?? 1, resetType: data.resetType ?? "monthly", actionType: data.actionType || (data.unit ? "amount" : "count") });
          return cat;
        });
        if (next === cats) return;
        get().commit(next, {
          op: "action/create",
          args: {
            catId,
            body: {
              id: actionId,
              label: data.label,
              weight,
              target,
              unit: data.unit,
              incrementBy: data.incrementBy ?? 1,
              resetType: data.resetType ?? "monthly",
              actionType: data.actionType || (data.unit ? "amount" : "count"),
              autoNormalize: true,
            },
          },
        });
      },

      deleteAction: (catId, idx) => {
        const cats = get().categories;
        const action = cats.find((c) => c.id === catId)?.actions?.[idx];
        if (!action) return;
        const next = replaceCategory(cats, catId, (cat) => {
          cat.actions.splice(idx, 1);
          return cat;
        });
        const serverId = !String(action.id || "").startsWith("tmp-") ? action.id : null;
        get().commit(next, {
          op: serverId ? "action/delete" : null,
          args: serverId ? { id: serverId } : null,
        });
      },

      addResult: (catId, data) => {
        const cats = get().categories;
        const resultId = uid();
        const invert = (data.resultType || "count") === "check";
        // Same NaN trap as addAction: a blank weight or target must not reach
        // the weight sums or the aggregate (a 0-weight or 0-target result is
        // silently invisible, so the results line stayed pinned at 0 no matter
        // how much progress the user made).
        const weight = Number.isFinite(data.weight) ? data.weight : 50;
        const target = Number.isFinite(data.target) && data.target > 0 ? data.target : 1;
        const next = replaceCategory(cats, catId, (cat) => {
          cat.results.push({ id: resultId, label: data.label, current: 0, target, unit: data.unit || "", resultType: data.resultType || "count", invert, isBadge: !!data.isBadge, incrementBy: data.incrementBy ?? 1, weight });
          return cat;
        });
        if (next === cats) return;
        get().commit(next, {
          op: "result/create",
          args: {
            catId,
            // weight/invert/isBadge were missing here, so a result created with
            // a weight or as a check/badge fell back to the server defaults on
            // the next load.
            body: { id: resultId, label: data.label, target, unit: data.unit, weight, invert, isBadge: !!data.isBadge },
          },
        });
      },

      deleteResult: (catId, idx) => {
        const cats = get().categories;
        const result = cats.find((c) => c.id === catId)?.results?.[idx];
        if (!result) return;
        const next = replaceCategory(cats, catId, (cat) => {
          cat.results.splice(idx, 1);
          return cat;
        });
        const serverId = !String(result.id || "").startsWith("tmp-") ? result.id : null;
        get().commit(next, {
          op: serverId ? "result/delete" : null,
          args: serverId ? { id: serverId } : null,
        });
      },

      addCategory: (data) => {
        const cats = get().categories;
        const cat = { id: uid(), name: data.name, dotColor: data.dotColor, expanded: true, isRewards: false, actions: [], results: [], rewards: [] };
        const next = [...cats, cat];
        get().commit(next, {
          op: "category/create",
          args: { body: { id: cat.id, name: cat.name, dotColor: cat.dotColor } },
        });
      },

      updateCategory: (catId, data) => {
        const cats = get().categories;
        const next = replaceCategory(cats, catId, (cat) => {
          Object.assign(cat, data);
          return cat;
        });
        const cat = cats.find((c) => c.id === catId);
        if (!cat) return;
        const serverId = !String(cat.id || "").startsWith("tmp-") ? cat.id : null;
        get().commit(next, {
          op: serverId ? "category/update" : null,
          args: serverId ? { id: serverId, body: data } : null,
        });
      },

      toggleExpanded: (catId) => {
        set((s) => ({
          categories: s.categories.map((c) =>
            c.id === catId ? { ...c, expanded: !c.expanded } : c
          ),
        }));
      },

      deleteCategory: (catId) => {
        const cats = get().categories;
        const cat = cats.find((c) => c.id === catId);
        if (!cat) return;
        const serverId = !String(cat.id || "").startsWith("tmp-") ? cat.id : null;
        const next = cats.filter((c) => c.id !== catId);
        get().commit(next, {
          op: serverId ? "category/delete" : null,
          args: serverId ? { id: serverId } : null,
        });
      },

      claimReward: (rewardId) => {
        const cats = get().categories;
        let rewardCatId = null;
        for (const cat of cats) {
          const r = (cat.rewards || []).find((x) => x.id === rewardId);
          if (r) {
            if (r.claimed || r.unlocked === false) return; // not eligible locally
            rewardCatId = cat.id;
            break;
          }
        }
        if (!rewardCatId) return;
        const next = replaceCategory(cats, rewardCatId, (cat) => {
          for (const r of cat.rewards || []) if (r.id === rewardId) r.claimed = true;
          return cat;
        });
        const serverId = !String(rewardId || "").startsWith("tmp-") ? rewardId : null;
        get().commit(next, {
          op: serverId ? "reward/claim" : null,
          args: serverId ? { id: serverId } : null,
        });
      },

      unclaimReward: (rewardId) => {
        const cats = get().categories;
        let rewardCatId = null;
        for (const cat of cats) {
          const r = (cat.rewards || []).find((x) => x.id === rewardId);
          if (r) { rewardCatId = cat.id; break; }
        }
        if (!rewardCatId) return;
        const next = replaceCategory(cats, rewardCatId, (cat) => {
          for (const r of cat.rewards || []) if (r.id === rewardId) r.claimed = false;
          return cat;
        });
        get().commit(next); // client-only reset; no server unclaim endpoint
      },

      addReward: (catId, data) => {
        const cats = get().categories;
        const rewardId = uid();
        const next = replaceCategory(cats, catId, (cat) => {
          cat.rewards.push({
            id: rewardId,
            name: data.name,
            cost: data.cost,
            threshold: data.cost,
            price: data.price ?? null,
            thresholdType: data.thresholdType || "score",
            period: data.period || "monthly",
            linkedActionId: data.linkedActionId || null,
            linkedResultId: data.linkedResultId || null,
            linkedPercent: data.linkedPercent ?? null,
            claimed: false,
          });
          return cat;
        });
        if (next === cats) return;
        get().commit(next, {
          op: "reward/create",
          args: { catId, body: { ...data, id: rewardId } },
        });
      },

      updateReward: (catId, rewardId, data) => {
        const cats = get().categories;
        const next = replaceCategory(cats, catId, (cat) => {
          for (const r of cat.rewards || []) {
            if (r.id === rewardId) Object.assign(r, data);
          }
          return cat;
        });
        if (next === cats) return;
        const serverId = !String(rewardId || "").startsWith("tmp-") ? rewardId : null;
        get().commit(next, {
          op: serverId ? "reward/update" : null,
          args: serverId ? { id: serverId, body: data } : null,
        });
      },

      deleteReward: (catId, rewardId) => {
        const cats = get().categories;
        const next = replaceCategory(cats, catId, (cat) => {
          cat.rewards = (cat.rewards || []).filter((r) => r.id !== rewardId);
          return cat;
        });
        if (next === cats) return;
        const serverId = !String(rewardId || "").startsWith("tmp-") ? rewardId : null;
        get().commit(next, {
          op: serverId ? "reward/delete" : null,
          args: serverId ? { id: serverId } : null,
        });
      },

      moveCategory: (fromIndex, toIndex) => {
        const cats = [...get().categories];
        if (fromIndex < 0 || fromIndex >= cats.length || toIndex < 0 || toIndex >= cats.length) return;
        const [moved] = cats.splice(fromIndex, 1);
        cats.splice(toIndex, 0, moved);
        const ids = cats.filter((c) => !String(c.id || "").startsWith("tmp-")).map((c) => c.id);
        get().commit(cats, get().isGuest
          ? {}
          : { op: "category/reorder", args: { ids } });
      },

      // Drag-reorder the tasks inside one category. Mirrors moveCategory: the
      // local array moves immediately, then the new order is written as a single
      // call so a reload cannot land on a half-applied order. sortOrder is kept
      // in step locally too, because the category payload is the only place the
      // client learns an action's position.
      moveAction: (categoryId, fromIndex, toIndex) => {
        const cat = get().categories.find((c) => c.id === categoryId);
        if (!cat) return;
        const items = [...(cat.actions || [])];
        if (fromIndex < 0 || fromIndex >= items.length || toIndex < 0 || toIndex >= items.length) return;
        const [moved] = items.splice(fromIndex, 1);
        items.splice(toIndex, 0, moved);
        const numbered = items.map((a, i) => ({ ...a, sortOrder: i }));
        const ids = numbered.filter((a) => !String(a.id || "").startsWith("tmp-")).map((a) => a.id);
        get().commit(
          get().categories.map((c) => (c.id === categoryId ? { ...c, actions: numbered } : c)),
          get().isGuest
            ? {}
            : { op: "action/reorder", args: { catId: categoryId, ids } },
        );
      },

      moveResult: (categoryId, fromIndex, toIndex) => {
        const cat = get().categories.find((c) => c.id === categoryId);
        if (!cat) return;
        const items = [...(cat.results || [])];
        if (fromIndex < 0 || fromIndex >= items.length || toIndex < 0 || toIndex >= items.length) return;
        const [moved] = items.splice(fromIndex, 1);
        items.splice(toIndex, 0, moved);
        const numbered = items.map((r, i) => ({ ...r, sortOrder: i }));
        const ids = numbered.filter((r) => !String(r.id || "").startsWith("tmp-")).map((r) => r.id);
        get().commit(
          get().categories.map((c) => (c.id === categoryId ? { ...c, results: numbered } : c)),
          get().isGuest
            ? {}
            : { op: "result/reorder", args: { catId: categoryId, ids } },
        );
      },

      // Move a goal to a different category. The row keeps its id so its logged
      // progress travels with it rather than restarting at zero.
      moveGoalToCategory: (kind, fromCatId, index, toCatId) => {
        const cats = get().categories;
        const source = cats.find((c) => c.id === fromCatId);
        const target = cats.find((c) => c.id === toCatId);
        if (!source || !target || fromCatId === toCatId) return;
        const listKey = kind === "action" ? "actions" : "results";
        const item = source[listKey]?.[index];
        if (!item) return;

        const next = cats.map((c) => {
          if (c.id === fromCatId) return { ...c, [listKey]: (c[listKey] || []).filter((_, i) => i !== index) };
          if (c.id === toCatId) return { ...c, [listKey]: [...(c[listKey] || []), item] };
          return c;
        });

        const serverId = !String(item.id || "").startsWith("tmp-") ? item.id : null;
        get().commit(
          next,
          serverId
            ? {
                op: kind === "action" ? "action/update" : "result/update",
                args: { id: serverId, body: { categoryId: toCatId } },
              }
            : {},
        );
      },

      // Zero only what a reset is actually allowed to zero. A monthly counter
      // is the user's month-to-date progress and must survive a stray reset,
      // so this respects each action's own resetType instead of flattening
      // everything the way it used to.
      resetAll: () => {
        get().pushUndo();
        const resets = [];
        const reset = get().categories.map((cat) => ({
          ...cat,
          actions: (cat.actions || []).map((a) => {
            if (a.current === 0) return a;
            if (a.resetType && a.resetType !== "monthly" && a.resetType !== "none") {
              resets.push({ id: a.id, server: !String(a.id || "").startsWith("tmp-") });
              return { ...a, current: 0 };
            }
            return a;
          }),
          results: (cat.results || []).map((r) => ({ ...r, current: 0 })),
          rewards: (cat.rewards || []).map((r) => ({ ...r, claimed: false })),
        }));
        set({ categories: reset });
        get().derive();
        for (const r of resets) {
          if (!r.server) continue;
          get().enqueue({ op: "action/update", args: { id: r.id, body: { current: 0, allowZeroed: true } } });
        }
      },

      // Copy the month before the one currently selected into the selected
      // month, with all progress (current) reset to 0 for a fresh start.
      // Works when viewing any month (live or past). Returns true when
      // something was copied, false when there is nothing to copy.
      copyLastMonth: async () => {
        const s = get();
        const targetKey = s.selectedMonth || monthKeyOf();
        const liveKey = monthKeyOf();
        const srcKey = prevMonthKey(targetKey);

        // Source is ONLY the actual month before the target. If that month has no
        // saved snapshot, there is nothing to copy — surface that to the user
        // rather than silently substituting the live/current goals.
        let source = null;
        if (srcKey) {
          source = s.monthlySnapshots[srcKey];
          if (!source && !get().isGuest && (s.serverSnapshotMonths || []).includes(srcKey)) {
            try {
              const { data } = await api.snapshot(srcKey);
              source = data;
            } catch {
              source = null;
            }
          }
        }

        if (!Array.isArray(source) || source.length === 0) return false;

        // This is the dangerous one: it zeroes every action in the target
        // month. Copying into a PAST month is safe history work, but copying
        // into the live month mid-progress would wipe the current month, which
        // is exactly what happened. Refuse rather than destroy, and let the
        // caller show the reason.
        if (targetKey === liveKey) {
          const liveProgress = get().categories.some((c) =>
            (c.actions || []).some((a) => a.current > 0) ||
            (c.results || []).some((r) => r.current > 0)
          );
          if (liveProgress) {
            set({ error: "This month already has progress. Reset it from that month's view instead." });
            return false;
          }
        }

        // Clone the structure but reset progress for a fresh month.
        const copied = ensureRewardTiers(deepClone(source).map((cat) => ({
          ...cat,
          expanded: true,
          actions: (cat.actions || []).map((a) => ({ ...a, current: 0 })),
          results: (cat.results || []).map((r) => ({ ...r, current: 0 })),
          rewards: (cat.rewards || []).map((r) => ({ ...r, claimed: false })),
        })));

        // Write into the selected month, staying on it (a past month keeps
        // history/viewing state, the live month returns to live editing).
        set((st) => ({
          categories: copied,
          viewingHistory: targetKey !== liveKey,
          selectedMonth: targetKey,
          monthlySnapshots: { ...st.monthlySnapshots, [targetKey]: deepClone(copied) },
        }));
        const dashboard = calculateDashboardState(copied, dateOfMonthKey(targetKey), 0);
        set({ dashboard, bootstrapped: true, lastSyncedAt: new Date().toISOString() });
        get().pushUndo();

        if (!get().isGuest) {
          api.saveSnapshot(targetKey, deepClone(copied)).catch(() => {});
          await get().syncToAccount();
        }
        return true;
      },

      // Remove every category/goal/task from the month currently on screen
      // (the selected month — whether that's the live month or a past one).
      emptyMonth: () => {
        get().pushUndo();
        const targetKey = get().selectedMonth || monthKeyOf();
        const liveKey = monthKeyOf();
        const isLive = targetKey === liveKey;
        set((st) => ({
          categories: [],
          selectedMonth: targetKey,
          viewingHistory: isLive ? false : st.viewingHistory,
          liveCategories: isLive ? null : st.liveCategories,
          monthOffset: isLive ? 0 : st.monthOffset,
          monthlySnapshots: { ...st.monthlySnapshots, [targetKey]: [] },
        }));
        const dashboard = calculateDashboardState([], dateOfMonthKey(targetKey), 0);
        set({ dashboard, bootstrapped: true, lastSyncedAt: new Date().toISOString() });
        if (!get().isGuest) {
          api.saveSnapshot(targetKey, []).catch(() => {});
        }
        if (isLive) get().captureSnapshot();
      },
    }),
    {
        // Namespaced per identity. Without this every account on the device
        // shared one blob, which is how a brand new user could see the previous
        // user's chart, snapshots and daily history.
        storage: createJSONStorage(() => debouncedIdentityStorage),
        name: GUEST_KEY,
        partialize: (s) => {
          // Write the blob into the namespace the state actually belongs to.
          // The scope used to be switched by a separate subscriber that ran
          // AFTER this write, so the first write under a new identity landed in
          // the previous identity's slot — which is how a signed-in account's
          // progress ended up stored under guest.
          setIdentityScope(s.isGuest || !s.user?.email ? null : s.user.email);
          return {
            categories: s.categories,
            progressLogs: s.progressLogs,
            user: s.user,
            isGuest: s.isGuest,
            isServerBacked: s.isServerBacked,
            sessionStarted: s.sessionStarted,
            monthOffset: s.monthOffset,
            selectedMonth: s.selectedMonth,
            viewingHistory: s.viewingHistory,
            liveCategories: s.liveCategories,
            monthlySnapshots: s.monthlySnapshots,
            dailySnapshots: s.dailySnapshots,
            lastDayKey: s.lastDayKey,
            lastMonthKey: s.lastMonthKey,
            demoSeeded: s.demoSeeded,
            pendingMutations: s.pendingMutations,
            onboarding: s.onboarding,
            settings: s.settings,
            tourSeen: s.tourSeen,
            activityDays: s.activityDays,
          };
        },
        onRehydrateStorage: () => (state) => {
          if (!state) return;
          state.boot();
        },
      }
    )
);

// Mirror every categories change into the logged-in user's local profile so
// their stats survive logout and future visits on this device.
useGoalsStore.subscribe((state, prev) => {
  const identity = state.isGuest ? null : state.user?.email || null;
  if (identity !== (prev.isGuest ? null : prev.user?.email || null)) {
    setIdentityScope(identity);
  }
  if (state.categories !== prev.categories && state.user?.email && !state.isGuest) {
    const map = readProfiles();
    const slot = map[state.user.email];
    if (slot) {
      map[state.user.email] = { ...slot, categories: deepClone(state.categories) };
      writeProfiles(map);
    }
  }
});
