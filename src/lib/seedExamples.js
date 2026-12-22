// Deterministic example data so the Days history and Plan views have something
// to look at. Seeded once per identity (guest or account) on first use, then
// real usage takes over. All dates are local-time YYYY-MM-DD.

function uid() {
  return typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `seed-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

const pad2 = (n) => String(n).padStart(2, "0");
const dk = (y, m, d) => `${y}-${pad2(m)}-${pad2(d)}`;

// Example daily-checklist tasks (id assigned at seed time).
const TASK_POOL = [
  "Read 20 pages",
  "Workout — push day",
  "Draft the plan for the week",
  "Client follow-up email",
  "Study 1 hour",
  "Clean desk & inbox",
  "Walk 30 minutes",
  "Practice 25 minutes",
  "Write in journal",
  "Prep meals for tomorrow",
];

// Build a deterministic set of saved days for the last N months (including a
// few days in the current month, and last month, before today).
export function makeExampleDays({ months = 3 } = {}) {
  const now = new Date();
  // Everything from yesterday on is the user's own to fill: seeding those days
  // would put fake tasks on dates they are about to type into, and (before the
  // rollover fix) blocked the archive of a day they had actually used.
  const keepBefore = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const out = {};

  for (let m = 0; m < months; m++) {
    const base = new Date(now.getFullYear(), now.getMonth() - m, 1);
    const year = base.getFullYear();
    const month = base.getMonth() + 1;
    const daysInMonth = new Date(year, month, 0).getDate();

    // Choose day offsets deterministically (spread across the month).
    const offsets = m === 0 ? [1, 4, 7, 10, 13, 17, 21, 24, 27] : [2, 5, 9, 12, 16, 20, 23, 26, 28];

    for (const dayOffset of offsets) {
      const day = dayOffset;
      if (day > daysInMonth) continue;
      // Skip future days (current month only), and never seed today/yesterday.
      const candidate = new Date(year, month - 1, day);
      if (candidate >= keepBefore) continue;

      // Deterministic task selection for this day.
      const start = (year + month + day) % TASK_POOL.length;
      const count = 2 + ((year + month * 2 + day) % 3); // 2..4 tasks
      const tasks = [];
      for (let i = 0; i < count; i++) {
        const text = TASK_POOL[(start + i * 3) % TASK_POOL.length];
        const done = ((year * month + day + i * 2) % 5) < 3; // roughly 3 done / 2 not
        tasks.push({ id: uid(), text, done });
      }
      out[dk(year, month, day)] = tasks;
    }
  }

  return out;
}

// The task set a seed run would have written for one date. The formula depends
// only on the date, not on when the seed ran, so this also recognises days
// written by older builds that seeded different months relative to their own
// "now". Returns null for a malformed key.
export function seededDayFor(dateStr) {
  const [year, month, day] = String(dateStr).split("-").map(Number);
  if (!year || !month || !day) return null;
  const start = (year + month + day) % TASK_POOL.length;
  const count = 2 + ((year + month * 2 + day) % 3);
  const rows = [];
  for (let i = 0; i < count; i++) {
    rows.push({
      text: TASK_POOL[(start + i * 3) % TASK_POOL.length],
      done: ((year * month + day + i * 2) % 5) < 3,
    });
  }
  return rows;
}

const rowKey = (r) => `${r.text}\u0000${r.done ? 1 : 0}`;

// True only when a saved day is exactly what the seeder would have written:
// same tasks, same count, same ticks. A day the user edited never matches.
export function isSeededDay(dateStr, rows) {
  const expected = seededDayFor(dateStr);
  if (!expected || !Array.isArray(rows) || rows.length !== expected.length) return false;
  return rows.map(rowKey).sort().join("\n") === expected.map(rowKey).sort().join("\n");
}

// A list of tasks that is some seeded day's set, carried forward as a standing
// checklist (older builds moved the whole demo set into "today").
export function isSeededTaskList(list, { days = 400 } = {}) {
  if (!Array.isArray(list) || list.length === 0) return false;
  // The standing list has no tick state of its own, so compare texts only.
  const texts = (rows) => rows.map((r) => r.text).sort().join("\u0000");
  const mine = texts(list);
  const now = new Date();
  for (let i = 0; i < days; i++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const rows = seededDayFor(dk(d.getFullYear(), d.getMonth() + 1, d.getDate()));
    if (rows && texts(rows) === mine) return true;
  }
  return false;
}

// Give the demo (guest) account a month that already looks lived-in: each
// action and result is filled to a plausible fraction of its target, with a
// few check-type rows left ticked. Deterministic, applied once per guest
// (guarded by the store's demoSeeded flag) so real edits are never overwritten.
export function seedGuestProgress(cats) {
  const midnight = (() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d.toISOString();
  })();
  const frac = (n) => 0.5 + ((n * 37) % 26) / 100; // 0.50 .. 0.75

  return (cats || []).map((c) => {
    if (c.isRewards) return c;
    let n = 0;
    const actions = (c.actions || []).map((a) => {
      n += 1;
      const target = Number(a.target) || 0;
      const isCheck = a.actionType === "check";
      const current = isCheck
        ? (n % 5 !== 0 ? target : 0)
        : Math.min(target, Math.round(target * frac(n)));
      const patch = { current };
      if (a.resetType === "daily" && current > 0) patch.lastResetAt = midnight;
      return { ...a, ...patch };
    });
    const results = (c.results || []).map((r) => {
      n += 1;
      if (r.invert) return r;
      const target = Number(r.target) || 0;
      const isCheck = (r.resultType || "count") === "check";
      const current = isCheck ? target : Math.min(target, Math.round(target * frac(n)));
      return { ...r, current };
    });
    return { ...c, actions, results };
  });
}

// Example schedule rows for the Plan view, spread across the last months.
// Each row matches the usePlanStore.addSlot shape with repeat "today".
export function makeExamplePlanRows({ months = 3 } = {}) {
  const now = new Date();
  const rows = [];

  const SAMPLE = [
    { label: "Deep work block", catName: "Focus", color: "#0B7C73", start: "09:00", end: "10:30" },
    { label: "Gym", catName: "Health", color: "#2F7D4F", start: "18:00", end: "19:00" },
    { label: "Arabic lesson", catName: "Study", color: "#B85616", start: "20:00", end: "20:45" },
    { label: "Read", catName: "Personal", color: "#7A4C9E", start: "22:00", end: "22:30" },
    { label: "Groceries", catName: "Errands", color: "#C23B6B", start: "17:00", end: "17:30" },
    { label: "Weekend walk", catName: "Health", color: "#6B7D24", start: "07:30", end: "08:15" },
  ];

  for (let m = 0; m < months; m++) {
    const base = new Date(now.getFullYear(), now.getMonth() - m, 1);
    const year = base.getFullYear();
    const month = base.getMonth() + 1;
    const daysInMonth = new Date(year, month, 0).getDate();

    const dayOffsets = m === 0 ? [1, 5, 9, 13, 17, 21, 25] : [2, 6, 10, 14, 18, 22, 26];

    for (const dayOffset of dayOffsets) {
      if (dayOffset > daysInMonth) continue;
      const candidate = new Date(year, month - 1, dayOffset);
      if (candidate > now) continue;

      // 1-2 rows per that day (deterministic which samples).
      const rowStart = (year + month + dayOffset) % SAMPLE.length;
      const rowCount = 1 + ((year + month * 3 + dayOffset) % 2);
      for (let i = 0; i < rowCount; i++) {
        const s = SAMPLE[(rowStart + i * 2) % SAMPLE.length];
        rows.push({
          id: uid(),
          catId: `seed-${s.catName}`,
          type: "action",
          idx: i,
          label: s.label,
          catName: s.catName,
          color: s.color,
          note: "",
          date: dk(year, month, dayOffset),
          start: s.start,
          end: s.end,
          repeat: "today",
          repeatDay: [],
        });
      }
    }
  }

  return rows;
}