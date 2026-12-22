// Mirrors server/src/lib/calc.js so client & server compute identically.

export function actionPct(a) {
  return a.target > 0 ? Math.min((a.current / a.target) * 100, 100) : 0;
}

export function resultPct(r) {
  if (!r.target || r.target <= 0) return 0;
  if (r.invert) {
    if (r.current <= r.target) return 100;
    return Math.max(0, 100 - ((r.current - r.target) / r.target) * 100);
  }
  return Math.min((r.current / r.target) * 100, 100);
}

// The `current` values a checkbox-style result should store for "done" and
// "not done". Inverted results (lower is better, e.g. weight) count as done at
// or below target, so "not done" must sit strictly above it — storing 0 (as a
// normal result does) still reads as done and the box could never be cleared.
export function resultDoneValue(r) {
  return r.target > 0 ? r.target : 1;
}

export function resultNotDoneValue(r) {
  const t = r.target > 0 ? r.target : 1;
  return r.invert ? Math.floor(t) + 1 : 0;
}

// Overall results completion across categories, weighted like categoryPct.
export function aggregateResultsPct(categories) {
  const all = (categories || []).filter((c) => !c.isRewards);
  let totalWeight = 0;
  let weightedSum = 0;
  for (const cat of all) {
    for (const r of cat.results || []) {
      if (r.target > 0) {
        const w = r.weight || 0;
        totalWeight += w;
        const pct = Math.min((r.current / r.target) * 100, 100);
        weightedSum += pct * w;
      }
    }
  }
  return totalWeight > 0 ? weightedSum / totalWeight : 0;
}

export function categoryPct(cat) {
  const actions = (cat.actions || []).filter((a) => !a._deleted);
  const results = (cat.results || []).filter((r) => !r._deleted);
  const totalWeight = actions.reduce((sum, a) => sum + (a.weight || 0), 0)
    + results.reduce((sum, r) => sum + (r.weight || 0), 0);
  if (totalWeight === 0) return 0;
  const weightedSum = actions.reduce(
    (sum, a) => sum + actionPct(a) * (a.weight || 0),
    0
  ) + results.reduce(
    (sum, r) => sum + resultPct(r) * (r.weight || 0),
    0
  );
  return weightedSum / totalWeight;
}

export function computeOverallPct(cats) {
  const actives = (cats || []).filter(
    (c) => !c.isRewards && (c.actions || []).filter((a) => !a._deleted).length > 0
  );
  if (actives.length === 0) return 0;
  const total = actives.reduce((acc, cat) => acc + categoryPct(cat), 0);
  return total / actives.length;
}

export function expectedPct(date = new Date()) {
  const daysInMonth = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  return (date.getDate() / daysInMonth) * 100;
}

export function statusOf(actualPct, expPct, tolerance = 3) {
  if (actualPct >= expPct + tolerance) return "AHEAD";
  if (actualPct <= expPct - tolerance) return "BEHIND";
  return "ON TRACK";
}

/** Semantic color is computed output only — never used decoratively. */
export function statusColor(statusOrActual, expected, tolerance = 3) {
  if (typeof statusOrActual === "string") {
    // called with a status string
    switch (statusOrActual) {
      case "AHEAD":
        return "#0B7C73";
      case "BEHIND":
        return "#B4234F";
      default:
        return "#55706A";
    }
  }
  // called with (actual, expected) numeric
  const status = statusOf(statusOrActual, expected, tolerance);
  if (status === "AHEAD") return "#0B7C73";
  if (status === "BEHIND") return "#B4234F";
  return "#55706A";
}

export function categoryWeightsSum(cat) {
  return (cat.actions || [])
    .filter((a) => !a._deleted)
    .reduce((sum, a) => sum + (a.weight || 0), 0);
}

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function getDaysInMonth(date) {
  return new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
}

function financeRevenue(state) {
  const finance = (state.categories || []).find((c) =>
    c.name?.toLowerCase().includes("finance")
  );
  const dollar = (finance?.results || []).find((r) => r.unit === "$");
  return dollar ? dollar.current : 0;
}

function allActionsOfResetTypeComplete(categories, resetType) {
  const goals = (categories || [])
    .filter((c) => !c.isRewards)
    .flatMap((c) => (c.actions || []).filter((a) => a.resetType === resetType));
  if (goals.length === 0) return false; // no such goal set -> always locked
  return goals.every((a) => a.current >= a.target);
}

export function checkRewardUnlock(reward, state) {
  if (reward.claimed) return true;
  if (reward.thresholdType === "daily") {
    return allActionsOfResetTypeComplete(state.categories, "daily");
  }
  if (reward.thresholdType === "weekly") {
    return allActionsOfResetTypeComplete(state.categories, "weekly");
  }
  if (reward.thresholdType === "action" && reward.linkedActionId) {
    for (const cat of state.categories) {
      const action = (cat.actions || []).find((a) => a.id === reward.linkedActionId);
      if (action) {
        if (!action.target || action.target <= 0) return false;
        const pct = Math.min((action.current / action.target) * 100, 100);
        return pct >= (reward.linkedPercent ?? 100);
      }
    }
    return false;
  }
  if (reward.linkedResultId) {
    for (const cat of state.categories) {
      const result = (cat.results || []).find((r) => r.id === reward.linkedResultId);
      if (result) {
        if (!result.target || result.target <= 0) return false;
        const pct = result.invert
          ? (result.current <= result.target ? 100 : Math.max(0, 100 - ((result.current - result.target) / result.target) * 100))
          : (result.current / result.target) * 100;
        return pct >= (reward.linkedPercent ?? 100);
      }
    }
    return false;
  }
  const threshold = reward.threshold ?? reward.cost;
  if (reward.thresholdType === "revenue") {
    return financeRevenue(state) >= threshold;
  }
  return state.stats.qualityPercent >= threshold;
}

// ── Live challenge window ──────────────────────────────────────────────
// Mirrors server/src/lib/challenge.js challengePaceWindow. We keep only the
// identity + dates from the server and recompute the day/expected pace against
// the current UTC date, so an open tab rolls across midnight on its own.
let liveChallengeWindow = null;

export function challengePaceAt(challenge, now = new Date()) {
  if (!challenge || !challenge.startDate) return null;
  const startMs = Date.parse(`${challenge.startDate}T00:00:00.000Z`);
  if (Number.isNaN(startMs)) return null;
  const rawDays = Number(challenge.days);
  const days = Number.isFinite(rawDays)
    ? Math.min(90, Math.max(1, Math.round(rawDays)))
    : 30;
  const DAY = 86400000;
  const startKey = new Date(startMs).toISOString().slice(0, 10);
  const endKey = new Date(startMs + (days - 1) * DAY).toISOString().slice(0, 10);
  const today = new Date(now).toISOString().slice(0, 10);
  if (today > endKey) return null;
  const upcoming = today < startKey;
  const day = upcoming
    ? 0
    : Math.round((Date.parse(`${today}T00:00:00.000Z`) - startMs) / DAY) + 1;
  const expected = upcoming ? 0 : Math.min(100, Math.round((day / days) * 100));
  return {
    id: challenge.id || null,
    startDate: startKey,
    endDate: endKey,
    days,
    status: upcoming ? "upcoming" : "active",
    day,
    daysLeft: upcoming ? days : Math.max(0, days - day),
    expected,
  };
}

export function setChallengeWindow(challenge) {
  liveChallengeWindow =
    challenge && challenge.startDate
      ? { id: challenge.id || null, startDate: challenge.startDate, days: challenge.days }
      : null;
}

export function getChallengeWindow(now = new Date()) {
  return liveChallengeWindow ? challengePaceAt(liveChallengeWindow, now) : null;
}

/**
 * Mirror of server calculateDashboardState. Takes categories with nested
 * actions/results/rewards (may include client-generated _deleted flags).
 */
export function calculateDashboardState(categories, date = new Date(), monthOffset = 0, challenge = undefined) {
  const targetDate = new Date(date);
  targetDate.setMonth(targetDate.getMonth() + (monthOffset || 0));

  const daysInMonth = getDaysInMonth(targetDate);
  const dayOfMonth = targetDate.getDate();
  const daysLeft = daysInMonth - dayOfMonth;

  // The live challenge window replaces calendar pace only on the live month's
  // "today" view; history months and offset views stay calendar-based.
  const now = new Date();
  const utcKey = (d) => new Date(d).toISOString().slice(0, 10);
  const window = challenge === undefined ? getChallengeWindow(now) : challengePaceAt(challenge, now);
  const appliedChallenge =
    window && monthOffset === 0 && utcKey(targetDate) === utcKey(now) ? window : null;
  const chartDays = appliedChallenge ? appliedChallenge.days : daysInMonth;
  const chartDay = appliedChallenge ? appliedChallenge.day : dayOfMonth;

  const qualityPercent = Math.round(computeOverallPct(categories));
  const expectedPercent = appliedChallenge ? appliedChallenge.expected : expectedPct(targetDate);
  const status = statusOf(qualityPercent, expectedPercent);
  const statusCol = statusColor(status);

  const finance = (categories || []).find((c) => c.name?.toLowerCase().includes("finance"));
  const investResult = (finance?.results || []).find((r) => r.unit === "$");
  const investAmount = investResult ? investResult.current : 0;
  const investTarget = investResult ? investResult.target : 1000;

  const cumulative = [];
  for (let d = 1; d <= chartDay; d++) {
    const ratio = d / chartDays;
    const value = Math.round(ratio * qualityPercent * 10) / 10;
    cumulative.push({ day: d, value, color: statusColor(value, (d / chartDays) * 100) });
  }

  const shouldBe = [];
  for (let d = 1; d <= chartDays; d++) {
    shouldBe.push({ day: d, value: Math.round((d / chartDays) * 100 * 10) / 10 });
  }

  const goals = [];
  for (let d = 5; d <= chartDays; d += 5) {
    goals.push({ day: d, value: Math.round((d / chartDays) * 100 * 10) / 10 });
  }

  const catOut = (categories || []).map((cat) => {
    const percent = cat.isRewards ? 0 : Math.round(categoryPct(cat));
    const actions = (cat.actions || []).map((a) => ({
      ...a,
      percent: Math.round(actionPct(a)),
      statusColor: statusColor(actionPct(a), expectedPercent),
      expectedPace: expectedPercent,
    }));
    const results = (cat.results || []).map((r) => ({
      ...r,
      percent: Math.round(resultPct(r)),
    }));
    return {
      id: cat.id,
      name: cat.name,
      dotColor: cat.dotColor || "turquoise",
      sortOrder: cat.sortOrder ?? 0,
      percent,
      statusColor: cat.isRewards ? "turquoise" : statusColor(percent, expectedPercent),
      expanded: cat.expanded !== false,
      fullWidth: cat.fullWidth === true,
      isRewards: !!cat.isRewards || cat.name?.toLowerCase() === "rewards",
      actions,
      results,
      rewards: (cat.rewards || []).map((r) => ({
        ...r,
        thresholdType: r.thresholdType || "score",
        period: r.period || "monthly",
        unlocked: checkRewardUnlock(r, { categories, stats: { qualityPercent } }),
      })),
    };
  });

  const interimState = { categories: catOut, stats: { qualityPercent } };

  const rewards = (categories || [])
    .filter((c) => (c.rewards || []).length)
    .flatMap((cat) =>
      (cat.rewards || []).map((r) => {
        const unlocked = checkRewardUnlock(r, interimState);
        return {
          id: r.id,
          name: r.name,
          cost: r.cost,
          threshold: r.threshold ?? r.cost,
          period: r.period || "monthly",
          thresholdType: r.thresholdType || "score",
          linkedResultId: r.linkedResultId || undefined,
          linkedActionId: r.linkedActionId || undefined,
          linkedPercent: r.linkedPercent ?? null,
          claimed: !!r.claimed,
          unlocked,
          unlockColor: unlocked ? "green" : "red",
        };
      })
    );

  return {
    meta: {
      currentDate: targetDate.toISOString(),
      daysInMonth,
      dayOfMonth,
      daysLeft,
      monthName: MONTHS[targetDate.getMonth()],
      year: targetDate.getFullYear(),
    },
    stats: {
      educationPercent: 0,
      qualityPercent,
      investAmount,
      investTarget: investTarget || 1000,
      daysLeft: appliedChallenge ? appliedChallenge.daysLeft : daysLeft,
      status,
      statusColor: statusCol,
      expectedPercent: Math.round(expectedPercent * 10) / 10,
      actualPercent: qualityPercent,
      daysProgress: appliedChallenge
        ? `${appliedChallenge.day}/${appliedChallenge.days}`
        : `${dayOfMonth}/${daysInMonth}`,
      challenge: appliedChallenge || null,
    },
    overallProgress: {
      monthPercent: Math.round(expectedPercent),
      actualPercent: qualityPercent,
      expectedPercent: Math.round(expectedPercent),
      daysFraction: appliedChallenge
        ? `${appliedChallenge.day}/${appliedChallenge.days}`
        : `${dayOfMonth}/${daysInMonth}`,
    },
    chartData: { shouldBe, cumulative, goals },
    categories: catOut,
    rewards,
  };
}
