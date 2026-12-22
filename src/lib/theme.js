// Theme preference: "light" | "dark" | "system" (stored per device).
// The resolved theme is applied as html[data-theme] so every CSS token,
// Tailwind utility and inline role variable switches together.
export const THEME_KEY = "paceline-theme";
export const THEME_PREFS = ["system", "light", "dark"];

const MEDIA_QUERY = "(prefers-color-scheme: dark)";
const listeners = new Set();
let media = null;
let initialized = false;
let state = { preference: "system", resolved: "light" };

function safeGet() {
  try {
    return window.localStorage.getItem(THEME_KEY);
  } catch {
    return null;
  }
}

function normalize(pref) {
  return THEME_PREFS.includes(pref) ? pref : "system";
}

export function systemPrefersDark() {
  return typeof window !== "undefined" && !!window.matchMedia?.(MEDIA_QUERY).matches;
}

export function resolveTheme(preference, prefersDark = systemPrefersDark()) {
  if (preference === "light" || preference === "dark") return preference;
  return prefersDark ? "dark" : "light";
}

export function applyTheme(theme) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", theme === "dark" ? "#071614" : "#EAF4F1");
}

function emit() {
  listeners.forEach((fn) => fn());
}

function refresh() {
  const preference = normalize(safeGet());
  const resolved = resolveTheme(preference);
  applyTheme(resolved);
  if (state.preference !== preference || state.resolved !== resolved) {
    state = { preference, resolved };
  }
  return state;
}

function onSystemChange() {
  if (normalize(safeGet()) !== "system") return;
  refresh();
  emit();
}

function onStorage(e) {
  if (e.key !== THEME_KEY && e.key !== null) return;
  refresh();
  emit();
}

/** Call once before the app renders (also safe under StrictMode/HMR). */
export function initTheme() {
  if (initialized || typeof window === "undefined") return;
  initialized = true;
  media = window.matchMedia?.(MEDIA_QUERY) || null;
  media?.addEventListener?.("change", onSystemChange);
  window.addEventListener("storage", onStorage);
  refresh();
}

export function setThemePreference(preference) {
  const next = normalize(preference);
  try {
    window.localStorage.setItem(THEME_KEY, next);
  } catch {
    // Private mode / storage disabled: still apply for this session.
  }
  refresh();
  emit();
}

export function getThemeState() {
  if (!initialized) refresh();
  return state;
}

export function subscribeTheme(cb) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
