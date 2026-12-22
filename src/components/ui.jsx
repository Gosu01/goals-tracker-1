import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { dismissToast, subscribe } from "../lib/toast";

/**
 * The small set of atoms every new screen shares, built from the existing
 * theme tokens (the app already had a look — these reuse it rather than
 * inventing a second one).
 */

export function Btn({
  children,
  onClick,
  type = "button",
  variant = "primary",
  size = "md",
  disabled = false,
  busy = false,
  className = "",
  title,
  ariaLabel,
}) {
  const base =
    "inline-flex items-center justify-center gap-2 rounded-lg font-bold cursor-pointer transition-all btn-lift disabled:opacity-45 disabled:cursor-not-allowed";
  const sizes = {
    sm: "h-8 px-3 text-[11px]",
    md: "h-10 px-4 text-sm",
    lg: "h-12 px-6 text-[15px]",
  };
  const styles = {
    primary: {
      background: "var(--color-accent)",
      color: "var(--color-on-accent)",
      boxShadow: "inset 0 1px 0 rgba(var(--edge-rgb), 0.22), 0 8px 18px -8px rgba(var(--accent-rgb), 0.55)",
    },
    secondary: {
      background: "rgba(var(--glass-rgb), 0.58)",
      color: "var(--color-text-primary)",
      border: "1px solid var(--color-border-active)",
      boxShadow: "inset 0 1px 0 rgba(var(--edge-rgb), 0.9)",
    },
    ghost: {
      background: "transparent",
      color: "var(--color-text-secondary)",
    },
    danger: {
      background: "rgba(var(--danger-rgb), 0.07)",
      color: "var(--color-danger)",
      border: "1px solid rgba(var(--danger-rgb), 0.32)",
    },
  };
  return (
    <button
      type={type}
      title={title}
      aria-label={ariaLabel}
      onClick={onClick}
      disabled={disabled || busy}
      className={`${base} ${sizes[size] || sizes.md} ${className}`}
      style={styles[variant] || styles.primary}
    >
      {busy ? (
        <span
          className="w-3.5 h-3.5 rounded-full border-2 animate-spin"
          style={{ borderColor: "currentColor", borderTopColor: "transparent", opacity: 0.75 }}
          aria-hidden="true"
        />
      ) : null}
      {children}
    </button>
  );
}

export function Field({ label, hint, error, children, id, required }) {
  return (
    <div className="flex flex-col gap-1.5">
      {label ? (
        <label htmlFor={id} className="caption text-text-tertiary">
          {label}
          {required ? <span style={{ color: "var(--color-accent)" }}> *</span> : null}
        </label>
      ) : null}
      {children}
      {error ? (
        <p className="text-[11px]" style={{ color: "var(--color-danger)" }} role="alert">
          {error}
        </p>
      ) : hint ? (
        <p className="text-[11px] text-text-tertiary">{hint}</p>
      ) : null}
    </div>
  );
}

export function Input({ id, value, onChange, placeholder, type = "text", autoComplete, inputMode, className = "", ...rest }) {
  return (
    <input
      id={id}
      type={type}
      value={value}
      placeholder={placeholder}
      autoComplete={autoComplete}
      inputMode={inputMode}
      onChange={(e) => onChange?.(e.target.value)}
      className={`w-full text-heading text-sm rounded-xl px-3.5 py-2.5 outline-none transition-colors ${className}`}
      style={{
        background: "rgba(var(--glass-rgb), 0.72)",
        border: "1px solid var(--color-border-subtle)",
        boxShadow: "inset 0 1px 2px rgba(var(--shadow-rgb), 0.05), inset 0 1px 0 rgba(var(--edge-rgb), 0.7)",
      }}
      {...rest}
    />
  );
}

export function Select({ id, value, onChange, children, className = "" }) {
  return (
    <select
      id={id}
      value={value}
      onChange={(e) => onChange?.(e.target.value)}
      className={`w-full text-heading text-sm rounded-xl px-3.5 py-2.5 outline-none ${className}`}
      style={{
        background: "rgba(var(--glass-rgb), 0.72)",
        border: "1px solid var(--color-border-subtle)",
        boxShadow: "inset 0 1px 2px rgba(var(--shadow-rgb), 0.05), inset 0 1px 0 rgba(var(--edge-rgb), 0.7)",
      }}
    >
      {children}
    </select>
  );
}

export function Toggle({ checked, onChange, label, hint, id }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <label htmlFor={id} className="text-sm text-heading cursor-pointer">
          {label}
        </label>
        {hint ? <p className="text-[11px] text-text-tertiary mt-0.5 leading-relaxed">{hint}</p> : null}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        className="shrink-0 w-11 h-6 rounded-full relative cursor-pointer transition-colors"
        style={{
          background: checked ? "var(--color-accent)" : "var(--color-sunken)",
          border: `1px solid ${checked ? "var(--color-accent)" : "var(--color-border-subtle)"}`,
        }}
      >
        <span
          className="absolute top-1/2 -translate-y-1/2 w-4 h-4 rounded-full transition-all"
          style={{
            left: checked ? 25 : 3,
            background: "#FFFFFF",
            boxShadow: "0 1px 3px rgba(var(--shadow-rgb), 0.30)",
            transition: "left 0.18s ease, background 0.18s ease",
          }}
        />
      </button>
    </div>
  );
}

export function SectionLabel({ children }) {
  return <p className="caption text-text-tertiary mb-2">{children}</p>;
}

export function Divider() {
  return <div className="h-px" style={{ background: "var(--color-border-subtle)" }} />;
}

/** The one toast surface. Mounted once, at the root. */
export function Toaster() {
  const [item, setItem] = useState(null);

  useEffect(() => subscribe(setItem), []);

  if (!item) return null;

  const tone =
    item.tone === "error"
      ? { color: "var(--color-danger)", border: "rgba(var(--danger-rgb), 0.32)" }
      : { color: "var(--color-accent)", border: "rgba(var(--accent-rgb), 0.28)" };

  return createPortal(
    <div
      className="fixed z-[90] left-1/2 -translate-x-1/2 bottom-6 px-3"
      role="status"
      aria-live="polite"
      onClick={dismissToast}
    >
      <div
        className="toast-in px-4 py-2.5 rounded-xl text-sm font-semibold"
        style={{
          background: "var(--color-elevated)",
          color: tone.color,
          border: `1px solid ${tone.border}`,
          boxShadow: "0 12px 34px -12px rgba(var(--shadow-rgb), 0.35)",
        }}
      >
        {item.message}
      </div>
    </div>,
    document.body
  );
}
