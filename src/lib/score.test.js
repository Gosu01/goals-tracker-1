import { describe, expect, it } from "vitest";
import {
  actionPct,
  aggregateResultsPct,
  calculateDashboardState,
  categoryPct,
  categoryWeightsSum,
  checkRewardUnlock,
  computeOverallPct,
  expectedPct,
  resultPct,
  statusColor,
  statusOf,
} from "./score";
import * as server from "../../server/src/lib/calc.js";

const at = (y, m, d) => new Date(y, m - 1, d, 12, 0, 0);

const fixture = [
  {
    id: "finance",
    name: "Finance",
    dotColor: "gold",
    sortOrder: 0,
    expanded: true,
    fullWidth: true,
    actions: [
      { id: "a1", label: "Budget", current: 50, target: 100, weight: 60 },
      { id: "a2", label: "Daily review", current: 1, target: 2, weight: 40, resetType: "daily" },
    ],
    results: [
      { id: "r1", label: "Revenue", current: 610, target: 1000, weight: 100, unit: "$" },
    ],
    rewards: [
      { id: "rw1", name: "Score 55", cost: 50, thresholdType: "score", period: "monthly" },
      { id: "rw2", name: "Score 80", cost: 80, thresholdType: "score", period: "monthly" },
      { id: "rw3", name: "Budget half", cost: 0, thresholdType: "action", linkedActionId: "a1", linkedPercent: 50 },
      { id: "rw4", name: "Revenue 60%", cost: 0, thresholdType: "result", linkedResultId: "r1", linkedPercent: 60 },
      { id: "rw5", name: "Revenue $500", cost: 500, thresholdType: "revenue" },
    ],
  },
  {
    id: "health",
    name: "Health",
    dotColor: "green",
    sortOrder: 1,
    expanded: true,
    actions: [{ id: "a3", label: "Gym", current: 3, target: 4, weight: 100 }],
    results: [{ id: "r3", label: "Weight", current: 80, target: 75, weight: 100, unit: "kg", invert: true }],
    rewards: [{ id: "rw6", name: "Gym complete", cost: 0, thresholdType: "weekly" }],
  },
  {
    id: "rewards",
    name: "Rewards",
    dotColor: "pink",
    sortOrder: 2,
    isRewards: true,
    actions: [],
    results: [],
    rewards: [],
  },
];

const colorNames = {
  "#0B7C73": "turquoise",
  "#B4234F": "red",
  "#55706A": "grey",
};

function normalizeColors(value) {
  if (typeof value === "string") return colorNames[value] || value;
  if (Array.isArray(value)) return value.map(normalizeColors);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, normalizeColors(v)]));
  }
  return value;
}

describe("score math matches the server calculation engine", () => {
  it("clamps action and result progress", () => {
    expect(actionPct({ current: 150, target: 100 })).toBe(100);
    expect(actionPct({ current: 5, target: 0 })).toBe(0);
    expect(actionPct({ current: 25, target: 100 })).toBe(25);
    expect(actionPct({ current: 25, target: 100 })).toBe(server.calculateActionPercent({ current: 25, target: 100 }));

    expect(resultPct({ current: 45, target: 60 })).toBe(75);
    expect(resultPct({ current: 45, target: 0 })).toBe(0);
    expect(resultPct({ current: 80, target: 75, invert: true })).toBe(
      server.calculateResultPercent({ current: 80, target: 75, invert: true })
    );
    expect(resultPct({ current: 70, target: 75, invert: true })).toBe(100);
  });

  it("computes weighted category, overall and aggregate results scores identically", () => {
    const finance = fixture[0];
    const health = fixture[1];
    expect(categoryPct(finance)).toBeCloseTo(server.calculateCategoryPercent(finance), 10);
    expect(categoryPct(health)).toBeCloseTo(server.calculateCategoryPercent(health), 10);
    expect(computeOverallPct(fixture)).toBeCloseTo(server.calculateOverallQuality(fixture), 10);
    expect(aggregateResultsPct(fixture)).toBeCloseTo(server.aggregateResultsPct(fixture), 10);
    expect(categoryWeightsSum(finance)).toBe(server.categoryWeightsSum(finance));
  });

  it("ignores tombstoned actions and results on the client", () => {
    const cat = {
      actions: [
        { current: 100, target: 100, weight: 50 },
        { current: 0, target: 100, weight: 100, _deleted: true },
      ],
      results: [{ current: 10, target: 20, weight: 50, _deleted: true }],
    };
    expect(categoryPct(cat)).toBe(100);
    expect(categoryWeightsSum(cat)).toBe(50);
  });

  it("uses identical status thresholds", () => {
    const cases = [
      [60, 50, "AHEAD"],
      [53, 50, "AHEAD"],
      [50, 50, "ON TRACK"],
      [48, 50, "ON TRACK"],
      [47, 50, "BEHIND"],
      [46, 50, "BEHIND"],
      [10, 50, "BEHIND"],
    ];
    for (const [actual, expected, label] of cases) {
      expect(statusOf(actual, expected)).toBe(label);
      expect(server.getStatus(actual, expected)).toBe(label);
    }
  });

  it("maps semantic statuses to accessible light-theme colors", () => {
    expect(statusColor("AHEAD")).toBe("#0B7C73");
    expect(statusColor("BEHIND")).toBe("#B4234F");
    expect(statusColor("ON TRACK")).toBe("#55706A");
    expect(statusColor(60, 50)).toBe("#0B7C73");
    expect(statusColor(10, 50)).toBe("#B4234F");
    expect(statusColor(50, 50)).toBe("#55706A");
  });

  it("computes expected pace from the viewed date, not today", () => {
    expect(expectedPct(at(2026, 2, 14))).toBe(50);
    expect(expectedPct(at(2026, 4, 10))).toBeCloseTo((10 / 30) * 100, 10);
  });
});

describe("reward unlock rules", () => {
  it("matches the server for score, action, result, revenue and period thresholds", () => {
    const dashboardServer = server.calculateDashboardState(fixture, at(2026, 2, 14), 0);
    const unlockedServer = Object.fromEntries(dashboardServer.rewards.map((r) => [r.id, r.unlocked]));

    const interim = {
      categories: fixture,
      stats: { qualityPercent: Math.round(computeOverallPct(fixture)) },
    };
    const unlockedClient = Object.fromEntries(
      fixture.flatMap((c) => c.rewards || []).map((r) => [r.id, checkRewardUnlock(r, interim)])
    );

    expect(unlockedClient.rw1).toBe(true);
    expect(unlockedClient.rw2).toBe(false);
    expect(unlockedClient.rw3).toBe(true);
    expect(unlockedClient.rw4).toBe(true);
    expect(unlockedClient.rw5).toBe(true);
    expect(unlockedClient.rw6).toBe(false);
    expect(unlockedServer).toEqual(unlockedClient);
  });

  it("treats a claimed reward as unlocked and an empty daily set as locked", () => {
    expect(checkRewardUnlock({ claimed: true, threshold: 100 }, { categories: [], stats: { qualityPercent: 0 } })).toBe(true);
    expect(checkRewardUnlock({ thresholdType: "daily" }, { categories: [], stats: { qualityPercent: 0 } })).toBe(false);
  });
});

describe("dashboard state", () => {
  it("matches the server payload (ignoring color formatting) for the same date", () => {
    const date = at(2026, 2, 14);
    const client = normalizeColors(calculateDashboardState(fixture, date, 0));
    const serverState = normalizeColors(server.calculateDashboardState(fixture, date, 0));

    expect(client.meta).toEqual(serverState.meta);
    expect(client.stats).toEqual(serverState.stats);
    expect(client.overallProgress).toEqual(serverState.overallProgress);
    expect(client.rewards).toEqual(serverState.rewards);
    expect(client.categories).toEqual(serverState.categories);
    expect(client.chartData).toEqual(serverState.chartData);
  });

  it("keeps sortOrder and fullWidth in the client category projection", () => {
    const state = calculateDashboardState(fixture, at(2026, 2, 14), 0);
    expect(state.categories[0]).toMatchObject({ id: "finance", sortOrder: 0, fullWidth: true });
    expect(state.categories[1]).toMatchObject({ id: "health", sortOrder: 1, fullWidth: false });
  });

  it("derives the expected percentage from the displayed month", () => {
    const client = calculateDashboardState(fixture, at(2026, 2, 14), 0);
    expect(client.meta.dayOfMonth).toBe(14);
    expect(client.meta.daysInMonth).toBe(28);
    expect(client.stats.expectedPercent).toBe(50);
  });
});
