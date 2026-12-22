import { useEffect, useRef, useState } from "react";
import { ROW_H } from "../../lib/notesStorage";

export default function EditNote({ initial, onSave, onCancel }) {
  const [value, setValue] = useState(initial);
  const ref = useRef(null);
  const done = useRef(false);

  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);

  const commit = (save) => {
    if (done.current) return;
    done.current = true;
    if (save && value.trim()) onSave(value.trim());
    else onCancel();
  };

  return (
    <div className="flex items-end gap-2.5" style={{ height: ROW_H, paddingBottom: 3 }}>
      <input
        ref={ref}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") commit(true);
          else if (e.key === "Escape") commit(false);
        }}
        onBlur={() => commit(true)}
        className="flex-1 min-w-0 px-2 rounded-md text-[15px] outline-none"
        style={{
          background: "#EDF6F3",
          border: "1px solid #0B7C73",
          color: "#33291B",
          height: 24,
        }}
      />
    </div>
  );
}