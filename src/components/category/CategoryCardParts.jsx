import { useEffect, useRef, useState } from "react";

const ACCENT = "var(--color-accent)";

export function Chevron({ open }) {
  return (
    <svg
      width="16" height="16" viewBox="0 0 16 16" fill="none"
      className={`chevron text-muted ${open ? "rotate-180" : ""}`}
    >
      <path d="M4 6L8 10L12 6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

export function DragBar({ value, color, label, onChangeFraction }) {
  const [dragging, setDragging] = useState(false);
  const trackRef = useRef(null);

  const updateFromEvent = (e) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return;
    const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    onChangeFraction(frac);
  };

  const onPointerDown = (e) => {
    e.preventDefault();
    setDragging(true);
    updateFromEvent(e);
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const onPointerMove = (e) => {
    if (!dragging) return;
    updateFromEvent(e);
  };

  const endDrag = () => setDragging(false);

  const pct = Math.max(0, Math.min(value, 100));

  return (
    <div
      ref={trackRef}
      className="w-full h-3 rounded-full relative select-none touch-none"
      style={{ background: "rgba(var(--tint-rgb), 0.10)", cursor: dragging ? "grabbing" : "grab" }}
      role="slider"
      aria-label={label}
      aria-valuemin="0"
      aria-valuemax="100"
      aria-valuenow={Math.round(pct)}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      <div className="absolute top-1/2 left-0 h-0.5 rounded-full"
        style={{ width: `${pct}%`, background: color, transform: "translateY(-50%)", opacity: 0.9 }} />
      {/* Draggable point on the line */}
      <div
        className="absolute rounded-full"
        style={{
          left: `${pct}%`,
          top: "50%",
          width: 14,
          height: 14,
          transform: "translate(-50%, -50%)",
          background: "#FFFFFF",
          border: `2px solid ${color}`,
          boxShadow: dragging
            ? `0 0 0 4px ${color}33, 0 2px 8px -2px rgba(var(--tint-rgb), 0.24)`
            : "0 1px 4px -1px rgba(var(--tint-rgb), 0.26)",
        }}
      />
    </div>
  );
}

export function DragGrip({ show }) {
  if (!show) return null;
  return (
    <span
      className="drag-handle shrink-0 cursor-grab text-text-tertiary opacity-50 hover:opacity-100 transition-opacity select-none"
      title="Drag to reorder"
      aria-hidden="true"
    >
      <svg width="10" height="14" viewBox="0 0 10 14" fill="currentColor">
        <circle cx="2.5" cy="3" r="1.3" /><circle cx="7.5" cy="3" r="1.3" />
        <circle cx="2.5" cy="7" r="1.3" /><circle cx="7.5" cy="7" r="1.3" />
        <circle cx="2.5" cy="11" r="1.3" /><circle cx="7.5" cy="11" r="1.3" />
      </svg>
    </span>
  );
}

export function PencilIcon({ show }) {  return (
    <svg
      width="10" height="10" viewBox="0 0 24 24" fill="none" aria-hidden="true"
      className="pencil-inline inline-block ml-1 text-text-tertiary transition-opacity"
      style={{ opacity: show ? 1 : 0 }}
    >
      <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function XIcon() {
  return (
    <svg
      width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true"
      className="text-danger"
    >
      <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}

/** Click-to-edit inline number input. */
export function EditableNumber({ value, onChange, ariaLabel }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(String(value));
  const inputRef = useRef(null);

  useEffect(() => {
    if (editing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editing]);

  const commit = () => {
    setEditing(false);
    const num = parseFloat(draft);
    if (!isNaN(num) && num >= 0) onChange(num);
    else setDraft(String(value));
  };

  if (editing) {
    return (
      <input
        ref={inputRef}
        type="number"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          if (e.key === "Escape") { setEditing(false); setDraft(String(value)); }
        }}
        aria-label={ariaLabel}
        className="edit-in w-14 bg-sunken text-right text-xs rounded px-1 py-0.5 outline-none text-heading"
        style={{ border: "1px solid var(--color-accent)", boxShadow: "0 0 0 2px rgba(var(--accent-rgb), 0.18)" }}
      />
    );
  }

  return (
    <span
      onClick={() => { setDraft(String(value)); setEditing(true); }}
      className="cursor-pointer rounded px-0.5" title="Click to edit"
    >
      <span className="group inline-flex items-center">
        {value}
        <PencilIcon show={false} />
      </span>
    </span>
  );
}

/** Click-to-edit inline text input. Empty values render a faint "+" so they stay clickable. */
export function EditableText({ value, onChange, ariaLabel }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const inputRef = useRef(null);

  useEffect(() => {
    if (editing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editing]);

  const commit = () => {
    setEditing(false);
    const trimmed = draft.trim();
    if (trimmed && trimmed !== value) onChange(trimmed);
    else setDraft(value);
  };

  if (editing) {
    return (
      <input
        ref={inputRef}
        type="text"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          if (e.key === "Escape") { setEditing(false); setDraft(value); }
        }}
        aria-label={ariaLabel}
        className="edit-in w-24 bg-sunken text-xs rounded px-1 py-0.5 outline-none text-heading"
        style={{ border: "1px solid var(--color-accent)", boxShadow: "0 0 0 2px rgba(var(--accent-rgb), 0.18)" }}
      />
    );
  }

  return (
    <span
      onClick={() => { setDraft(value || ""); setEditing(true); }}
      className="cursor-pointer rounded px-0.5"
      title={value ? "Click to edit" : "Click to add"}
    >
      {value || <span className="text-text-tertiary">+</span>}
    </span>
  );
}

/** Row wrapper with delete confirmation overlay (delete only in edit mode). */
export function ConfirmableRow({ children, onDelete, allowDelete, dragProps }) {
  const [confirming, setConfirming] = useState(false);
  const timer = useRef(null);

  const requestDelete = () => {
    setConfirming(true);
    timer.current = setTimeout(() => setConfirming(false), 5000);
  };

  useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <div className="row-hover relative rounded px-1 py-1 -mx-1 min-h-[44px]" style={{ position: "relative" }} {...dragProps}>
      {children}
      {allowDelete && (
        !confirming ? (
          <button
            onClick={requestDelete}
            aria-label="Delete item"
            title="Remove this task"
            className="absolute right-0 top-1/2 -translate-y-1/2 p-1 cursor-pointer text-danger hover:opacity-100 opacity-40 transition-opacity"
          >
            <XIcon />
          </button>
        ) : (
          <div
            className="absolute inset-0 z-10 flex items-center justify-between px-2 rounded"
            style={{ background: "rgba(var(--danger-rgb), 0.08)", border: "1px solid rgba(var(--danger-rgb), 0.26)" }}
          >
            <span className="text-xs text-danger">Delete this item?</span>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setConfirming(false)}
                className="text-xs text-muted px-2 cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={() => { clearTimeout(timer.current); setConfirming(false); onDelete(); }}
                className="text-xs font-semibold px-2.5 py-1 rounded"
                style={{ background: "var(--color-danger)", color: "#fff" }}
              >
                Delete
              </button>
            </div>
          </div>
        )
      )}
    </div>
  );
}

/** Generic inline add form. */
export function InlineAdd({ label, fields, onSubmit, onCancel }) {
  const [values, setValues] = useState(fields.map((f) => f.init ?? ""));

  const setField = (i, v) => setValues((prev) => prev.map((x, j) => (j === i ? v : x)));

  const submit = (e) => {
    e.preventDefault();
    const data = {};
    fields.forEach((f, i) => { data[f.key] = f.parse ? f.parse(values[i]) : values[i]; });
    onSubmit(data);
  };

  return (
    <form onSubmit={submit} className="slide-down flex flex-col gap-2 mb-2" style={{ background: "var(--color-sunken)", borderRadius: "8px", padding: "12px" }}>
      {fields.map((f, i) =>
        f.type === "select" ? (
          f.customOption ? (
            <div key={f.key} className="flex gap-2">
              <input
                value={values[i]}
                onChange={(e) => setField(i, e.target.value)}
                placeholder={f.placeholder || f.key}
                className="flex-1 bg-elevated text-heading text-sm rounded-lg px-3 py-2 outline-none"
                style={{ border: "1px solid var(--color-border-subtle)" }}
              />
              <select
                value={f.options.some((o) => o.value === values[i]) ? values[i] : ""}
                onChange={(e) => { if (e.target.value) setField(i, e.target.value); }}
                className="bg-elevated text-heading text-sm rounded-lg px-2 py-2 outline-none"
                style={{ border: "1px solid var(--color-border-subtle)" }}
              >
                <option value="" disabled style={{ background: "var(--color-elevated)" }}>Choose…</option>
                {(f.options || []).map((o) => (
                  <option key={o.value} value={o.value} style={{ background: "var(--color-elevated)" }}>{o.label}</option>
                ))}
              </select>
            </div>
          ) : (
            <select
              key={f.key}
              value={String(values[i] ?? f.init)}
              onChange={(e) => setField(i, e.target.value)}
              className="w-full bg-elevated text-heading text-sm rounded-lg px-3 py-2 outline-none"
              style={{ border: "1px solid var(--color-border-subtle)" }}
            >
              {(f.options || []).map((o) => (
                <option key={o.value} value={o.value} style={{ background: "var(--color-elevated)" }}>{o.label}</option>
              ))}
            </select>
          )
        ) : (
          <input
            key={f.key}
            value={values[i]}
            onChange={(e) => setField(i, e.target.value)}
            placeholder={f.placeholder || f.key}
            className="w-full bg-elevated text-heading text-sm rounded-lg px-3 py-2 outline-none"
            style={{ border: "1px solid var(--color-border-subtle)" }}
          />
        )
      )}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="text-xs px-3 py-1.5 rounded-lg text-muted">Cancel</button>
        <button type="submit" className="text-xs px-3 py-1.5 rounded-lg font-semibold" style={{ background: ACCENT, color: "var(--color-on-accent)" }}>
          {label}
        </button>
      </div>
    </form>
  );
}

export function CheckCircle({ pct, done, onTap, onOpenMenu }) {
  const r = 9;
  const c = 2 * Math.PI * r;
  const pctClamped = Math.max(0, Math.min(pct, 100));
  const ring = (c * pctClamped) / 100;
  const pressTimer = useRef(null);
  const longFired = useRef(false);

  const startPress = () => {
    longFired.current = false;
    clearTimeout(pressTimer.current);
    pressTimer.current = setTimeout(() => { longFired.current = true; if (onOpenMenu) onOpenMenu(); }, 520);
  };
  const endPress = () => clearTimeout(pressTimer.current);

  return (
    <button
      type="button"
      onClick={(e) => { if (longFired.current) { longFired.current = false; e.preventDefault(); return; } if (onTap) onTap(); }}
      onPointerDown={startPress}
      onPointerUp={endPress}
      onPointerLeave={endPress}
      onPointerCancel={endPress}
      onContextMenu={(e) => { e.preventDefault(); if (onOpenMenu) onOpenMenu(); }}
      aria-label={done ? "Action complete" : pctClamped > 0 ? "Action in progress" : "Action not started"}
      title="Tap to check off. Long-press for options."
      className="check-circle shrink-0 cursor-pointer relative grid place-items-center"
      style={{ width: 24, height: 24, padding: 0, background: "transparent", border: "none", outline: "none" }}
    >
      {done ? (
        <span className="check-pop" style={{
          position: "absolute", inset: 0, borderRadius: "50%",
          background: "var(--color-accent)", border: "2px solid var(--color-accent)",
          display: "grid", placeItems: "center",
        }}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none">
            <path d="M5 13l4 4 10-10" stroke="currentColor" style={{ color: "var(--color-on-accent)" }} strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
      ) : (
        <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true" style={{ transform: "rotate(-90deg)" }}>
          <circle cx="12" cy="12" r={r} fill="none" stroke="var(--color-border-active)" strokeWidth="2" />
          {pctClamped > 0 && (
            <circle cx="12" cy="12" r={r} fill="none" stroke="var(--color-accent)" strokeWidth="2" strokeLinecap="round"
              strokeDasharray={`${ring} ${c}`} />
          )}
        </svg>
      )}
    </button>
  );
}
