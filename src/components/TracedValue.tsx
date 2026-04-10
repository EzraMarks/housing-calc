import { useState } from "react";
import type { Traced } from "../calc/traced";
import { $ } from "../format";

/**
 * Renders a number with an expandable breakdown showing how it was computed.
 * When collapsed: just the formatted value.
 * When expanded: the value plus each contributing term with its sign.
 */
export function TracedValue({ traced, color }: { traced: Traced; color?: string }) {
  const [open, setOpen] = useState(false);

  if (!traced.terms || traced.terms.length === 0) {
    return <span style={{ fontFamily: "'IBM Plex Mono', monospace", color: color ?? "#ccc" }}>{$(traced.value)}</span>;
  }

  return (
    <span style={{ display: "inline-flex", flexDirection: "column", alignItems: "flex-end" }}>
      <span
        onClick={() => setOpen(!open)}
        style={{
          fontFamily: "'IBM Plex Mono', monospace", color: color ?? "#ccc",
          cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 4,
        }}
      >
        {$(traced.value)}
        <span style={{ fontSize: 9, color: "#555", userSelect: "none" }}>{open ? "[-]" : "[+]"}</span>
      </span>
      {open && (
        <div style={{
          marginTop: 4, padding: "6px 0", fontSize: 11, lineHeight: 1.8,
          borderTop: "1px solid #2a2a3e", minWidth: 240,
        }}>
          {traced.terms.map((t, i) => (
            <div key={i} style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
              <span style={{ color: t.sign === "+" ? "#7fb87f" : "#c07070" }}>
                {t.sign === "+" ? "+" : "\u2212"} {t.label}
              </span>
              <span style={{
                fontFamily: "'IBM Plex Mono', monospace", whiteSpace: "nowrap",
                color: t.sign === "+" ? "#7fb87f" : "#c07070",
              }}>
                {$(t.value)}
              </span>
            </div>
          ))}
        </div>
      )}
    </span>
  );
}
