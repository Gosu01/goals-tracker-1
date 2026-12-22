import { scopeKey } from "./storageScope";
import { isSeededDay } from "./seedExamples";

export const NOTES_BASE = "paceline-notes";
export const DAYS_BASE = "paceline-notes-days";
export const ROW_H = 30;

export const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
export const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

export const monthKey = (y, m) => `${y}-${String(m).padStart(2, "0")}`;
export const monthDays = (key) => {
  const [y, m] = String(key || "").split("-").map(Number);
  return y && m ? new Date(y, m, 0).getDate() : 30;
};
export const dk = (y, m, d) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

export function dayLabel(dayKey) {
  const [y, m, d] = (dayKey || "").split("-").map(Number);
  if (!y || !m || !d) return "";
  let suffix = "th";
  if (d % 10 === 1 && d % 100 !== 11) suffix = "st";
  else if (d % 10 === 2 && d % 100 !== 12) suffix = "nd";
  else if (d % 10 === 3 && d % 100 !== 13) suffix = "rd";
  return `${MONTHS[m - 1]} ${d}${suffix}, ${y}`;
}

export function loadNotes() {
  const key = scopeKey(NOTES_BASE);
  // First visit for this identity: migrate legacy device-scope data (pre
  // account-split) into this identity so existing notes are not lost.
  if (localStorage.getItem(key) === null) {
    try {
      const rawLegacy = localStorage.getItem(NOTES_BASE);
      if (rawLegacy !== null) {
        const items = JSON.parse(rawLegacy);
        if (Array.isArray(items)) return items.filter((n) => n && typeof n.text === "string");
      }
    } catch {
      /* ignore malformed legacy data */
    }
  }
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const items = JSON.parse(raw);
    if (!Array.isArray(items)) return [];
    return items.filter((n) => n && typeof n.text === "string");
  } catch {
    return [];
  }
}

// Per-day history of the checklist: { lastDay: "YYYY-MM-DD", map: { date: [{id,text,done}] }, seeded }.
export function loadDayRec() {
  const key = scopeKey(DAYS_BASE);
  try {
    const raw = localStorage.getItem(key);
    let obj = null;
    if (raw !== null) {
      obj = JSON.parse(raw);
    } else {
      // Migrate the pre-account-split blob into the active identity.
      const rawLegacy = localStorage.getItem(DAYS_BASE);
      if (rawLegacy !== null) obj = JSON.parse(rawLegacy);
    }
    if (obj && typeof obj === "object") {
      return {
        lastDay: typeof obj?.lastDay === "string" ? obj.lastDay : null,
        map: obj?.map && typeof obj.map === "object" ? obj.map : {},
        seeded: obj?.seeded === true,
      };
    }
  } catch {
    /* fall through to seed */
  }
  return { lastDay: todayKeyOf(), map: {}, seeded: false };
}

export function todayKeyOf(d = new Date()) {
  return dk(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

export const isDayKey = (k) => /^\d{4}-\d{2}-\d{2}$/.test(k);

// Freeze a standing list into the day it was written for. `list` is what the
// sheet currently holds; a stale `lastDay` means that list belongs to an older
// day, not to today.
export function archiveInto(rec, list, day) {
  if (!day || !Array.isArray(list) || list.length === 0) return { ...(rec?.map || {}) };
  return {
    ...(rec?.map || {}),
    [day]: list.map((n) => ({ id: n.id, text: n.text, done: !!n.done })),
  };
}

// Example days are a demo device's furniture. In a real account a fake day is
// indistinguishable from work that was lost, so they are never seeded there —
// and the ones older builds already wrote get pruned on load. A date only
// counts as seeded when it matches the seeder's own date formula exactly
// (tasks, count and ticks), so a day the user has edited stays theirs. The
// formula is date-based, which catches months seeded by older builds too.
export function seededDatesToDrop(map, seeded) {
  if (!seeded) return [];
  const today = todayKeyOf();
  return Object.keys(map || {}).filter((date) => isDayKey(date) && date < today && isSeededDay(date, map[date]));
}
