// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let prefersDark = false;
let mediaListener = null;

function mockMatchMedia() {
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches: query === "(prefers-color-scheme: dark)" ? prefersDark : false,
    media: query,
    addEventListener: (event, cb) => {
      if (event === "change") mediaListener = cb;
    },
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

async function loadTheme() {
  vi.resetModules();
  return import("./theme");
}

beforeEach(() => {
  prefersDark = false;
  mediaListener = null;
  localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
  document.documentElement.style.colorScheme = "";
  document.head.innerHTML = '<meta name="theme-color" content="#EAF4F1" />';
  mockMatchMedia();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("theme preference", () => {
  it("defaults to system and applies dark when the OS prefers dark", async () => {
    prefersDark = true;
    const theme = await loadTheme();
    theme.initTheme();
    expect(theme.getThemeState()).toEqual({ preference: "system", resolved: "dark" });
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.style.colorScheme).toBe("dark");
    expect(document.querySelector('meta[name="theme-color"]').getAttribute("content")).toBe("#071614");
  });

  it("defaults to light when the OS has no dark preference", async () => {
    const theme = await loadTheme();
    theme.initTheme();
    expect(theme.getThemeState()).toEqual({ preference: "system", resolved: "light" });
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.querySelector('meta[name="theme-color"]').getAttribute("content")).toBe("#EAF4F1");
  });

  it("stores an explicit dark choice and notifies subscribers", async () => {
    const theme = await loadTheme();
    theme.initTheme();
    const cb = vi.fn();
    const off = theme.subscribeTheme(cb);
    theme.setThemePreference("dark");
    expect(localStorage.getItem(theme.THEME_KEY)).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(theme.getThemeState()).toEqual({ preference: "dark", resolved: "dark" });
    expect(cb).toHaveBeenCalledTimes(1);
    off();
    theme.setThemePreference("light");
    expect(cb).toHaveBeenCalledTimes(1);
    expect(document.documentElement.dataset.theme).toBe("light");
  });

  it("follows live OS changes only while preference is system", async () => {
    const theme = await loadTheme();
    theme.initTheme();
    theme.setThemePreference("system");
    expect(document.documentElement.dataset.theme).toBe("light");
    prefersDark = true;
    mediaListener?.({ matches: true });
    expect(theme.getThemeState().resolved).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");

    theme.setThemePreference("light");
    prefersDark = false;
    mediaListener?.({ matches: false });
    prefersDark = true;
    mediaListener?.({ matches: true });
    expect(theme.getThemeState().resolved).toBe("light");
    expect(document.documentElement.dataset.theme).toBe("light");
  });

  it("treats unknown stored values as system", async () => {
    localStorage.setItem("paceline-theme", "neon");
    prefersDark = true;
    const theme = await loadTheme();
    theme.initTheme();
    expect(theme.getThemeState()).toEqual({ preference: "system", resolved: "dark" });
  });

  it("reacts to storage events from another tab", async () => {
    const theme = await loadTheme();
    theme.initTheme();
    localStorage.setItem("paceline-theme", "dark");
    window.dispatchEvent(new StorageEvent("storage", { key: "paceline-theme", newValue: "dark" }));
    expect(theme.getThemeState()).toEqual({ preference: "dark", resolved: "dark" });
    expect(document.documentElement.dataset.theme).toBe("dark");
  });
});
