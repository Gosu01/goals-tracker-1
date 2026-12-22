const KEY = "paceline-cookie-consent";

export function cookieChoice() {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function setCookieChoice(value) {
  try {
    localStorage.setItem(KEY, value);
  } catch {
    /* private mode — the choice simply will not survive a reload */
  }
}

/**
 * Analytics only ever load on an explicit accept. The choice is stored, so the
 * banner is asked once and never again.
 */
export function loadAnalytics() {
  if (cookieChoice() !== "accepted") return;
  if (window.__pacelineAnalyticsLoaded) return;
  window.__pacelineAnalyticsLoaded = true;
  // The analytics snippet goes here once there is a provider to load. Until
  // then, accepting only records the decision.
}
