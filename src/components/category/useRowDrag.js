/**
 * Drag-to-reorder for a single row, used by both the task and the result lists.
 *
 * The dragged row carries its own index in the payload and a drop target only
 * accepts an index from the same list, so a task cannot be dropped onto a result
 * or across categories. Rows are only draggable while the card is in edit mode,
 * matching how categories already behave.
 *
 * A row lives inside a card that is itself draggable, so every handler stops
 * propagation. Without that the card's own dragstart runs second and overwrites
 * the row's payload with a bare category index, which then fails to parse and
 * the drop silently does nothing.
 *
 * The card drag carries the bare index ("2") while a row drag carries a JSON
 * object ({listId, index}). Only row payloads may be swallowed here: a category
 * drag dropped over a card's rows/body must bubble up to the card's own
 * onDragOver/onDrop, or the drop is silently ignored.
 */
function parseRowPayload(raw) {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw);
    return data && typeof data === "object" && typeof data.listId === "string" ? data : null;
  } catch {
    return null;
  }
}

export function useRowDrag({ editable, index, onMove, listId }) {
  const onDragStart = (e) => {
    e.stopPropagation();
    if (!editable || !onMove) { e.preventDefault(); return; }
    e.dataTransfer.setData("text/plain", JSON.stringify({ listId, index }));
    e.dataTransfer.effectAllowed = "move";
    e.currentTarget.classList.add("dragging");
  };

  const onDragOver = (e) => {
    const raw = e.dataTransfer.getData("text/plain");
    // getData is not readable during dragover in every browser; only guard the
    // ones we cannot decode rather than blocking a legitimate drop.
    if (raw) {
      const payload = parseRowPayload(raw);
      // Not a row payload (e.g. a category drag): let the card handle it.
      if (!payload) return;
      e.stopPropagation();
      if (!editable || !onMove) return;
      if (payload.listId !== listId) return;
    } else {
      e.stopPropagation();
      if (!editable || !onMove) return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
  };

  const onDrop = (e) => {
    const payload = parseRowPayload(e.dataTransfer.getData("text/plain"));
    // Not a row payload (e.g. a category drag): bubble up to the card's onDrop.
    if (!payload) return;
    e.stopPropagation();
    e.preventDefault();
    e.currentTarget.classList.remove("dragging");
    if (!editable || !onMove) return;
    const { listId: fromList, index: from } = payload;
    if (fromList !== listId) return;
    if (typeof from === "number" && from !== index) onMove(from, index);
  };

  const onDragEnd = (e) => {
    e.stopPropagation();
    e.currentTarget.classList.remove("dragging");
  };

  return { draggable: !!editable, onDragStart, onDragOver, onDrop, onDragEnd };
}
