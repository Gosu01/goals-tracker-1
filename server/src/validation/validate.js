// Strip HTML tags without pulling in sanitize-html: its current dependency
// htmlparser2 ships ESM-only, which crashes Node with ERR_REQUIRE_ESM when
// sanitize-html require()s it. Nothing here is ever rendered as HTML (React
// escapes every text node and there is no dangerouslySetInnerHTML), so a
// focused tag strip + single-pass entity decode is all that is needed.
//
// Bare "&" and ">" are preserved (real text like "Discipline & Mind" and
// "nq 9->18" must not be mangled), and decoding runs once so "&amp;amp;"
// comes back as "&amp;", not "&".
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" };
const decodeEntities = (s) =>
  s.replace(/&(#[xX]?[0-9a-f]+|[a-z][a-z0-9]*);/gi, (match, body) => {
    if (body[0] !== "#") return ENTITIES[body.toLowerCase()] ?? match;
    const code =
      body[1] === "x" || body[1] === "X"
        ? Number.parseInt(body.slice(2), 16)
        : Number.parseInt(body.slice(1), 10);
    // Surrogates are not valid scalar values and would throw in fromCodePoint.
    if (!Number.isFinite(code) || code < 1 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
      return match;
    }
    return String.fromCodePoint(code);
  });

const strip = (value) => {
  const withoutDangerous = value
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");
  const withoutTags = withoutDangerous.replace(/<\/?[a-zA-Z][^>]*>/g, "");
  return decodeEntities(withoutTags);
};

export function cleanText(value, maxLen = 100) {
  if (typeof value !== "string") return "";
  return strip(value).trim().slice(0, maxLen);
}

// Units are rendered as `{target}{unit}` with no separator (CategoryCard), so a
// leading space in " sessions" is what makes "5 sessions" instead of
// "5sessions". Trimming it here would silently change how every such item reads
// in the UI, so units keep their spacing exactly as the client stored it.
export function cleanUnit(value, maxLen = 50) {
  if (typeof value !== "string") return "";
  return strip(value).slice(0, maxLen);
}

export function isEmail(value) {
  return typeof value === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

export function isStrongPassword(value) {
  if (typeof value !== "string" || value.length < 8) return false;
  if (!/[A-Z]/.test(value)) return false;
  if (!/[0-9]/.test(value)) return false;
  if (!/[^A-Za-z0-9]/.test(value)) return false;
  return true;
}

export function isNonNegativeNumber(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

export function isPositiveNumber(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

export function isWeight(value) {
  return Number.isInteger(value) && value >= 0 && value <= 100;
}

export const DOT_COLORS = [
  "turquoise", "white", "pink", "purple", "blue", "orange", "green",
  "red", "grey", "black", "yellow",
  "indigo", "violet", "gold", "pinkwhite", "silver", "copper", "rosegold",
];

export function isDotColor(value) {
  return DOT_COLORS.includes(value);
}

export const RESET_TYPES = ["none", "daily", "weekly", "monthly"];
export const ACTION_TYPES = ["check", "amount", "count"];
export const THRESHOLD_TYPES = ["score", "revenue", "daily", "weekly", "action", "result"];
export const REWARD_PERIODS = ["daily", "weekly", "monthly"];

export function isOneOf(value, allowed, fallback) {
  return allowed.includes(value) ? value : fallback;
}

export function isPercent(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100;
}

export function isMonthKey(value) {
  return typeof value === "string" && /^\d{4}-\d{2}$/.test(value);
}

export function assert(condition, status, message) {
  if (!condition) {
    const err = new Error(message);
    err.status = status;
    throw err;
  }
}

export function createHttpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

// "YYYY-MM-DD" that is also a real calendar date. Plan and note rows are keyed by
// a string date rather than a Date column, so the string itself has to be checked.
export function isIsoDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

// "HH:MM" on a 24-hour clock.
export function isTime(value) {
  if (typeof value !== "string" || !/^\d{2}:\d{2}$/.test(value)) return false;
  const [h, m] = value.split(":").map(Number);
  return h >= 0 && h <= 23 && m >= 0 && m <= 59;
}
