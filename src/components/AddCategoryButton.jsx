import { useState } from "react";
import { CATEGORY_COLORS, CATEGORY_COLOR_KEYS } from "../lib/categoryColors";

export default function AddCategoryButton({ onAdd }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [dotColor, setDotColor] = useState("turquoise");

  const submit = (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    onAdd({ name: name.trim(), dotColor });
    setName("");
    setDotColor("turquoise");
    setOpen(false);
  };

  return (
    <div className="mt-1 rounded-[22px]">
      {!open ? (
        <button
          onClick={() => setOpen(true)}
          className="card card-lift btn-lift w-full rounded-[22px] px-4 py-4 flex items-center justify-center gap-3 text-base font-semibold text-heading"
        >
          <span
            className="w-8 h-8 rounded-full flex items-center justify-center text-xl leading-none"
            style={{ background: "var(--color-accent-muted)", color: "var(--color-accent)", border: "1px solid rgba(var(--accent-rgb), 0.20)" }}
            aria-hidden="true"
          >
            +
          </span>
          Add category
        </button>
      ) : (
        <form onSubmit={submit} className="card slide-down p-4 flex flex-col gap-3">
          <input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Category name"
            className="w-full text-heading text-sm rounded-xl px-3.5 py-2.5 outline-none"
            style={{
              background: "rgba(var(--glass-rgb), 0.72)",
              border: "1px solid var(--color-border-subtle)",
              boxShadow: "inset 0 1px 2px rgba(var(--shadow-rgb), 0.05)",
            }}
          />
          <div className="flex items-center justify-between">
            <div className="flex flex-wrap gap-2">
              {CATEGORY_COLOR_KEYS.map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setDotColor(key)}
                  aria-label={CATEGORY_COLORS[key].label}
                  title={CATEGORY_COLORS[key].label}
                  className="w-5 h-5 rounded-full border cursor-pointer"
                  style={{
                    background: CATEGORY_COLORS[key].hex,
                    borderColor:
                      key === "white"
                        ? "rgba(var(--tint-rgb), 0.18)"
                        : "rgba(var(--glass-rgb), 0.85)",
                    boxShadow: "0 0 0 1px rgba(var(--shadow-rgb), 0.08)",
                    outline: dotColor === key ? "2px solid var(--color-accent)" : "none",
                    outlineOffset: 2,
                  }}
                />
              ))}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="text-xs px-3 py-2 rounded-xl text-muted hover:text-heading transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!name.trim()}
                className="btn-lift text-xs px-4 py-2 rounded-xl font-semibold"
                style={{
                  background: "var(--color-accent)",
                  color: "var(--color-on-accent)",
                  opacity: name.trim() ? 1 : 0.5,
                }}
              >
                Add
              </button>
            </div>
          </div>
        </form>
      )}
    </div>
  );
}
