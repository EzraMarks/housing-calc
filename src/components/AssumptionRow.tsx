import { useState } from "react";
import { LabelWithTip } from "./InfoBubble";
import { EditableValue } from "./EditableValue";

export function AssumptionRow({ label, value, onChange, format, tip, formula, onFormulaChange, range, onRangeChange, min, max }: {
  label: string; value: number; onChange: (v: number) => void; format?: "dollar" | "percent" | "number";
  tip?: string; formula?: string; onFormulaChange?: (f: string | undefined) => void;
  range?: number; onRangeChange?: (r: number | undefined) => void;
  min?: number; max?: number;
}) {
  const [editingRange, setEditingRange] = useState(false);
  const [rawRange, setRawRange] = useState("");

  const commitRange = () => {
    setEditingRange(false);
    const expr = rawRange.replace(/[±%]/g, "").trim();
    if (!expr) { onRangeChange?.(undefined); return; }
    const v = parseFloat(expr);
    if (!isFinite(v) || v < 0) return;
    const delta = format === "percent" ? v / 100 : v;
    onRangeChange?.(delta > 0 ? delta : undefined);
  };

  const startEditRange = () => {
    setEditingRange(true);
    setRawRange(range ? (format === "percent" ? (range * 100).toFixed(1) : String(range)) : "");
  };

  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "3px 0", fontSize: 12 }}>
      <LabelWithTip label={label} tip={tip} />
      <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
        <EditableValue value={value} onChange={onChange} format={format} formula={formula} onFormulaChange={onFormulaChange} min={min} max={max} />
        {onRangeChange && (
          editingRange ? (
            <input autoFocus value={rawRange} placeholder="±"
              onChange={(e) => setRawRange(e.target.value)}
              onBlur={commitRange} onKeyDown={(e) => e.key === "Enter" && commitRange()}
              style={{ width: 38, textAlign: "center", fontFamily: "'IBM Plex Mono', monospace", fontSize: 10,
                background: "#2a2a3e", color: "#c9a0dc", border: "1px solid #555",
                borderRadius: 3, padding: "1px 3px", outline: "none" }} />
          ) : range ? (
            <span onClick={startEditRange}
              style={{ fontSize: 10, fontFamily: "'IBM Plex Mono', monospace", color: "#c9a0dc",
                cursor: "pointer", borderBottom: "1px dashed #555", whiteSpace: "nowrap" }}>
              ±{format === "percent" ? (range * 100).toFixed(1) + "%" : range}
            </span>
          ) : (
            <span onClick={startEditRange}
              style={{ fontSize: 9, color: "#444", cursor: "pointer", userSelect: "none" }}>
              ±
            </span>
          )
        )}
      </span>
    </div>
  );
}
