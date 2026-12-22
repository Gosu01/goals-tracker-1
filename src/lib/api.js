// The Published bundle used to freeze the API base at build time. Quick-tunnel
// hostnames change on every restart, so after a rotation the site talked to a
// dead URL until a fresh build shipped — and browsers kept the old bundle long
// enough that "offline" stuck around long after the rebuild. The runtime config
// file (public/api-config.json, rewritten by deploy/goals-stack.sh) is now the
// primary source, so every reload and every reconnect re-resolves the current
// tunnel. A network failure also drops the cache so the reconnect loop picks up
// a repointed config instead of retrying a dead host forever.
import { getStoredRefreshToken, setStoredRefreshToken } from "./storageScope";

const BAKED_API_BASE = import.meta.env.VITE_API_URL || "http://localhost:4000/api";

let apiBase = null;
let resolvingBase = null;

async function resolveApiBase() {
  if (apiBase) return apiBase;
  if (import.meta.env.DEV) {
    apiBase = BAKED_API_BASE;
    return apiBase;
  }
  if (resolvingBase) return resolvingBase;
  resolvingBase = (async () => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    try {
      const url = `${location.origin}${import.meta.env.BASE_URL}api-config.json?t=${Date.now()}`;
      const res = await fetch(url, { cache: "no-store", signal: ctrl.signal });
      if (res.ok) {
        const cfg = await res.json();
        const base = cfg?.apiBase;
        if (typeof base === "string" && base) {
          apiBase = base.replace(/\/+$/, "");
          return apiBase;
        }
      }
    } catch {
      // config unreachable (e.g. served under a different origin); fall back
    } finally {
      clearTimeout(timer);
    }
    apiBase = BAKED_API_BASE;
    return apiBase;
  })();
  return resolvingBase;
}

// A request that dies on the network must not leave the next retry pinned to
// the same base. The tunnel may have been repointed; drop the cache so the
// reconnect loop re-reads api-config.json.
export function resetApiBase() {
  apiBase = null;
  resolvingBase = null;
}

let accessToken = null;

export function setAccessToken(token) {
  accessToken = token;
}

export function getAccessToken() {
  return accessToken;
}

// The access token has a 15-minute TTL, but the dashboard's store only refreshes
// it when a queued dashboard mutation flushes. Any other caller that talks to
// the API directly — the checklist (saveNotes) and the timer (savePomodoro) both
// do, swallowing errors with .catch(() => {}) — would keep using a dead token:
// the write silently failed, and the next reload's GET returned the account's old
// data over the top of the local edit, so it looked "never saved". Refresh here,
// once per expiry, for every authed request.
//
// A single in-flight promise is shared so a burst of concurrent 401s (the
// checklist fires a notes and a days save together) mints one token, not several
// — the server rotates the refresh token, so two racing refreshes would
// invalidate each other.
let refreshInFlight = null;
function refreshAccessToken() {
  if (refreshInFlight) return refreshInFlight;
  const rt = getStoredRefreshToken();
  refreshInFlight = request("POST", "/auth/refresh", rt ? { refreshToken: rt } : undefined, {
    authed: false,
  })
    .then((data) => {
      setAccessToken(data.accessToken);
      setStoredRefreshToken(data.refreshToken);
      return data.accessToken;
    })
    .finally(() => {
      refreshInFlight = null;
    });
  return refreshInFlight;
}

async function request(method, path, body, { authed = true, retried = false, timeoutMs = 15000 } = {}) {
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (authed && accessToken) headers["Authorization"] = `Bearer ${accessToken}`;

  const base = await resolveApiBase();

  // A rotated tunnel or a dead host can leave a fetch hanging for minutes, and
  // a phone shows that as "the page froze". Fail fast instead.
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);

  let res;
  try {
    res = await fetch(`${base}${path}`, {
      method,
      headers,
      credentials: "include",
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
  } catch (err) {
    resetApiBase();
    throw err;
  } finally {
    clearTimeout(timer);
  }

  let data = null;
  const text = await res.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: text };
    }
  }

  // A mid-session 401 on an authed call means the 15-minute token expired. Mint a
  // fresh one and retry the same request exactly once; if the refresh itself is
  // rejected the original 401 propagates so the caller can sign the user out.
  if (res.status === 401 && authed && accessToken && !retried) {
    try {
      await refreshAccessToken();
      return request(method, path, body, { authed, retried: true });
    } catch {
      /* refresh rejected — fall through and surface the 401 below */
    }
  }

  if (!res.ok) {
    throw Object.assign(new Error(data?.error || `Request failed (${res.status})`), {
      status: res.status,
      data,
    });
  }
  return data;
}

export const api = {
  // Auth
  register: (body) => request("POST", "/auth/register", body, { authed: false }),
  login: (body) => request("POST", "/auth/login", body, { authed: false }),
  // The refresh token can arrive as a third-party cookie (dropped cross-site) or
  // as a body token the client persisted; the server accepts either.
  refresh: (refreshToken) =>
    request("POST", "/auth/refresh", refreshToken ? { refreshToken } : undefined, { authed: false }),
  logout: (refreshToken) =>
    request("POST", "/auth/logout", refreshToken ? { refreshToken } : undefined),
  me: () => request("GET", "/auth/me"),
  changePassword: (currentPassword, newPassword) =>
    request("POST", "/auth/change-password", { currentPassword, newPassword }),
  forgotPassword: (email) => request("POST", "/auth/forgot-password", { email }, { authed: false }),
  resetPassword: (token, password) => request("POST", "/auth/reset-password", { token, password }, { authed: false }),
  // Account preferences (leaderboard visibility, email toggles, plan).
  getSettings: () => request("GET", "/auth/settings"),
  saveSettings: (body) => request("PATCH", "/auth/settings", body),
  // Wipes the account and everything attached to it.
  deleteAccount: () => request("DELETE", "/auth/account"),

  // Dashboard
  dashboard: (date) => request("GET", `/dashboard${date ? `?date=${date}` : ""}`),
  rollover: (from, to) => request("POST", "/dashboard/rollover", { from, to }),
  progress: (params) =>
    request("GET", `/progress?${new URLSearchParams(params).toString()}`),
  leaderboard: () => request("GET", "/leaderboard"),

  // Categories
  createCategory: (body) => request("POST", "/categories", body),
  updateCategory: (id, body) => request("PATCH", `/categories/${id}`, body),
  deleteCategory: (id) => request("DELETE", `/categories/${id}`),
  reorderCategories: (categoryIds) => request("POST", "/categories/reorder", { categoryIds }),

  // Actions
  createAction: (catId, body) => request("POST", `/categories/${catId}/actions`, body),
  updateAction: (id, body) => request("PATCH", `/actions/${id}`, body),
  deleteAction: (id) => request("DELETE", `/actions/${id}`),
  reorderActions: (categoryId, actionIds) =>
    request("POST", "/actions/reorder", { categoryId, actionIds }),

  // Results
  createResult: (catId, body) => request("POST", `/categories/${catId}/results`, body),
  updateResult: (id, body) => request("PATCH", `/results/${id}`, body),
  deleteResult: (id) => request("DELETE", `/results/${id}`),
  reorderResults: (categoryId, resultIds) =>
    request("POST", "/results/reorder", { categoryId, resultIds }),

  // Rewards
  createReward: (catId, body) => request("POST", `/categories/${catId}/rewards`, body),
  claimReward: (id) => request("POST", `/rewards/${id}/claim`),
  unclaimReward: (id) => request("POST", `/rewards/${id}/unclaim`),
  deleteReward: (id) => request("DELETE", `/rewards/${id}`),

  // Sync
  sync: (body) => request("POST", "/sync", body),

  // Plan (daily schedule blocks)
  getPlan: () => request("GET", "/plan"),
  savePlan: (body) => request("PUT", "/plan", body),
  createPlanItem: (body) => request("POST", "/plan", body),
  deletePlanItem: (id) => request("DELETE", `/plan/${id}`),

  // Notes (standing list + per-day history)
  getNotes: () => request("GET", "/notes"),
  saveNotes: (body) => request("PUT", "/notes", body),
  createNote: (body) => request("POST", "/notes", body),
  deleteNote: (id) => request("DELETE", `/notes/${id}`),
  clearNotes: () => request("DELETE", "/notes"),

  // Pomodoro
  getPomodoro: () => request("GET", "/pomodoro"),
  savePomodoro: (settings) => request("PUT", "/pomodoro", { settings }),
  resetPomodoro: () => request("DELETE", "/pomodoro"),

  // Month snapshots (server-side, cross-device history)
  snapshots: () => request("GET", "/snapshots"),
  snapshot: (month) => request("GET", `/snapshots/${month}`),
  saveSnapshot: (month, data) => request("PUT", `/snapshots/${month}`, { data }),

  // Head-to-head challenge (state lives in User.settings.challenge)
  challenge: () => request("GET", "/challenges"),
  challengeUsers: (q) =>
    request("GET", `/challenges/users${q ? `?q=${encodeURIComponent(q)}` : ""}`),
  inviteChallenge: (body) => request("POST", "/challenges/invite", body),
  respondChallenge: (accept) => request("POST", "/challenges/respond", { accept: !!accept }),
  cancelChallengeInvite: () => request("POST", "/challenges/cancel"),
  leaveChallenge: () => request("POST", "/challenges/leave"),
  clearChallengeHistory: () => request("DELETE", "/challenges/history"),
  createPenalty: (body) => request("POST", "/challenges/penalties", body),
  updatePenalty: (id, body) => request("PATCH", `/challenges/penalties/${id}`, body),
  deletePenalty: (id) => request("DELETE", `/challenges/penalties/${id}`),
  reorderPenalties: (ids) => request("POST", "/challenges/penalties/reorder", { ids }),
};
