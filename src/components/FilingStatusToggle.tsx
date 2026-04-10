import type { FilingStatus } from "../types";

export function FilingStatusToggle({ value, onChange }: { value: FilingStatus; onChange: (v: FilingStatus) => void }) {
  return (
    <span style={{ display: "inline-flex", gap: 2 }}>
      {(["single", "married"] as const).map((opt) => (
        <button key={opt} onClick={() => onChange(opt)}
          style={{
            background: value === opt ? "#82b1ff" : "#2a2a3e",
            color: value === opt ? "#0f0f1a" : "#666",
            border: "none", borderRadius: 4, padding: "2px 8px",
            fontSize: 11, fontWeight: 600, cursor: "pointer",
          }}>
          {opt}
        </button>
      ))}
    </span>
  );
}
