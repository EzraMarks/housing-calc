import { useState } from "react";
import { $, pf } from "../format";

export function EditableValue({ value, onChange, format = "dollar", formula, onFormulaChange, min, max }: {
  value: number; onChange: (v: number) => void; format?: "dollar" | "percent" | "number";
  formula?: string; onFormulaChange?: (f: string | undefined) => void;
  min?: number; max?: number;
}) {
  const [editing, setEditing] = useState(false);
  const [raw, setRaw] = useState("");
  const display = format === "percent" ? pf(value) : format === "number" ? String(value) : $(value);

  const commit = () => {
    setEditing(false);
    let expr = raw.replace(/[$,%]/g, "").replace(/,/g, "").replace(/x/gi, "*").trim();
    if (!expr) return;
    let v: number;
    try {
      if (/[^0-9+\-*/().  ]/.test(expr)) return;
      v = new Function("return (" + expr + ")")() as number;
    } catch { return; }
    if (!isFinite(v)) return;
    if (format === "percent") v /= 100;
    if (min != null && v < min) v = min;
    if (max != null && v > max) v = max;
    onChange(v);
    if (onFormulaChange) {
      const isFormula = /[+\-*/]/.test(expr) && !/^-?\d+\.?\d*$/.test(expr);
      onFormulaChange(isFormula ? raw.trim() : undefined);
    }
  };

  const startEdit = () => {
    setEditing(true);
    setRaw(formula ?? (format === "percent" ? (value * 100).toFixed(1) : String(Math.round(value))));
  };

  if (editing) return (
    <input autoFocus value={raw}
      onChange={(e) => setRaw(e.target.value)}
      onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()}
      style={{ width: formula ? 140 : 110, textAlign: "right", fontFamily: "'IBM Plex Mono', monospace", fontSize: 13,
        background: "#2a2a3e", color: "#82b1ff", border: "1px solid #555",
        borderRadius: 4, padding: "2px 6px", outline: "none" }} />
  );

  if (formula) return (
    <span onClick={startEdit} style={{ cursor: "text", borderBottom: "1px dashed #555", display: "inline-flex", alignItems: "baseline", gap: 6 }}>
      <span style={{ color: "#82b1ff", fontFamily: "'IBM Plex Mono', monospace", fontSize: 11, fontWeight: 400 }}>{formula}</span>
      <span style={{ color: "#666", fontFamily: "'IBM Plex Mono', monospace", fontSize: 11 }}>{display}</span>
    </span>
  );

  return (
    <span onClick={startEdit}
      style={{ cursor: "text", color: "#82b1ff", fontFamily: "'IBM Plex Mono', monospace", fontSize: 13,
        fontWeight: 600, borderBottom: "1px dashed #555" }}>
      {display}
    </span>
  );
}
