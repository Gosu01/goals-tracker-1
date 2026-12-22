import { useSyncExternalStore } from "react";
import { getThemeState, initTheme, setThemePreference, subscribeTheme } from "./theme";

export function useTheme() {
  initTheme();
  const { preference, resolved } = useSyncExternalStore(
    subscribeTheme,
    getThemeState,
    () => ({ preference: "system", resolved: "light" })
  );
  return {
    preference,
    resolved,
    isDark: resolved === "dark",
    setPreference: setThemePreference,
    toggle: () => setThemePreference(resolved === "dark" ? "light" : "dark"),
  };
}
