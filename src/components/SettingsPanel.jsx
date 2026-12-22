import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import useBackdropClose from "../lib/useBackdropClose";
import { useGoalsStore } from "../store/useGoalsStore";
import { Btn, Divider, SectionLabel, Select, Toggle } from "./ui";
import { initialOf } from "../lib/userInitial";
import ChangePassword from "./ChangePassword";
import { BRAND } from "../lib/brand";
import { CURRENCIES, COUNTRIES } from "../lib/geo";
import { computeStreak, streakLabel } from "../lib/streak";
import { toast } from "../lib/toast";
import { IconChart, IconHelp, IconHome, IconKey, IconMonitor, IconMoon, IconPrint, IconSignOut, IconSun, IconTrash } from "./Icons";
import { useTheme } from "../lib/useTheme";

const go = (hash) => {
  window.location.hash = hash;
};

/**
 * A full-width account action. Big hit area, a tinted icon tile, and a line of
 * plain English about what it actually does.
 */
function ActionButton({ onClick, label, hint, icon, danger = false }) {
  const tone = danger ? "var(--color-danger)" : "var(--color-accent)";
  return (
    <button
      type="button"
      onClick={onClick}
      className="group w-full flex items-center gap-3 rounded-xl px-4 py-3.5 text-left cursor-pointer transition-all btn-lift"
      style={{
        background: danger ? "rgba(var(--danger-rgb), 0.08)" : "rgba(var(--glass-rgb), 0.52)",
        border: `1px solid ${danger ? "rgba(var(--danger-rgb), 0.32)" : "var(--color-border-subtle)"}`,
        boxShadow: "inset 0 1px 0 rgba(var(--edge-rgb), 0.8)",
      }}
      onMouseEnter={(e) => {
        e.currentTarget.style.borderColor = danger ? "rgba(var(--danger-rgb), 0.55)" : "var(--color-accent)";
        e.currentTarget.style.boxShadow = danger
          ? "0 8px 20px -10px rgba(var(--danger-rgb), 0.38)"
          : "0 8px 20px -10px rgba(var(--accent-rgb), 0.38)";
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.borderColor = danger ? "rgba(var(--danger-rgb), 0.32)" : "var(--color-border-subtle)";
        e.currentTarget.style.boxShadow = "inset 0 1px 0 rgba(var(--edge-rgb), 0.8)";
      }}
    >
      <span
        className="grid place-items-center rounded-lg shrink-0"
        style={{
          width: 38,
          height: 38,
          background: danger ? "rgba(var(--danger-rgb), 0.12)" : "var(--color-accent-muted)",
          color: tone,
        }}
        aria-hidden="true"
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-bold text-heading">{label}</span>
        <span className="block text-[11px] text-text-tertiary mt-0.5">{hint}</span>
      </span>
      <span
        className="shrink-0 transition-transform group-hover:translate-x-0.5"
        style={{ color: tone }}
        aria-hidden="true"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <path d="M5 12h14M13 6l6 6-6 6" />
        </svg>
      </span>
    </button>
  );
}

/**
 * Settings: a right-side drawer on desktop, a bottom sheet on mobile.
 * Every preference saves the moment it is changed; the account-level ones
 * (leaderboard visibility, activity) are mirrored to the server.
 */
export default function SettingsPanel({ open, onClose, onOpenTour, onOpenAnalysis, onPrint }) {
  const user = useGoalsStore((s) => s.user);
  const isGuest = useGoalsStore((s) => s.isGuest);
  const settings = useGoalsStore((s) => s.settings);
  const setSettings = useGoalsStore((s) => s.setSettings);
  const logout = useGoalsStore((s) => s.logout);
  const openDialog = useGoalsStore((s) => s.openDialog);
  const openAuth = useGoalsStore((s) => s.openAuth);
  const activityDays = useGoalsStore((s) => s.activityDays);
  const [showPassword, setShowPassword] = useState(false);
  const { preference: themePreference, setPreference: setThemePreference } = useTheme();
  const panelRef = useRef(null);
  const backdrop = useBackdropClose(() => onClose?.());
  const { streak } = computeStreak(activityDays);

  useEffect(() => {
    if (!open) return undefined;
    const body = document.body;
    const prev = body.style.overflow;
    body.style.overflow = "hidden";
    const onKey = (e) => {
      if (e.key === "Escape") onClose?.();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      body.style.overflow = prev;
    };
  }, [open, onClose]);

  if (!open) return null;

  const signedIn = !!user && !isGuest;

  const save = (patch, message) => {
    setSettings(patch);
    if (message) toast(message);
  };

  return createPortal(
    <div
      className="settings-backdrop fixed inset-0 z-[85] flex items-end sm:items-stretch sm:justify-end"
      style={{ background: "var(--scrim)", backdropFilter: "blur(8px)", WebkitBackdropFilter: "blur(8px)" }}
      {...backdrop}
    >
      <aside
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        className="settings-drawer w-full sm:max-w-[420px] h-[92%] sm:h-full flex flex-col overflow-hidden"
        style={{
          background: "linear-gradient(150deg, rgba(var(--glass-rgb), 0.97), rgba(var(--glass-rgb), 0.94))",
          borderLeft: "1px solid rgba(var(--edge-rgb), 0.9)",
          borderTop: "1px solid rgba(var(--edge-rgb), 0.9)",
          borderTopLeftRadius: "var(--radius-lg)",
          borderTopRightRadius: "var(--radius-lg)",
          boxShadow: "inset 0 1px 0 rgba(var(--edge-rgb), 0.98), 0 0 0 1px rgba(var(--shadow-rgb), 0.06), -28px 0 64px -24px rgba(var(--shadow-rgb), 0.40)",
        }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="sm:hidden pt-2 pb-1 flex justify-center shrink-0" aria-hidden="true">
          <span className="block rounded-full" style={{ width: 38, height: 4, background: "var(--color-border-active)" }} />
        </div>

        <div className="flex items-center justify-between px-5 py-3.5 shrink-0" style={{ borderBottom: "1px solid var(--color-border-subtle)" }}>
          <h2 id="settings-title" className="h2 text-heading" style={{ fontSize: 17 }}>
            Settings
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="grid place-items-center w-8 h-8 rounded-lg cursor-pointer"
            style={{ color: "var(--color-text-tertiary)", border: "1px solid var(--color-border-subtle)" }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="grow overflow-y-auto px-5 py-4 flex flex-col gap-6">
          {/* ── Profile ── */}
          <section>
            <SectionLabel>Profile</SectionLabel>
            <div className="flex items-center gap-3">
              <span
                className="grid place-items-center rounded-full shrink-0"
                style={{
                  width: 44,
                  height: 44,
                  background: "var(--color-accent-muted)",
                  border: "1px solid var(--color-accent)",
                  color: "var(--color-accent)",
                  fontWeight: 700,
                  fontSize: 17,
                }}
              >
                {initialOf(isGuest ? { name: "Guest" } : user)}
              </span>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-heading truncate">
                  {isGuest ? "Guest" : user?.name || "No name yet"}
                </p>
                <p className="text-[11px] text-text-tertiary truncate">
                  {isGuest ? "Saved on this device only" : user?.email}
                </p>
              </div>
              <span
                className="ml-auto text-[10px] font-bold px-2 py-1 rounded-full shrink-0"
                style={{ background: "var(--color-accent-muted)", color: "var(--color-accent)" }}
                title={streakLabel(streak)}
              >
                {streak ? `${streak}-day streak` : "no streak"}
              </span>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1">
                <span className="text-[10px] text-text-tertiary">Country</span>
                <Select
                  value={settings.country || "OTHER"}
                  onChange={(v) => {
                    const c = COUNTRIES.find((x) => x.code === v);
                    save({ country: v, currency: c?.currency || settings.currency }, "Country saved");
                  }}
                >
                  {COUNTRIES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[10px] text-text-tertiary">Currency</span>
                <Select value={settings.currency || "USD"} onChange={(v) => save({ currency: v }, "Currency saved")}>
                  {CURRENCIES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.code}
                    </option>
                  ))}
                </Select>
              </label>
            </div>

            <label className="flex flex-col gap-1 mt-2">
              <span className="text-[10px] text-text-tertiary">Phone</span>
              <input
                value={settings.phone || ""}
                onChange={(e) => setSettings({ phone: e.target.value })}
                placeholder="+212 6 00 00 00 00"
                inputMode="tel"
                className="w-full bg-sunken text-heading text-sm rounded-lg px-3 py-2 outline-none"
                style={{ border: "1px solid var(--color-border-subtle)" }}
              />
            </label>

            <div className="mt-4 flex flex-col gap-2.5">
              {signedIn && settings.authProvider !== "google" ? (
                showPassword ? (
                  <div className="flex flex-col gap-3 rounded-xl p-3.5" style={{ background: "var(--color-sunken)", border: "1px solid var(--color-border-subtle)" }}>
                    <ChangePassword />
                    <Btn variant="ghost" size="sm" onClick={() => setShowPassword(false)} className="self-start">
                      Close
                    </Btn>
                  </div>
                ) : (
                  <ActionButton
                    onClick={() => setShowPassword(true)}
                    label="Change password"
                    hint="Set a new one and sign out other devices"
                    icon={<IconKey size={17} />}
                  />
                )
              ) : null}

              {signedIn ? (
                <ActionButton
                  onClick={() => {
                    onClose?.();
                    logout();
                  }}
                  label="Sign out"
                  hint="Your progress stays saved to your account"
                  icon={<IconSignOut size={17} />}
                  danger
                />
              ) : (
                <ActionButton
                  onClick={() => {
                    onClose?.();
                    openAuth();
                  }}
                  label="Log in or sign up"
                  hint="Sync this month to every device"
                  icon={<IconKey size={17} />}
                />
              )}
            </div>
          </section>

          <Divider />

          {/* ── Appearance ── */}
          <section>
            <SectionLabel>Appearance</SectionLabel>
            <div
              role="group"
              aria-label="Theme"
              className="grid grid-cols-3 gap-1 p-1 rounded-xl"
              style={{ background: "var(--color-sunken)", border: "1px solid var(--color-border-subtle)" }}
            >
              {[
                { id: "light", label: "Light", Icon: IconSun },
                { id: "dark", label: "Dark", Icon: IconMoon },
                { id: "system", label: "System", Icon: IconMonitor },
              ].map(({ id, label, Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setThemePreference(id)}
                  aria-pressed={themePreference === id}
                  className="h-10 sm:h-9 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                  style={
                    themePreference === id
                      ? { background: "var(--color-accent)", color: "var(--color-on-accent)" }
                      : { color: "var(--color-text-secondary)" }
                  }
                >
                  <Icon size={14} />
                  {label}
                </button>
              ))}
            </div>
          </section>

          <Divider />

          {/* ── This month — occasional actions, kept out of the sticky deck ── */}
          <section>
            <SectionLabel>This month</SectionLabel>
            <div className="flex flex-col gap-2.5">
              <ActionButton
                onClick={() => {
                  onClose?.();
                  onOpenAnalysis?.();
                }}
                label="Month analysis"
                hint="How the month is tracking against pace"
                icon={<IconChart size={17} />}
              />
              <ActionButton
                onClick={() => {
                  onClose?.();
                  onPrint?.();
                }}
                label="Print this month"
                hint="A clean one-page report for the wall"
                icon={<IconPrint size={17} />}
              />
            </div>
          </section>

          <Divider />

          {/* ── Reminders ── */}
          <section className="flex flex-col gap-3.5">
            <SectionLabel>Reminders</SectionLabel>
            <p className="text-[11px] text-text-tertiary -mt-1">
              Your choice is saved now. Email sending switches on with the reminder service, and you
              will get a note before the first one goes out.
            </p>
            <Toggle
              id="pl-reminders"
              label="Daily reminder"
              hint="A nudge in the evening if the day is still empty."
              checked={!!settings.emailReminders}
              onChange={(v) => save({ emailReminders: v })}
            />
            <Toggle
              id="pl-weekly"
              label="Weekly recap"
              hint="Where the month stands, every Sunday."
              checked={!!settings.emailWeekly}
              onChange={(v) => save({ emailWeekly: v })}
            />
            <Toggle
              id="pl-month"
              label="Month in review"
              hint="Your final numbers when the month closes."
              checked={!!settings.emailMonth}
              onChange={(v) => save({ emailMonth: v })}
            />
          </section>

          <Divider />

          {/* ── Privacy ── */}
          <section>
            <SectionLabel>Privacy</SectionLabel>
            <Toggle
              id="pl-hide-board"
              label="Hide me from the leaderboard"
              hint="Your row disappears for everyone. Your streak is kept."
              checked={!!settings.hideFromLeaderboard}
              onChange={(v) => save({ hideFromLeaderboard: v }, v ? "Hidden from the leaderboard" : "Visible on the leaderboard")}
            />
          </section>

          <Divider />

          {/* ── Help ── */}
          <section>
            <SectionLabel>Help</SectionLabel>
            <div className="flex flex-col gap-2.5">
              <ActionButton
                onClick={() => {
                  onClose?.();
                  onOpenTour?.();
                }}
                label={`How to use ${BRAND.name}`}
                hint="A short walkthrough of the dashboard"
                icon={<IconHelp size={17} />}
              />
              <ActionButton
                onClick={() => {
                  onClose?.();
                  go("#/");
                }}
                label="Visit main site"
                hint="Pricing, FAQ and the full story"
                icon={<IconHome size={17} />}
              />
            </div>
          </section>

          <Divider />

          {/* ── Danger zone ── */}
          <section>
            <SectionLabel>Danger zone</SectionLabel>
            <ActionButton
              onClick={() => openDialog({ type: "delete-account" })}
              label="Delete account"
              hint="Removes your goals, progress and streak for good"
              icon={<IconTrash size={17} />}
              danger
            />
          </section>
        </div>
      </aside>
    </div>,
    document.body
  );
}
