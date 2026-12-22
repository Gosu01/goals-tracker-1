export const DAY_PRESETS = [7, 14, 30, 60, 90];
export const START_MAX_OFFSET = 30;
export const todayKey = () => new Date().toISOString().slice(0, 10);
export const addDaysKey = (key, n) => {
  const d = new Date(`${key}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
export const clampDays = (value) => {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return 30;
  return Math.max(1, Math.min(90, n));
};

export const fmtDate = (key) => {
  if (!key) return "";
  const d = new Date(`${key}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) return key;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
};

export const fmtDelta = (value) => {
  const n = Math.round(Number(value) || 0);
  const sign = n > 0 ? "+" : n < 0 ? "-" : "±";
  return `${sign}${Math.abs(n)}%`;
};

export const chipTones = {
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
    background: "rgba(var(--gold-rgb), 0.10)",
    color: "var(--color-gold)",
    border: "1px solid rgba(var(--gold-rgb), 0.26)",
  },
};

export const ghostBtn = {
  border: "1px solid var(--color-border-subtle)",
  color: "var(--color-text-secondary)",
  background: "rgba(var(--glass-rgb), 0.5)",
};
