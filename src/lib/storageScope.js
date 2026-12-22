// Per-identity storage scoping.
//
// The app is local-first: "accounts" are per-device local profiles (guest vs
// logged-in email). Every portable sub-system (notes checklist, days history,
// pomodoro, plan) keys its localStorage data by the CURRENT identity so two
// accounts on the same device never see each other's data, and guest has its
// own copy.

  let currentIdentity = "guest";
  
  // The persist namespace has to be known BEFORE the store rehydrates, because
  // zustand reads the blob synchronously at construction time. Without this
  // marker the app always rehydrated the guest blob, so a server-backed user
  // got whatever the guest slot happened to hold.
  const IDENTITY_KEY = "paceline-active-identity";
  
  // Called by the auth lifecycle whenever the active user changes. Also
  // persists the choice, so a page reload rehydrates the right namespace.
  export function setIdentityScope(identity) {
    const next = identity == null ? "guest" : String(identity);
    if (next === currentIdentity) return;
    // Land any debounced state write under the namespace it was made for
    // before the scope flips (logout, account switch, delete).
    flushPendingPersist();
    currentIdentity = next;
    try {
      localStorage.setItem(IDENTITY_KEY, currentIdentity);
    } catch {
      /* storage unavailable */
    }
  }
  
  // Read the identity saved by the last session, before any store exists.
  export function restoreIdentityScope() {
    try {
      currentIdentity = localStorage.getItem(IDENTITY_KEY) || "guest";
    } catch {
      currentIdentity = "guest";
    }
    return currentIdentity;
  }

export function getIdentityScope() {
  return currentIdentity;
}

  // Scope a storage key: base → "base:identity".
  export function scopeKey(base, identity = currentIdentity) {
    return `${base}:${identity}`;
  }
  
  // One-time migration: the store used to persist a single unscoped blob under
  // GUEST_KEY, so a new account in the same browser inherited the previous
  // account's progressLogs, monthlySnapshots and dailySnapshots. Move whatever
  // sits in the legacy key into the identity it actually belonged to, then
  // leave nothing unscoped behind.
  export function migrateLegacyBlob(legacyKey, fallbackIdentity = "guest") {
    let raw = null;
    try {
      raw = localStorage.getItem(legacyKey);
    } catch {
      return null;
    }
    if (!raw) return null;
    let parsed = null;
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = null;
    }
    const email = parsed?.state?.user?.email;
    const isGuest = parsed?.state?.isGuest !== false;
    const identity = email && !isGuest ? email : fallbackIdentity;
    const target = scopeKey(legacyKey, identity);
    try {
      // Never clobber a namespace that already holds newer state.
      if (!localStorage.getItem(target)) localStorage.setItem(target, raw);
      localStorage.removeItem(legacyKey);
    } catch {
      /* storage unavailable */
    }
    return identity;
  }

// The refresh token is kept per identity, outside the persisted state blob. The
// server returns it in auth responses because the httpOnly refresh cookie is a
// third-party cookie when the app (GitHub Pages) and API (quick tunnel) are on
// different sites, and browsers drop those.
const REFRESH_TOKEN_KEY = "paceline-refresh-token";

export function setStoredRefreshToken(token) {
  if (token) identityStorage.setItem(REFRESH_TOKEN_KEY, token);
}
export function getStoredRefreshToken() {
  return identityStorage.getItem(REFRESH_TOKEN_KEY) || null;
}
export function clearStoredRefreshToken() {
  identityStorage.removeItem(REFRESH_TOKEN_KEY);
}

// zustand persist adapter that namespaces the persisted blob per identity.
// Reuses the plain localStorage stores but with identity-scoped keys.
export const identityStorage = {
  getItem(name) {
    try {
      return localStorage.getItem(scopeKey(name)) ?? null;
    } catch {
      return null;
    }
  },
  setItem(name, value) {
    try {
      localStorage.setItem(scopeKey(name), value);
    } catch {
      /* storage full / unavailable */
    }
  },
  removeItem(name) {
    try {
      localStorage.removeItem(scopeKey(name));
    } catch {
      /* ignore */
    }
  },
};

// zustand persist adapter for the state blob. A click fires several set() calls
// in a row; coalescing the writes means one localStorage write per burst instead
// of one per set. The scoped key is captured when setItem is called so a pending
// write can never land in another identity's slot. Reads return the pending
// value; the adapter is flushed on identity change and when the page hides.
const PERSIST_DEBOUNCE_MS = 250;
const pendingWrites = new Map(); // scoped key -> { value, timer }

export function flushPendingPersist() {
  for (const [key, entry] of pendingWrites) {
    if (entry.timer) clearTimeout(entry.timer);
    pendingWrites.delete(key);
    try {
      localStorage.setItem(key, entry.value);
    } catch {
      /* storage full / unavailable */
    }
  }
}

export const debouncedIdentityStorage = {
  getItem(name) {
    try {
      const key = scopeKey(name);
      const pending = pendingWrites.get(key);
      if (pending) return pending.value;
      return localStorage.getItem(key) ?? null;
    } catch {
      return null;
    }
  },
  setItem(name, value) {
    try {
      const key = scopeKey(name);
      const prev = pendingWrites.get(key);
      if (prev?.timer) clearTimeout(prev.timer);
      const timer = setTimeout(() => {
        const entry = pendingWrites.get(key);
        if (!entry) return;
        pendingWrites.delete(key);
        try {
          localStorage.setItem(key, entry.value);
        } catch {
          /* storage full / unavailable */
        }
      }, PERSIST_DEBOUNCE_MS);
      pendingWrites.set(key, { value, timer });
    } catch {
      /* storage unavailable */
    }
  },
  removeItem(name) {
    try {
      const key = scopeKey(name);
      const prev = pendingWrites.get(key);
      if (prev?.timer) clearTimeout(prev.timer);
      pendingWrites.delete(key);
      localStorage.removeItem(key);
    } catch {
      /* ignore */
    }
  },
};

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", flushPendingPersist);
  window.addEventListener("beforeunload", flushPendingPersist);
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") flushPendingPersist();
    });
  }
}