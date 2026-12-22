import { useTheme } from "../lib/useTheme";
import { IconMoon, IconSun } from "./Icons";

/** Compact light/dark switch. The 3-way System preference lives in Settings. */
export default function ThemeToggle({ className = "" }) {
  const { resolved, setPreference } = useTheme();
  const isDark = resolved === "dark";
  const next = isDark ? "light" : "dark";
  return (
    <button
      type="button"
      onClick={() => setPreference(next)}
      className={`nav-btn theme-toggle ${className}`}
      aria-label={`Switch to ${next} theme`}
      title={`Switch to ${next} theme`}
    >
      <span className="nav-btn-icon" aria-hidden="true">
        {isDark ? <IconSun size={14} /> : <IconMoon size={14} />}
      </span>
    </button>
  );
}
