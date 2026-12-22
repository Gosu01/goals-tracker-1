// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { scopeKey, setIdentityScope } from "./storageScope";
import {
  DAYS_BASE,
  NOTES_BASE,
  archiveInto,
  dayLabel,
  isDayKey,
  loadDayRec,
  loadNotes,
  monthDays,
  monthKey,
  seededDatesToDrop,
  todayKeyOf,
} from "./notesStorage";
import { makeExampleDays } from "./seedExamples";

beforeEach(() => {
  localStorage.clear();
  setIdentityScope("guest");
});

describe("notes storage helpers", () => {
  it("builds month keys and day counts incl. leap years", () => {
    expect(monthKey(2026, 2)).toBe("2026-02");
    expect(monthDays("2024-02")).toBe(29);
    expect(monthDays("2026-02")).toBe(28);
    expect(monthDays("2026-04")).toBe(30);
    expect(monthDays("bad")).toBe(30);
    expect(isDayKey("2026-12-22")).toBe(true);
    expect(isDayKey("22-12-2026")).toBe(false);
  });

  it("formats ordinals correctly", () => {
    expect(dayLabel("2026-01-01")).toBe("January 1st, 2026");
    expect(dayLabel("2026-01-02")).toBe("January 2nd, 2026");
    expect(dayLabel("2026-01-03")).toBe("January 3rd, 2026");
    expect(dayLabel("2026-01-11")).toBe("January 11th, 2026");
    expect(dayLabel("2026-01-12")).toBe("January 12th, 2026");
    expect(dayLabel("2026-01-13")).toBe("January 13th, 2026");
    expect(dayLabel("2026-01-22")).toBe("January 22nd, 2026");
    expect(dayLabel("nope")).toBe("");
  });

  it("loads scoped notes and drops malformed entries", () => {
    localStorage.setItem(scopeKey(NOTES_BASE), JSON.stringify([{ id: "1", text: "Read" }, null, { id: "2", text: 7 }]));
    expect(loadNotes()).toEqual([{ id: "1", text: "Read" }]);
    localStorage.setItem(scopeKey(NOTES_BASE), "{broken");
    expect(loadNotes()).toEqual([]);
  });

  it("migrates legacy unscoped notes into the active identity", () => {
    localStorage.setItem(NOTES_BASE, JSON.stringify([{ id: "a", text: "Legacy note", done: false }]));
    expect(loadNotes()).toEqual([{ id: "a", text: "Legacy note", done: false }]);
  });

  it("keeps identities isolated", () => {
    setIdentityScope("guest");
    localStorage.setItem(scopeKey(NOTES_BASE), JSON.stringify([{ id: "g", text: "Guest" }]));
    setIdentityScope("me@example.com");
    localStorage.setItem(scopeKey(NOTES_BASE), JSON.stringify([{ id: "u", text: "Mine" }]));
    expect(loadNotes().map((n) => n.text)).toEqual(["Mine"]);
    setIdentityScope("guest");
    expect(loadNotes().map((n) => n.text)).toEqual(["Guest"]);
  });

  it("loads day history or falls back to a clean record", () => {
    const today = todayKeyOf();
    expect(loadDayRec()).toEqual({ lastDay: today, map: {}, seeded: false });
    localStorage.setItem(scopeKey(DAYS_BASE), JSON.stringify({ lastDay: "2026-12-22", map: { "2026-12-21": [{ id: "1", text: "Walk", done: true }] }, seeded: true }));
    expect(loadDayRec()).toEqual({ lastDay: "2026-12-22", map: { "2026-12-21": [{ id: "1", text: "Walk", done: true }] }, seeded: true });
    localStorage.setItem(scopeKey(DAYS_BASE), "{broken");
    expect(loadDayRec()).toEqual({ lastDay: today, map: {}, seeded: false });
  });

  it("archives immutable copies of a checklist for one day", () => {
    const list = [{ id: "1", text: "Read", done: true }, { id: "2", text: "Walk" }];
    const rec = { lastDay: "2026-12-22", map: { "2026-12-20": [{ id: "x", text: "Old", done: false }] }, seeded: false };
    const next = archiveInto(rec, list, "2026-12-22");
    expect(next["2026-12-22"]).toEqual([{ id: "1", text: "Read", done: true }, { id: "2", text: "Walk", done: false }]);
    expect(next["2026-12-20"]).toEqual(rec.map["2026-12-20"]);
    expect(next).not.toBe(rec);
    expect(archiveInto(rec, [], "2026-12-22")).toEqual(rec.map);
    expect(archiveInto(null, list, "")).toEqual({});
  });

  it("prunes only old seeded demo days for seeded records", () => {
    const seededMap = makeExampleDays({ months: 1 });
    const custom = { "2000-01-01": [{ id: "x", text: "My own day", done: true }] };
    const map = { ...seededMap, ...custom };
    expect(seededDatesToDrop(map, false)).toEqual([]);
    const dropped = seededDatesToDrop(map, true);
    expect(dropped.length).toBeGreaterThan(0);
    expect(dropped).not.toContain("2000-01-01");
    for (const day of dropped) {
      expect(isDayKey(day)).toBe(true);
      expect(day < todayKeyOf()).toBe(true);
      expect(seededMap[day]).toBeDefined();
    }
  });
});
