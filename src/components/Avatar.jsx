import { useGoalsStore } from "../store/useGoalsStore";
import { computeStreak } from "../lib/streak";
import { initialOf } from "../lib/userInitial";
import { IconFlame } from "./Icons";

/**
 * The circle in the top-right. Initial on an accent-tinted background, and it
 * opens Settings. The streak sits right beside it.
 */
export default function Avatar({ onClick, showStreak = true }) {
  const user = useGoalsStore((s) => s.user);
  const isGuest = useGoalsStore((s) => s.isGuest);
  const activityDays = useGoalsStore((s) => s.activityDays);
  const { streak } = computeStreak(activityDays);

  const name = isGuest ? "Guest" : user?.name || user?.email || "Account";

  return (
    <div className="flex items-center gap-2">
      {showStreak && streak > 0 ? (
        <span
          className="inline-flex items-center gap-1 px-2 h-7 rounded-full text-[11px] font-bold"
          style={{
            background: "var(--color-accent-muted)",
            color: "var(--color-accent)",
            border: "1px solid rgba(var(--accent-rgb), 0.22)",
          }}
          title={`${streak}-day streak`}
        >
          <IconFlame size={12} />
          {streak}
        </span>
      ) : null}

      <button
        type="button"
        onClick={onClick}
        aria-label={`Settings for ${name}`}
        title={name}
        className="grid place-items-center rounded-full cursor-pointer transition-transform hover:scale-105"
        style={{
          width: 32,
          height: 32,
          background: "var(--color-accent-muted)",
          border: "1px solid var(--color-accent)",
          color: "var(--color-accent)",
          fontWeight: 700,
          fontSize: 13,
          boxShadow: "inset 0 1px 0 rgba(var(--edge-rgb), 0.7), 0 4px 10px -4px rgba(var(--accent-rgb), 0.30)",
        }}
      >
        {initialOf(isGuest ? { name: "Guest" } : user)}
      </button>
    </div>
  );
}
