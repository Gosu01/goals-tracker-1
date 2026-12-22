// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { useGoalsStore } from "./useGoalsStore";

function makeAction(overrides = {}) {
  return {
    id: "a1",
    label: "Workout",
    current: 0,
    target: 10,
    weight: 100,
    actionType: "count",
    resetType: "monthly",
    ...overrides,
  };
}

function seedState(overrides = {}) {
  const categories = [
    {
      id: "cat-1",
      name: "Health",
      dotColor: "green",
      expanded: true,
      isRewards: false,
      actions: [makeAction()],
      results: [{ id: "r1", label: "Run", current: 0, target: 10, weight: 0, unit: "km" }],
      rewards: [],
    },
    {
      id: "cat-2",
      name: "Finance",
      dotColor: "gold",
      expanded: true,
      isRewards: false,
      actions: [],
      results: [{ id: "r2", label: "Revenue", current: 0, target: 100, weight: 100, unit: "$" }],
      rewards: [],
    },
  ];
  useGoalsStore.setState({
    isGuest: true,
    user: null,
    isServerBacked: false,
    bootstrapped: true,
    categories,
    undoStack: [],
    undoPrev: undefined,
    progressLogs: [],
    pendingMutations: [],
    activityDays: {},
    monthOffset: 0,
    ...overrides,
  });
  return categories;
}

beforeEach(() => {
  localStorage.clear();
  seedState();
});

describe("goal store actions", () => {
  it("adds a category immutably and derives the dashboard", () => {
    const before = useGoalsStore.getState().categories;
    useGoalsStore.getState().addCategory({ name: "Study", dotColor: "blue" });
    const after = useGoalsStore.getState().categories;
    expect(after).toHaveLength(before.length + 1);
    expect(after[0]).toBe(before[0]);
    expect(after[after.length - 1]).toMatchObject({ name: "Study", dotColor: "blue", expanded: true });
    expect(useGoalsStore.getState().undoStack).toHaveLength(1);
  });

  it("increments an action, updates the dashboard score and logs today", () => {
    useGoalsStore.getState().incrementAction("cat-1", 0, 5);
    const state = useGoalsStore.getState();
    expect(state.categories[0].actions[0].current).toBe(5);
    expect(state.dashboard.stats.qualityPercent).toBe(50);
    expect(state.dashboard.categories[0].actions[0].percent).toBe(50);
    expect(state.progressLogs).toHaveLength(1);
    expect(state.progressLogs[0]).toMatchObject({ qualityScore: 50 });
    expect(Object.keys(state.activityDays)).toHaveLength(1);
  });

  it("clamps action progress to the target and never drops below zero", () => {
    useGoalsStore.getState().incrementAction("cat-1", 0, 99);
    expect(useGoalsStore.getState().categories[0].actions[0].current).toBe(10);
    useGoalsStore.getState().incrementAction("cat-1", 0, -50);
    expect(useGoalsStore.getState().categories[0].actions[0].current).toBe(0);
  });

  it("undoes and redoes the last edit without mutating earlier state", () => {
    const initial = useGoalsStore.getState().categories;
    useGoalsStore.getState().incrementAction("cat-1", 0, 3);
    const edited = useGoalsStore.getState().categories;
    expect(edited).not.toBe(initial);
    expect(initial[0].actions[0].current).toBe(0);

    expect(useGoalsStore.getState().undo()).toBe(true);
    expect(useGoalsStore.getState().categories[0].actions[0].current).toBe(0);
    expect(useGoalsStore.getState().dashboard.stats.qualityPercent).toBe(0);

    expect(useGoalsStore.getState().redo()).toBe(true);
    expect(useGoalsStore.getState().categories[0].actions[0].current).toBe(3);
  });

  it("resets daily actions once the local day has rolled over", () => {
    seedState({
      categories: [
        {
          id: "cat-1",
          name: "Health",
          dotColor: "green",
          expanded: true,
          isRewards: false,
          actions: [
            makeAction({
              resetType: "daily",
              current: 1,
              target: 1,
              lastResetAt: new Date(Date.now() - 48 * 3600 * 1000).toISOString(),
            }),
          ],
          results: [],
          rewards: [],
        },
      ],
    });
    useGoalsStore.getState().checkDailyResets();
    expect(useGoalsStore.getState().categories[0].actions[0].current).toBe(0);
    const stamped = useGoalsStore.getState().categories[0].actions[0].lastResetAt;
    expect(stamped).toBeTruthy();
    expect(new Date(stamped).getDate()).toBe(new Date().getDate());
  });

  it("does not reset a daily action that was already stamped today", () => {
    const today = new Date();
    const midnight = new Date(today.getFullYear(), today.getMonth(), today.getDate()).toISOString();
    seedState({
      categories: [
        {
          id: "cat-1",
          name: "Health",
          dotColor: "green",
          expanded: true,
          isRewards: false,
          actions: [makeAction({ resetType: "daily", current: 1, target: 1, lastResetAt: midnight })],
          results: [],
          rewards: [],
        },
      ],
    });
    useGoalsStore.getState().checkDailyResets();
    expect(useGoalsStore.getState().categories[0].actions[0].current).toBe(1);
  });

  it("claims and unclaims a reward immutably", () => {
    seedState({
      categories: [
        {
          id: "cat-1",
          name: "Rewards",
          dotColor: "pink",
          expanded: true,
          isRewards: true,
          actions: [],
          results: [],
          rewards: [
            {
              id: "rw1",
              name: "Coffee",
              cost: 10,
              threshold: 10,
              thresholdType: "score",
              period: "monthly",
              claimed: false,
            },
          ],
        },
      ],
    });
    useGoalsStore.getState().claimReward("rw1");
    expect(useGoalsStore.getState().categories[0].rewards[0].claimed).toBe(true);
    useGoalsStore.getState().unclaimReward("rw1");
    expect(useGoalsStore.getState().categories[0].rewards[0].claimed).toBe(false);
  });
});
