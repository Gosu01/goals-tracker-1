import { describe, expect, it } from "vitest";
import {
  BLOCK_COLORS,
  TYPE_COLORS,
  clamp,
  dayKey,
  dispOfMin,
  hourLabel,
  minOfDisp,
  mondayOf,
  pad2,
  parseDay,
  repeatInstances,
  ringHours,
  snap,
  taskOptions,
  toMin,
  topPct,
} from "./planUtils";

describe("plan time helpers", () => {
  it("maps the wrapped 24h day strip correctly", () => {
    expect(dispOfMin(60)).toBe(0);
    expect(dispOfMin(0)).toBe(1380);
    expect(minOfDisp(0)).toBe(60);
    expect(minOfDisp(1380)).toBe(0);
    expect(topPct(60)).toBe(0);
    expect(topPct(0)).toBeCloseTo((1380 / 1440) * 100);
    expect(ringHours[0]).toBe(1);
    expect(ringHours[23]).toBe(0);
  });

  it("formats hour labels and parses times", () => {
    expect(hourLabel(0)).toBe("00:00");
    expect(hourLabel(24)).toBe("00:00");
    expect(hourLabel(1)).toBe("01:00 am");
    expect(hourLabel(12)).toBe("12:00 pm");
    expect(hourLabel(13)).toBe("01:00 pm");
    expect(toMin("09:30")).toBe(570);
    expect(toMin("")).toBe(0);
    expect(pad2(4)).toBe("04");
  });

  it("snaps and clamps minutes to the grid", () => {
    expect(snap(9)).toBe(10);
    expect(snap(8, 15)).toBe(15);
    expect(clamp(140, 0, 120)).toBe(120);
    expect(clamp(-5, 0, 120)).toBe(0);
  });

  it("handles local date keys and Monday weeks", () => {
    const d = parseDay("2026-01-07"); // Wednesday
    expect(dayKey(d)).toBe("2026-01-07");
    expect(dayKey(mondayOf(d))).toBe("2026-01-05");
    expect(dayKey(mondayOf(new Date(2026, 0, 4)))).toBe("2025-12-29"); // Sunday
  });
});

describe("repeatInstances", () => {
  const win = (a, b) => [parseDay(a), parseDay(b)];

  it("returns only the row date for a one-off task", () => {
    const row = { date: "2026-01-07", repeat: "today" };
    expect(repeatInstances(row, ...win("2026-01-01", "2026-01-31"))).toEqual(["2026-01-07"]);
    expect(repeatInstances(row, ...win("2026-01-08", "2026-01-31"))).toEqual([]);
  });

  it("repeats daily inside the window", () => {
    const row = { date: "2026-01-05", repeat: "daily" };
    expect(repeatInstances(row, ...win("2026-01-05", "2026-01-08"))).toEqual([
      "2026-01-05",
      "2026-01-06",
      "2026-01-07",
      "2026-01-08",
    ]);
  });

  it("repeats weekly on the selected weekdays (0=Mon)", () => {
    const row = { date: "2026-01-05", repeat: "weekly", repeatDay: [0, 2] };
    expect(repeatInstances(row, ...win("2026-01-05", "2026-01-18"))).toEqual([
      "2026-01-05",
      "2026-01-07",
      "2026-01-12",
      "2026-01-14",
    ]);
  });

  it("returns the full Monday-Sunday week for thisweek", () => {
    const row = { date: "2026-01-07", repeat: "thisweek" };
    expect(repeatInstances(row, ...win("2026-01-05", "2026-01-11"))).toEqual([
      "2026-01-05",
      "2026-01-06",
      "2026-01-07",
      "2026-01-08",
      "2026-01-09",
      "2026-01-10",
      "2026-01-11",
    ]);
  });

  it("clamps monthly repeats to the end of shorter months", () => {
    const row = { date: "2026-01-31", repeat: "monthly" };
    expect(repeatInstances(row, ...win("2026-01-01", "2026-03-31"))).toEqual([
      "2026-01-31",
      "2026-02-28",
      "2026-03-31",
    ]);
  });
});

describe("taskOptions", () => {
  it("skips tombstoned actions/results and keeps stable keys", () => {
    const cats = [
      {
        id: "c1",
        name: "Health",
        actions: [{ label: "Run" }, { label: "Old", _deleted: true }],
        results: [{ label: "Weight" }],
      },
      { id: "c2", label: "Work", actions: [{ label: "Ship" }], results: [] },
    ];
    const opts = taskOptions(cats);
    expect(opts.map((o) => o.key)).toEqual(["c1::action::0", "c1::result::0", "c2::action::0"]);
    expect(opts.map((o) => o.catName)).toEqual(["Health", "Health", "Work"]);
    expect(opts[0]).toMatchObject({ type: "action", idx: 0, label: "Run" });
    expect(opts[1]).toMatchObject({ type: "result", idx: 0, label: "Weight" });
  });
});

describe("plan palette", () => {
  it("uses unique accessible palette entries", () => {
    expect(TYPE_COLORS).toEqual({ action: "#0B7C73", result: "#2B6F96" });
    expect(BLOCK_COLORS.length).toBeGreaterThanOrEqual(16);
    expect(new Set(BLOCK_COLORS).size).toBe(BLOCK_COLORS.length);
    for (const c of BLOCK_COLORS) expect(c).toMatch(/^#[0-9A-F]{6}$/);
  });
});
