// Pure date/time, recurrence and palette helpers for the Plan calendar.
export const HOUR_START = 0;   // first visible hour (full day)
export const HOUR_END = 24;    // last visible hour
export const HOUR_PX = 60;     // grid height per hour (px)
export const GRID_START_MIN = HOUR_START * 60;
export const GRID_END_MIN = HOUR_END * 60;
export const GRID_TOTAL_MIN = GRID_END_MIN - GRID_START_MIN;
export const SNAP_MIN = 5; // fine-grained moves so times aren't locked to quarter hours

export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export const REPEATS = [
  { value: "today", label: "Only this day" },
  { value: "weekly", label: "Every week — pick a day" },
  { value: "daily", label: "All days (every day)" },
  { value: "thisweek", label: "This week" },
  { value: "monthly", label: "Every month" },
];

export const TYPE_COLORS = { action: "#0B7C73", result: "#2B6F96" };
export const BLOCK_COLORS = [
  "#0B7C73", // deep turquoise
  "#13808C", // lagoon
  "#2B6F96", // ocean blue
  "#3F5C9E", // indigo
  "#4A6FA5", // slate blue
  "#7A4C9E", // plum
  "#8A4B8C", // orchid
  "#A34B7A", // mulberry
  "#B4234F", // raspberry
  "#C23B6B", // rose
  "#B76E79", // rose gold
  "#B85616", // burnt orange
  "#B36B3F", // copper
  "#C2951B", // ochre
  "#9C6B0E", // antique gold
  "#6B7D24", // olive
  "#2F7D4F", // forest
  "#1E8A6E", // jade
  "#5B746E", // eucalyptus
  "#5E6478", // graphite blue
];

export const pad2 = (n) => String(n).padStart(2, "0");
export const hms = (min) => `${pad2(Math.floor(min / 60))}:${pad2(min % 60)}`;

export const dayKey = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export const parseDay = (key) => {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
};

export const addDays = (d, n) => {
  const c = new Date(d);
  c.setDate(c.getDate() + n);
  return c;
};

export const mondayOf = (d) => {
  const c = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const dow = c.getDay() === 0 ? 7 : c.getDay();
  return addDays(c, 1 - dow);
};

export const toMin = (t) => {
  const [h, m] = String(t || "").split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
};

export const snap = (min, step = SNAP_MIN) => Math.round(min / step) * step;
export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// Hour strip runs top = 01:00 am down to bottom = 00:00, full 24h wrapped.
export const topPct = (min) => dispOfMin(min) / GRID_TOTAL_MIN * 100;

// Strip position: 0 = 01:00 am, rising downward, 1440 = (wrap) 01:00 am next cycle.
export const dispOfMin = (min) => ((min - 60) % 1440 + 1440) % 1440;
// Real clock minutes for a strip position.
export const minOfDisp = (disp) => (disp + 60) % 1440;

// "00:00" at the bottom, then 12h am/pm labels reading down from 01:00 am.
export const hourLabel = (h) => {
  if (h === 0 || h % 24 === 0) return "00:00";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${pad2(h12)}:00 ${h < 12 ? "am" : "pm"}`;
};

// Visible order of hour bands top-to-bottom: 01:00, 02:00, ..., 23:00, 00:00.
export const ringHours = Array.from({ length: 24 }, (_, i) => (i + 1) % 24);

// Day keys in [winStart, winEnd] that a recurring row covers.
export function repeatInstances(row, winStart, winEnd) {
  const w0 = winStart.getTime();
  const w1 = winEnd.getTime();
  const out = [];
  const rowDay = parseDay(row.date);
  const rowT = rowDay.getTime();

  if (row.repeat === "thisweek") {
    const ws = mondayOf(rowDay);
    for (let i = 0; i < 7; i++) {
      const t = addDays(ws, i).getTime();
      if (t >= w0 && t <= w1) out.push(dayKey(addDays(ws, i)));
    }
    return out;
  }

  if (row.repeat === "weekly") {
    const days = Array.isArray(row.repeatDay)
      ? row.repeatDay.map(Number)
      : [Number(row.repeatDay) | 0]; // old single-day rows
    for (let d = mondayOf(rowDay); d.getTime() <= w1; d = addDays(d, 7)) {
      for (const wd of days) {
        const t = addDays(d, ((wd % 7) + 7) % 7);
        const tt = t.getTime();
        if (tt >= w0 && tt <= w1) out.push(dayKey(t));
      }
    }
    return out;
  }

  if (row.repeat === "daily") {
    for (let d = new Date(rowDay); d.getTime() <= w1; d = addDays(d, 1)) {
      const t = d.getTime();
      if (t >= w0) out.push(dayKey(d));
    }
    return out;
  }

  if (row.repeat === "monthly") {
    let y = rowDay.getFullYear();
    let mo = rowDay.getMonth();
    for (let it = 0; it < 1200; it++) {
      const dom = Math.min(rowDay.getDate(), new Date(y, mo + 1, 0).getDate());
      const d = new Date(y, mo, dom);
      const t = d.getTime();
      if (t > w1) break;
      if (t >= w0) out.push(dayKey(d));
      mo += 1;
      if (mo > 11) {
        mo = 0;
        y += 1;
      }
    }
    return out;
  }

  // today (default): only on the row's own date
  if (rowT >= w0 && rowT <= w1) out.push(row.date);
  return out;
}

export function taskOptions(categories) {
  const opts = [];
  for (const cat of categories || []) {
    for (let i = 0; i < (cat.actions || []).length; i++) {
      const a = cat.actions[i];
      if (a._deleted) continue;
      opts.push({
        key: `${cat.id}::action::${i}`,
        catId: cat.id,
        type: "action",
        idx: i,
        label: a.label,
        catName: cat.name || cat.label || "Category",
      });
    }
    for (let i = 0; i < (cat.results || []).length; i++) {
      const r = cat.results[i];
      if (r._deleted) continue;
      opts.push({
        key: `${cat.id}::result::${i}`,
        catId: cat.id,
        type: "result",
        idx: i,
        label: r.label,
        catName: cat.name || cat.label || "Category",
      });
    }
  }
  return opts;
}
