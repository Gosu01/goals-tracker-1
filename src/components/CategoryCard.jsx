import { useState, useEffect, useRef, memo } from "react";
import { categoryPct, actionPct, resultPct, resultDoneValue, resultNotDoneValue, categoryWeightsSum } from "../lib/score";
import { useGoalsStore } from "../store/useGoalsStore";
import { CATEGORY_COLORS, dotColorToHex, dotColorToInk } from "../lib/categoryColors";
import { IconTrophy, IconLock, IconCheck, IconClose, IconPencil } from "./Icons";
import {
  Chevron,
  DragBar,
  DragGrip,
  PencilIcon,
  XIcon,
  EditableNumber,
  EditableText,
  ConfirmableRow,
  InlineAdd,
  CheckCircle,
} from "./category/CategoryCardParts";
import { useRowDrag } from "./category/useRowDrag";
import RewardsGrid from "./category/RewardsGrid";

function ActionRow({ item, color, onUpdate, onFieldChange, onDelete, onIncrement, editable, index, onMove, listId, categoryId }) {
  const safeTarget = item.target > 0 ? item.target : 1;
  const pct = Math.round(actionPct(item));
  const done = item.current >= safeTarget;
  const isCheck = item.actionType === "check";
  const [menu, setMenu] = useState(false);
  const openDialog = useGoalsStore((s) => s.openDialog);
  const openLog = () => openDialog({ type: "log-progress", kind: "action", categoryId, index });
  const openEdit = () => openDialog({ type: "edit-goal", kind: "action", categoryId, index });

  const bump = (amount) => { onIncrement(amount); setMenu(false); };
  const markDone = () => { onIncrement(safeTarget - item.current); setMenu(false); };
  const reset = () => { onIncrement(-item.current); setMenu(false); };
  const stepDown = () => { onIncrement(-(item.incrementBy ?? 1)); setMenu(false); };
  const toggleCheck = () => { onIncrement(done ? -item.current : (safeTarget - item.current)); setMenu(false); };

  const pctLabel = pct >= 100 ? "done" : `${pct}%`;
  const dragProps = useRowDrag({ editable, index, onMove, listId });

  return (
    <ConfirmableRow onDelete={onDelete} allowDelete={editable} dragProps={dragProps}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs mb-1 pr-6">
        <div className="flex items-center gap-2 min-w-0 flex-1 basis-[200px]">
          <DragGrip show={editable} />
          <CheckCircle pct={pct} done={done} onTap={isCheck ? toggleCheck : () => onIncrement()} onOpenMenu={editable ? () => setMenu(true) : undefined} />
          <span className="w-2 h-2 rounded-full shrink-0" style={{ background: color }} />
          <span
            className="text-muted break-words min-w-0 flex-1 transition-all"
            style={done ? { opacity: 0.6, textDecoration: "line-through" } : undefined}
          >
            {editable ? (
              <EditableText value={item.label} onChange={(v) => onFieldChange("label", v)} ariaLabel="Edit action label" />
            ) : (
              item.label
            )}
          </span>
          <span
            className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold shrink-0 inline-flex items-center gap-0.5"
            style={{ background: "var(--color-accent-muted)", color: "var(--color-accent)" }}
            title={editable ? "Click to edit weight" : undefined}
          >
            {editable ? (
              <EditableNumber value={item.weight ?? 0} onChange={(v) => onFieldChange("weight", Math.round(v))} ariaLabel="Edit action weight" />
            ) : (
              item.weight
            )}%
          </span>
          {item.resetType && item.resetType !== "monthly" ? (
            <span
              className="shrink-0 px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-[0.06em]"
              style={{
                background: "var(--color-sunken)",
                color: "var(--color-text-tertiary)",
                border: "1px solid var(--color-border-subtle)",
              }}
              title={
                item.resetType === "none"
                  ? "Never resets — progress keeps adding up"
                  : `Resets every ${item.resetType === "daily" ? "day" : item.resetType === "weekly" ? "week" : item.resetType === "yearly" ? "year" : "month"}`
              }
            >
              {item.resetType === "none" ? "no reset" : item.resetType}
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {isCheck ? (
            <>
              <span
                onClick={toggleCheck}
                className="cursor-pointer select-none text-xs font-semibold px-2.5 py-1 rounded-full"
                style={done
                  ? { background: "var(--color-accent-muted)", color: "var(--color-accent)" }
                  : { background: "rgba(var(--tint-rgb), 0.06)", color: "var(--color-text-tertiary)" }}
                title="Tap to toggle"
              >
                {done ? "Done" : "Not done"}
              </span>
              {editable && menu && (
                <TaskMenu item={item} onFieldChange={onFieldChange} done={done} onMarkDone={markDone} onReset={reset} />
              )}
            </>
          ) : (
            <>
              {editable ? (
                <span className="text-muted mono text-[11px]">
                  <EditableNumber value={item.current} onChange={onUpdate} ariaLabel="Edit action count" />
                  {item.actionType !== "count" ? item.unit : ""}
                  {" / "}
                  <EditableNumber value={item.target} onChange={(v) => onFieldChange("target", v)} ariaLabel="Edit action target" />
                  {item.actionType !== "count" && (
                    <EditableText value={item.unit || ""} onChange={(v) => onFieldChange("unit", v)} ariaLabel="Edit action unit" />
                  )}
                </span>
              ) : (
                <button
                  type="button"
                  onClick={openLog}
                  title="Log progress"
                  className="text-muted mono text-[11px] cursor-pointer hover:text-heading transition-colors"
                >
                  {item.current}
                  {item.actionType !== "count" ? item.unit : ""}
                  {" / "}
                  {item.target}
                  {item.actionType !== "count" ? item.unit : ""}
                </button>
              )}
              <span
                className="text-heading font-semibold mono w-14 text-right"
                style={pct >= 100 ? { color: "var(--color-success)", fontSize: 11 } : undefined}
              >
                {pctLabel}
              </span>
              {editable && (
                <button onClick={openEdit} title="Edit goal" aria-label="Edit goal" className="stepper-btn">
                  <IconPencil size={11} />
                </button>
              )}
              <button
                onClick={stepDown}
                title="Step down"
                aria-label="Step down"
                className="stepper-btn"
              >−</button>
              {editable && menu && (
                <TaskMenu item={item} onFieldChange={onFieldChange} done={done} onMarkDone={markDone} onReset={reset} bump={bump} />
              )}
            </>
          )}
        </div>
      </div>
      {!isCheck && (
        <div className="pr-6">
          <DragBar
            value={pct}
            color={color}
            label={`${item.label} ${pct} percent`}
            onChangeFraction={(f) => onUpdate(Math.max(0, Math.round(f * item.target)))}
          />
        </div>
      )}
    </ConfirmableRow>
  );
}

const PRECISIONS = [1, 0.1, 0.01, 0.001];

function TaskMenu({ item, onFieldChange, done, onMarkDone, onReset, bump }) {
  const setType = (t) => {
    if (t === "check") onFieldChange("actionType", "check");
    else onFieldChange("actionType", t);
  };
  return (
    <span
      className="absolute z-20 right-6 top-9 flex flex-col gap-1 rounded-lg px-2 py-2 text-[11px]"
      style={{ background: "rgba(var(--edge-rgb), 0.97)", border: "1px solid var(--color-border-subtle)", boxShadow: "0 12px 30px -12px rgba(var(--shadow-rgb), 0.32), 0 0 0 1px rgba(var(--shadow-rgb), 0.05)" }}
      onClick={(e) => e.stopPropagation()}
    >
      <span className="flex items-center justify-between gap-2 px-1">
        <span className="text-text-tertiary">Type</span>
        <select
          value={item.actionType === "check" ? "check" : item.actionType === "amount" ? "amount" : "count"}
          onChange={(e) => setType(e.target.value)}
          onClick={(e) => e.stopPropagation()}
          className="bg-sunken text-heading text-[11px] rounded-md px-2 py-1 outline-none"
          style={{ border: "1px solid var(--color-border-subtle)" }}
        >
          <option value="check" style={{ background: "var(--color-elevated)" }}>Checkbox (yes/no)</option>
          <option value="amount" style={{ background: "var(--color-elevated)" }}>Amount (unit)</option>
          <option value="count" style={{ background: "var(--color-elevated)" }}>Count (precision)</option>
        </select>
      </span>
      {item.actionType === "check" ? (
        <>
          <button onClick={onMarkDone} className="stepper-opt" style={{ color: "var(--color-success)" }}>
            {done ? "Mark not done" : "Mark done"}
          </button>
          <button onClick={onReset} className="stepper-opt" style={{ color: "var(--color-danger)" }}>Reset</button>
        </>
      ) : (
        <>
          {bump && (
            <span className="flex items-center gap-1 text-muted">
              <button onClick={() => bump(actionPct(item) >= 100 ? 0 : (item.incrementBy ?? 1))} className="stepper-btn">−</button>
              <span className="mono text-heading w-10 text-center">{item.current}</span>
              <button onClick={() => bump(item.incrementBy ?? 1)} className="stepper-btn">+</button>
            </span>
          )}
          {!bump && (
            <button onClick={onMarkDone} className="stepper-opt" style={{ color: "var(--color-success)" }}>Mark all done</button>
          )}
          <button onClick={onReset} className="stepper-opt" style={{ color: "var(--color-danger)" }}>Reset to 0</button>
          <span className="my-0.5" style={{ borderTop: "1px solid var(--color-border-subtle)" }} />
          {item.actionType === "count" && (
            <span className="flex items-center justify-between gap-2 px-1">
              <span className="text-text-tertiary">Step</span>
              <span className="flex items-center gap-1">
                <select
                  value={item.incrementBy ?? 1}
                  onChange={(e) => onFieldChange("incrementBy", parseFloat(e.target.value))}
                  onClick={(e) => e.stopPropagation()}
                  className="bg-sunken text-heading text-[11px] rounded-md px-1 py-0.5 outline-none"
                  style={{ border: "1px solid var(--color-border-subtle)" }}
                >
                  {PRECISIONS.map((p) => (
                    <option key={p} value={p} style={{ background: "var(--color-elevated)" }}>{p}</option>
                  ))}
                </select>
              </span>
            </span>
          )}
        </>
      )}
      <span className="flex items-center justify-between gap-2 px-1">
        <span className="text-text-tertiary">Resets</span>
        <select
          value={item.resetType || "monthly"}
          onChange={(e) => onFieldChange("resetType", e.target.value)}
          onClick={(e) => e.stopPropagation()}
          className="bg-sunken text-heading text-[11px] rounded-md px-2 py-1 outline-none"
          style={{ border: "1px solid var(--color-border-subtle)" }}
        >
          <option value="none" style={{ background: "var(--color-elevated)" }}>Never</option>
          <option value="daily" style={{ background: "var(--color-elevated)" }}>Daily</option>
          <option value="weekly" style={{ background: "var(--color-elevated)" }}>Weekly</option>
          <option value="monthly" style={{ background: "var(--color-elevated)" }}>Monthly</option>
          <option value="yearly" style={{ background: "var(--color-elevated)" }}>Yearly</option>
        </select>
      </span>
    </span>
  );
}

function ResultRow({ item, color, onUpdate, onFieldChange, onDelete, onIncrement, editable, index, onMove, listId, categoryId }) {
  const safeTarget = item.target > 0 ? item.target : 1;
  const pct = Math.round(resultPct(item));
  const isBadge = !!item.isBadge;
  const isCheck = (item.resultType || (item.invert ? "check" : "count")) === "check";
  const done = isBadge ? item.current >= safeTarget : pct >= 100;
  const [menu, setMenu] = useState(false);
  const openDialog = useGoalsStore((s) => s.openDialog);
  const openLog = () => openDialog({ type: "log-progress", kind: "result", categoryId, index });
  const openEdit = () => openDialog({ type: "edit-goal", kind: "result", categoryId, index });

  const bump = (amount) => { onIncrement(amount); setMenu(false); };
  const markDone = () => { onUpdate(resultDoneValue(item)); setMenu(false); };
  const reset = () => { onUpdate(resultNotDoneValue(item)); setMenu(false); };
  const toggleCheck = () => { onUpdate(done ? resultNotDoneValue(item) : resultDoneValue(item)); setMenu(false); };
  const dragProps = useRowDrag({ editable, index, onMove, listId });
  return (
    <ConfirmableRow onDelete={onDelete} allowDelete={editable} dragProps={dragProps}>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs mb-1 pr-6">
          <div className="flex items-center gap-2 min-w-0 flex-1 basis-[200px]">
            <DragGrip show={editable} />
            <span className="w-2 h-2 rounded-full shrink-0" style={{ background: color }} />
          <span className="text-muted break-words min-w-0 flex-1">
            {editable ? (
              <EditableText value={item.label} onChange={(v) => onFieldChange("label", v)} ariaLabel="Edit result label" />
            ) : (
              item.label
            )}
          </span>
          <span
            className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold shrink-0 inline-flex items-center gap-0.5"
            style={{ background: "rgba(var(--orange-rgb), 0.10)", color: "var(--color-orange)" }}
            title={editable ? "Click to edit weight" : undefined}
          >
            {editable ? (
              <EditableNumber value={item.weight ?? 0} onChange={(v) => onFieldChange("weight", Math.round(v))} ariaLabel="Edit result weight" />
            ) : (
              item.weight ?? 0
            )}%
          </span>
          {isCheck ? (
            <span
              onClick={toggleCheck}
              className="cursor-pointer select-none text-xs font-semibold px-2.5 py-1 rounded-full"
              style={done
                ? { background: "var(--color-accent-muted)", color: "var(--color-accent)" }
                : { background: "rgba(var(--tint-rgb), 0.06)", color: "var(--color-text-tertiary)" }}
              title="Tap to toggle"
            >
              {done ? "Done" : "Not done"}
            </span>
          ) : (
            item.isBadge && done && (
              <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold shrink-0 inline-flex items-center gap-1"
                style={{ background: "var(--color-accent-muted)", color: "var(--color-accent)" }}>
                <IconCheck size={10} /> 100%
              </span>
            )
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {isCheck ? (
            <CheckCircle pct={done ? 100 : 0} done={done} onTap={toggleCheck} onOpenMenu={editable ? () => setMenu(true) : undefined} />
          ) : (
            <span onClick={() => onIncrement && onIncrement()} className="cursor-pointer">
              <CheckCircle pct={pct} done={done} onTap={() => onIncrement && onIncrement()} onOpenMenu={editable ? () => setMenu(true) : undefined} />
            </span>
          )}
          {!isCheck && (editable ? (
              <span className="text-muted mono text-[11px]">
                <EditableNumber value={item.current} onChange={onUpdate} ariaLabel="Edit result value" />
                {item.unit} /{" "}
                <EditableNumber value={item.target} onChange={(v) => onFieldChange("target", v)} ariaLabel="Edit result target" />
                <EditableText value={item.unit || ""} onChange={(v) => onFieldChange("unit", v)} ariaLabel="Edit result unit" />
              </span>
            ) : (
              <button
                type="button"
                onClick={openLog}
                title="Log progress"
                className="text-muted mono text-[11px] cursor-pointer hover:text-heading transition-colors"
              >
                {item.current}
                {item.unit} / {item.target}
                {item.unit}
              </button>
            ))}
          {!isCheck && <span className="text-heading font-semibold mono w-8 text-right">{pct}%</span>}
          {editable && (
            <button onClick={openEdit} title="Edit goal" aria-label="Edit goal" className="stepper-btn">
              <IconPencil size={11} />
            </button>
          )}
          {menu && (
            <ResultMenu
              item={item}
              onFieldChange={onFieldChange}
              done={done}
              onMarkDone={markDone}
              onReset={reset}
              bump={bump}
              isCheck={isCheck}
              onToggleType={() => {
                onFieldChange("resultType", isCheck ? "count" : "check");
                setMenu(false);
              }}
            />
          )}
        </div>
      </div>
      {!isCheck && (
        <div className="pr-6">
          <DragBar
            value={pct}
            color={color}
            label={`${item.label} ${pct} percent`}
            onChangeFraction={(f) => onUpdate(Math.max(0, Math.round(f * item.target)))}
          />
        </div>
      )}
    </ConfirmableRow>
  );
}

function ResultMenu({ item, onFieldChange, done, onMarkDone, onReset, bump, isCheck, onToggleType }) {
  return (
    <span
      className="absolute z-20 right-6 top-9 flex flex-col gap-1 rounded-lg px-2 py-2 text-[11px]"
      style={{ background: "rgba(var(--edge-rgb), 0.97)", border: "1px solid var(--color-border-subtle)", boxShadow: "0 12px 30px -12px rgba(var(--shadow-rgb), 0.32), 0 0 0 1px rgba(var(--shadow-rgb), 0.05)" }}
      onClick={(e) => e.stopPropagation()}
    >
      <button onClick={onToggleType} className="stepper-opt" style={{ color: "var(--color-accent)" }}>
        {isCheck ? "Switch to Count" : "Switch to Checkbox"}
      </button>
      {isCheck ? (
        <>
          {!done && (
            <button onClick={onMarkDone} className="stepper-opt" style={{ color: "var(--color-success)" }}>Mark done</button>
          )}
          <button onClick={onReset} className="stepper-opt" style={{ color: "var(--color-danger)" }}>Reset</button>
        </>
      ) : (
        <>
          {bump && (
            <span className="flex items-center gap-1 text-muted">
              <button onClick={() => bump(-(item.incrementBy ?? 1))} className="stepper-btn">−</button>
              <span className="mono text-heading w-10 text-center">{item.current}</span>
              <button onClick={() => bump(item.incrementBy ?? 1)} className="stepper-btn">+</button>
            </span>
          )}
          <button onClick={onMarkDone} className="stepper-opt" style={{ color: "var(--color-success)" }}>Mark all done</button>
          <button onClick={onReset} className="stepper-opt" style={{ color: "var(--color-danger)" }}>Reset to 0</button>
          <span className="my-0.5" style={{ borderTop: "1px solid var(--color-border-subtle)" }} />
          <span className="flex items-center justify-between gap-2 px-1">
            <span className="text-text-tertiary">Step</span>
            <select
              value={item.incrementBy ?? 1}
              onChange={(e) => onFieldChange("incrementBy", parseFloat(e.target.value))}
              onClick={(e) => e.stopPropagation()}
              className="bg-sunken text-heading text-[11px] rounded-md px-1 py-0.5 outline-none"
              style={{ border: "1px solid var(--color-border-subtle)" }}
            >
              {PRECISIONS.map((p) => (
                <option key={p} value={p} style={{ background: "var(--color-elevated)" }}>{p}</option>
              ))}
            </select>
          </span>
        </>
      )}
    </span>
  );
}

function EmptyList({ type, onAdd, addOpen, setAddOpen, canAdd, categoryId, categoryName }) {
  const openDialog = useGoalsStore((s) => s.openDialog);
  if (!canAdd) {
    return (
      <div className="text-center py-3 border border-dashed rounded-lg mb-1" style={{ borderColor: "var(--color-border-subtle)" }}>
        <p className="text-text-tertiary text-xs mb-1">No {type} yet.</p>
      </div>
    );
  }
  return (
    <>
      {!addOpen ? (
        <div className="text-center py-3 border border-dashed rounded-lg mb-1" style={{ borderColor: "var(--color-border-subtle)" }}>
          <p className="text-text-tertiary text-xs mb-1">No {type} yet. Add one to start tracking.</p>
          <button
            onClick={() =>
              openDialog({
                type: "add-goal",
                categoryId,
                categoryName,
                kind: type === "results" ? "result" : "action",
              })
            }
            className="text-xs font-semibold cursor-pointer"
            style={{ color: "var(--color-accent)" }}
          >
            + Add {type.replace(/s$/, "")}
          </button>
        </div>
      ) : (
        <AddForm type={type} onAdd={onAdd} onCancel={() => setAddOpen(false)} />
      )}
    </>
  );
}

function AddForm({ type, onAdd, onCancel }) {
  if (type === "actions") {
    return (
      <InlineAdd
        label="Add action"
        onCancel={onCancel}
        fields={[
          { key: "label", placeholder: "Action name" },
          {
            key: "actionType", type: "select", init: "count", value: "count",
            options: [
              { value: "count", label: "Count (tracked number)" },
              { value: "amount", label: "Amount (with unit)" },
              { value: "check", label: "Checkbox (yes/no)" },
            ],
          },
          { key: "weight", placeholder: "Weight % (0-100)", parse: (v) => parseInt(v, 10) },
          { key: "target", placeholder: "Target", parse: (v) => parseFloat(v) },
          {
            key: "unit", type: "select", placeholder: "Unit", customOption: true,
            options: [
              { value: "reps", label: "Reps" },
              { value: "sets", label: "Sets" },
              { value: "minutes", label: "Minutes" },
              { value: "hours", label: "Hours" },
              { value: "pages", label: "Pages" },
              { value: "km", label: "km" },
              { value: "kg", label: "kg" },
              { value: "lbs", label: "lbs" },
              { value: "miles", label: "Miles" },
              { value: "$", label: "$" },
              { value: "%", label: "%" },
            ],
          },
          {
            key: "resetType", type: "select", value: "monthly", init: "monthly",
            options: [
              { value: "none", label: "Never resets" },
              { value: "daily", label: "Resets daily" },
              { value: "weekly", label: "Resets weekly" },
              { value: "monthly", label: "Resets monthly" },
              { value: "yearly", label: "Resets yearly" },
            ],
          },
        ]}
        onSubmit={(d) => {
          const isCheck = d.actionType === "check";
          onAdd({
            label: d.label,
            weight: d.weight,
            target: isCheck ? 1 : d.target,
            unit: isCheck ? "" : d.unit,
            actionType: d.actionType || "count",
            resetType: d.resetType || "monthly",
          });
        }}
      />
    );
  }
  if (type === "results") {
    return (
      <InlineAdd
        label="Add result"
        onCancel={onCancel}
        fields={[
          { key: "label", placeholder: "Result name" },
          { key: "weight", placeholder: "Weight % (0-100)", parse: (v) => parseInt(v, 10) },
          { key: "target", placeholder: "Target", parse: (v) => parseFloat(v) },
          {
            key: "unit", type: "select", placeholder: "Unit", customOption: true,
            options: [
              { value: "reps", label: "Reps" },
              { value: "sets", label: "Sets" },
              { value: "minutes", label: "Minutes" },
              { value: "hours", label: "Hours" },
              { value: "pages", label: "Pages" },
              { value: "km", label: "km" },
              { value: "kg", label: "kg" },
              { value: "lbs", label: "lbs" },
              { value: "miles", label: "Miles" },
              { value: "$", label: "$" },
              { value: "%", label: "%" },
            ],
          },
          {
            key: "resultType", type: "select", init: "count", value: "count",
            options: [
              { value: "count", label: "Count (tracked number)" },
              { value: "check", label: "Checkbox (yes/no)" },
            ],
          },
        ]}
        onSubmit={(d) => {
          const isCheck = d.resultType === "check";
          onAdd({
            label: d.label,
            weight: d.weight,
            target: isCheck ? 1 : d.target,
            unit: d.unit,
            resultType: d.resultType || "count",
            incrementBy: 1,
          });
        }}
      />
    );
  }
  return null;
}


  export default memo(function CategoryCard({
    category, index, onMove, onMoveAction, onMoveResult,
    onActionUpdate, onActionIncrement, onResultUpdate, onResultIncrement,
  onToggle, onAddAction, onDeleteAction, onAddResult, onDeleteResult,
  onUpdateCategory, onDeleteCategory, onClaimReward, onUnclaimReward,
  onAddReward, onUpdateReward, onDeleteReward,
}) {
  const editMode = useGoalsStore((s) => s.editMode);
  const dashboard = useGoalsStore((s) => s.dashboard);
  const selectedMonth = useGoalsStore((s) => s.selectedMonth);
  const viewingHistory = useGoalsStore((s) => s.viewingHistory);
  const [confirmDeleteCat, setConfirmDeleteCat] = useState(false);
  const [editName, setEditName] = useState(false);
  const [nameDraft, setNameDraft] = useState(category.name);
  const [colorOpen, setColorOpen] = useState(false);
  const [addOpen, setAddOpen] = useState({ actions: false, results: false });
  const openDialog = useGoalsStore((st) => st.openDialog);
  const catTimer = useRef(null);

  const onDragStart = (e) => {
    if (!editMode) { e.preventDefault(); return; }
    e.dataTransfer.setData("text/plain", String(index));
    e.dataTransfer.effectAllowed = "move";
    e.currentTarget.classList.add("dragging");
  };

  const onDragOver = (e) => {
    if (!editMode) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
  };

  const onDrop = (e) => {
    e.preventDefault();
    const from = parseInt(e.dataTransfer.getData("text/plain"), 10);
    if (!isNaN(from) && from !== index && onMove) onMove(from, index);
    e.currentTarget.classList.remove("dragging");
  };

  const onDragEnd = (e) => e.currentTarget.classList.remove("dragging");

  const open = category.expanded !== false;
  // Card accent: dotColor drives the border-left line + name/% text color.
  const headerSwatch = dotColorToHex(category.dotColor);
  const headerColor = dotColorToInk(category.dotColor);
  const pct = Math.round(categoryPct(category));
  const weightsSum = category.isRewards ? 100 : categoryWeightsSum(category);
  const weightsOff = !category.isRewards && (category.actions || []).length > 0 && weightsSum !== 100;
  // Where today "should be": challenge pace while its window is live, else
  // day-of-month pace as a 0-100 score.
  const expectedPace = (() => {
    const now = new Date();
    const liveKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    if (!viewingHistory && selectedMonth === liveKey && dashboard?.stats?.challenge) {
      return dashboard.stats.expectedPercent ?? 0;
    }
    const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    return (now.getDate() / Math.max(daysInMonth, 1)) * 100;
  })();

  const commitName = () => {
    setEditName(false);
    const trimmed = nameDraft.trim();
    if (trimmed && trimmed !== category.name) onUpdateCategory(category.id, { name: trimmed });
    else setNameDraft(category.name);
  };

  const requestDeleteCat = () => {
    setConfirmDeleteCat(true);
    catTimer.current = setTimeout(() => setConfirmDeleteCat(false), 5000);
  };

  useEffect(() => () => clearTimeout(catTimer.current), []);

  return (
    <section
      className="card card-lift overflow-hidden"
      draggable={editMode}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
        style={{ background: "transparent", borderLeft: "4px solid " + headerColor, cursor: editMode ? "grab" : undefined }}
      >
      <div className="w-full flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 px-4 py-3.5" style={{
        backgroundColor: "transparent",
        borderBottom: "1px solid var(--color-border-subtle)",
      }}>
        {editMode && (
          <span className="drag-handle shrink-0 cursor-grab text-text-tertiary select-none" title="Drag to reorder" style={{ marginRight: 4 }}>⠿</span>
        )}
        <div className="flex flex-wrap items-center gap-2.5 min-w-0 flex-1">
          <span className="w-3 h-3 rounded-full shrink-0" style={{ background: headerSwatch, boxShadow: "inset 0 0 0 1px rgba(var(--tint-rgb), 0.18)" }} />
          {editName ? (
            <input
              autoFocus
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              onBlur={commitName}
              onKeyDown={(e) => {
                if (e.key === "Enter") commitName();
                if (e.key === "Escape") { setEditName(false); setNameDraft(category.name); }
              }}
              className="bg-sunken text-heading text-sm font-semibold rounded px-2 py-0.5 outline-none"
              aria-label="Edit category name"
            />
          ) : (
            <span className="text-heading font-semibold text-sm break-words min-w-0">{category.name}</span>
          )}
          {!editName && editMode ? (
            <button onClick={() => { setNameDraft(category.name); setEditName(true); }} aria-label="Edit category name" className="cursor-pointer pencil-hover-parent">
              <PencilIcon show={false} />
            </button>
          ) : null}
          {editMode && (
            <span className="relative inline-flex items-center">
              <button
                onClick={() => setColorOpen((o) => !o)}
                aria-label="Change category color"
                title="Change color"
                className="w-3.5 h-3.5 rounded-full shrink-0 cursor-pointer opacity-70 hover:opacity-100 transition-opacity"
                style={{ background: headerSwatch, border: "1px solid var(--color-border-active)" }}
              />
              {colorOpen && (
                <span
                  className="absolute left-0 top-4 z-30 flex gap-1.5 rounded-lg px-2 py-1.5"
                  style={{ background: "rgba(var(--edge-rgb), 0.97)", border: "1px solid var(--color-border-subtle)", boxShadow: "0 12px 30px -12px rgba(var(--shadow-rgb), 0.32), 0 0 0 1px rgba(var(--shadow-rgb), 0.05)" }}
                  onClick={(e) => e.stopPropagation()}
                >
                  {Object.entries(CATEGORY_COLORS).map(([key, c]) => (
                    <button
                      key={key}
                      onClick={() => { onUpdateCategory(category.id, { dotColor: key }); setColorOpen(false); }}
                      aria-label={c.label}
                      title={c.label}
                      style={{
                        width: 16,
                        height: 16,
                        borderRadius: "50%",
                        background: c.hex,
                        border: category.dotColor === key ? "2px solid var(--color-text-heading)" : "1px solid var(--color-border-active)",
                        outlineOffset: 1,
                      }}
                    />
                  ))}
                </span>
              )}
            </span>
          )}
          {editMode && (
            <button
              onClick={() => onUpdateCategory(category.id, { fullWidth: !category.fullWidth })}
              title={category.fullWidth ? "Switch to half width" : "Switch to full width"}
              className="text-[10px] px-1.5 py-0.5 rounded cursor-pointer transition-opacity"
              style={{
                background: category.fullWidth ? "rgba(var(--accent-rgb), 0.11)" : "rgba(var(--tint-rgb), 0.05)",
                color: category.fullWidth ? "var(--color-accent)" : "var(--color-text-tertiary)",
                border: "1px solid " + (category.fullWidth ? "rgba(var(--accent-rgb), 0.26)" : "var(--color-border-subtle)")
              }}
            >
              {category.fullWidth ? "↔ Full" : "↔ Half"}
            </button>
          )}
          {weightsOff ? (
            <span
              className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold shrink-0"
              style={{ background: "rgba(138,90,18,0.10)", color: "var(--color-warning)" }}
              title="Action weights do not sum to 100%"
            >
              Weights: {weightsSum}%
            </span>
          ) : null}
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {editMode && !confirmDeleteCat ? (
            <button onClick={requestDeleteCat} aria-label="Delete category" title="Remove category" className="cursor-pointer p-1 text-danger opacity-60 hover:opacity-100 transition-opacity">
              <XIcon />
            </button>
          ) : editMode && confirmDeleteCat ? (
            <span className="flex items-center gap-1.5 text-[10px]" style={{ color: "var(--color-danger)" }}>
              Delete?
              <button onClick={() => { clearTimeout(catTimer.current); setConfirmDeleteCat(false); onDeleteCategory(category.id); }}
                className="px-1.5 py-0.5 rounded text-white text-[10px] font-semibold" style={{ background: "var(--color-danger)" }}>
                Yes
              </button>
              <button onClick={() => setConfirmDeleteCat(false)} className="text-muted px-1" aria-label="Cancel"><IconClose size={12} /></button>
            </span>
          ) : null}

          {category.isRewards ? (
            <span className="text-xs inline-flex items-center gap-1.5" style={{ color: "var(--color-text-tertiary)" }}>
              {category.rewards?.every((r) => r.claimed) ? (
                <><IconTrophy size={13} style={{ color: "var(--color-accent)" }} /> Unlocked</>
              ) : (
                <><IconLock size={13} /> Locked</>
              )}
            </span>
          ) : (
            <span className="font-bold text-base mono" style={{ color: headerColor }}>{pct}%</span>
          )}

          <button onClick={() => onToggle(category.id)} aria-expanded={open} aria-label="Toggle category" className="cursor-pointer" style={{ color: headerColor }}>
            <Chevron open={open} />
          </button>
        </div>
      </div>

      {!category.isRewards && (
        <div className="px-4 pb-3" aria-label={`${pct} percent done, expected ${Math.round(expectedPace)} percent`}>
          <div
            className="w-full relative"
            style={{ height: 1, background: "rgba(var(--tint-rgb), 0.12)" }}
          >
            <div
              className="absolute top-0 left-0"
              style={{ width: `${Math.max(0, Math.min(pct, 100))}%`, height: 1, background: headerColor }}
            />
            <div
              className="absolute rounded-full"
              style={{
                left: `${Math.max(0, Math.min(pct, 100))}%`,
                top: "50%",
                width: 5,
                height: 5,
                transform: "translate(-50%, -50%)",
                background: headerColor,
              }}
            />
            <div
              className="absolute rounded-sm"
              style={{
                left: `${Math.max(0, Math.min(expectedPace, 100))}%`,
                width: 1,
                height: 8,
                background: "var(--color-text-primary)",
                transform: "translate(-50%, -50%)",
                top: "50%",
                boxShadow: "0 1px 2px rgba(var(--shadow-rgb), 0.18)",
              }}
              title={`Where you should be today: ${Math.round(expectedPace)}%`}
            />
          </div>
        </div>
      )}

      {open ? (
        <div className="accordion-body px-4 pb-4 pt-4" style={{ backgroundColor: "transparent" }}>
          {category.isRewards ? (
            category.rewards.length ? (
              <RewardsGrid rewards={category.rewards} category={category} onClaim={onClaimReward} onUnclaim={onUnclaimReward} onAddReward={onAddReward} onUpdateReward={onUpdateReward} onDeleteReward={onDeleteReward} />
            ) : (
              <RewardsGrid rewards={category.rewards} category={category} onClaim={onClaimReward} onUnclaim={onUnclaimReward} onAddReward={onAddReward} onUpdateReward={onUpdateReward} onDeleteReward={onDeleteReward} />
            )
          ) : (
            <>
              <div className="mb-4">
                <h3 className="caption text-text-tertiary font-semibold mb-2" style={{ color: headerColor }}>
                  Actions · Scored
                </h3>
                {(category.actions || []).length === 0 ? (
                  <EmptyList type="actions" canAdd={editMode} categoryId={category.id} categoryName={category.name} onAdd={(d) => onAddAction(category.id, d)} addOpen={addOpen.actions} setAddOpen={(v) => setAddOpen((s) => ({ ...s, actions: v }))} />
                ) : (
                  <>
                    <div className="flex flex-col gap-0.5">
                      {(category.actions || []).map((item, i) => (
                        <ActionRow key={item.id || item.label} item={item} color={headerColor} editable={editMode}
                          index={i}
                          categoryId={category.id}
                          listId={`actions:${category.id}`}
                          onMove={(from, to) => onMoveAction(category.id, from, to)}
                          onUpdate={(v) => onActionUpdate(category.id, i, "current", v)}
                          onFieldChange={(field, value) => onActionUpdate(category.id, i, field, value)}
                          onIncrement={(amt) => onActionIncrement(category.id, i, amt)}
                          onDelete={() => onDeleteAction(category.id, i)} />
                      ))}
                    </div>
                    {editMode && (addOpen.actions ? (
                      <AddForm type="actions" onAdd={(d) => onAddAction(category.id, d)} onCancel={() => setAddOpen((s) => ({ ...s, actions: false }))} />
                    ) : (
                      <button
                        onClick={() => openDialog({ type: "add-goal", categoryId: category.id, categoryName: category.name, kind: "action" })}
                        className="mt-1 text-xs font-semibold cursor-pointer"
                        style={{ color: "var(--color-accent)" }}
                      >
                        + Add action
                      </button>
                    ))}
                  </>
                )}
              </div>

              <div>
                <h3 className="caption text-text-tertiary font-semibold mb-2" style={{ color: headerColor }}>
                  Results · Tracked
                </h3>
                {(category.results || []).length === 0 ? (
                  <EmptyList type="results" canAdd={editMode} categoryId={category.id} categoryName={category.name} onAdd={(d) => onAddResult(category.id, d)} addOpen={addOpen.results} setAddOpen={(v) => setAddOpen((s) => ({ ...s, results: v }))} />
                ) : (
                  <>
                    <div className="flex flex-col gap-0.5">
                      {(category.results || []).map((item, i) => (
                        <ResultRow key={item.id || item.label} item={item} color={headerColor} editable={editMode}
                          index={i}
                          categoryId={category.id}
                          listId={`results:${category.id}`}
                          onMove={(from, to) => onMoveResult(category.id, from, to)}
                          onUpdate={(v) => onResultUpdate(category.id, i, "current", v)}
                          onFieldChange={(field, value) => onResultUpdate(category.id, i, field, value)}
                          onIncrement={(amt) => onResultIncrement && onResultIncrement(category.id, i, amt)}
                          onDelete={() => onDeleteResult(category.id, i)} />
                      ))}
                    </div>
                    {editMode && (addOpen.results ? (
                      <AddForm type="results" onAdd={(d) => onAddResult(category.id, d)} onCancel={() => setAddOpen((s) => ({ ...s, results: false }))} />
                    ) : (
                      <button
                        onClick={() => openDialog({ type: "add-goal", categoryId: category.id, categoryName: category.name, kind: "result" })}
                        className="mt-1 text-xs font-semibold cursor-pointer"
                        style={{ color: "var(--color-accent)" }}
                      >
                        + Add result
                      </button>
                    ))}
                  </>
                )}
              </div>
            </>
          )}
        </div>
      ) : null}
    </section>
  );
});
