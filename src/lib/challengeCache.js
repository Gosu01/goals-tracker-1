// Shared last-known challenge status, scoped per signed-in identity.
//
// The challenge endpoint is the slowest read in the app, so the dashboard card
// and the challenge modal share one cached snapshot: after a refresh the card
// paints instantly from it while the network revalidates in the background,
// and the modal opens with data instead of a spinner. sessionStorage survives
// reloads (and is per-tab); the in-memory copy covers blocked storage.

const KEY = "paceline-challenge-status";

let memory = { identity: null, data: null };

const storageKey = (identity) => `${KEY}:${identity}`;

export function readChallengeCache(identity) {
  if (!identity) return null;
  if (memory.identity === identity && memory.data) return memory.data;
  try {
    const raw = sessionStorage.getItem(storageKey(identity));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    // Minimal shape check so a corrupted/old entry is ignored, not rendered.
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.tiers)) return null;
    memory = { identity, data: parsed };
    return parsed;
  } catch {
    return null;
  }
}

export function writeChallengeCache(identity, data) {
  if (!identity || !data || typeof data !== "object" || !Array.isArray(data.tiers)) return;
  memory = { identity, data };
  try {
    sessionStorage.setItem(storageKey(identity), JSON.stringify(data));
  } catch {
    /* storage full / unavailable: the memory copy still works */
  }
}

export function clearChallengeCache(identity) {
  if (!identity) return;
  if (memory.identity === identity) memory = { identity: null, data: null };
  try {
    sessionStorage.removeItem(storageKey(identity));
  } catch {
    /* ignore */
  }
}
