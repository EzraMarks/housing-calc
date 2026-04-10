import type { CostBreakdownItem } from "../types";
import { $ } from "../format";

export function CostBar({ breakdown, rental, total }: { breakdown: CostBreakdownItem[]; rental: number; total: number }) {
  return (
    <div style={{ marginBottom: 12 }}>
      <div style={{ display: "flex", borderRadius: 6, overflow: "hidden", height: 28, marginBottom: 8 }}>
        {breakdown.map((item, i) => (
          <div key={i} title={`${item.label}: ${$(item.value)}/mo (${(item.pct * 100).toFixed(0)}%)`}
            style={{ flex: item.pct, background: item.color, display: "flex", alignItems: "center",
              justifyContent: "center", fontSize: 10, fontWeight: 600, color: "#fff",
              minWidth: item.pct > 0.08 ? 50 : 0, overflow: "hidden", cursor: "default" }}>
            {item.pct > 0.08 && item.label}
          </div>
        ))}
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "3px 14px", fontSize: 12 }}>
        {breakdown.map((item, i) => (
          <div key={i} style={{ display: "flex", alignItems: "center", gap: 5 }}>
            <div style={{ width: 8, height: 8, borderRadius: 2, background: item.color }} />
            <span style={{ color: "#999" }}>{item.label}</span>
            <span style={{ color: "#ddd", fontFamily: "'IBM Plex Mono', monospace", fontWeight: 600, fontSize: 12 }}>{$(item.value)}</span>
          </div>
        ))}
        {rental > 0 && (
          <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
            <div style={{ width: 8, height: 8, borderRadius: 2, background: "#9b59b6" }} />
            <span style={{ color: "#999" }}>Rental Income</span>
            <span style={{ color: "#2ecc71", fontFamily: "'IBM Plex Mono', monospace", fontWeight: 600, fontSize: 12 }}>-{$(rental)}</span>
          </div>
        )}
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center",
        marginTop: 8, paddingTop: 6, borderTop: "1px solid #2a2a3e" }}>
        <span style={{ fontSize: 13, fontWeight: 700, color: "#aaa" }}>Buy Cost/mo</span>
        <span style={{ fontSize: 16, fontWeight: 700, color: "#fff", fontFamily: "'IBM Plex Mono', monospace" }}>{$(total)}</span>
      </div>
    </div>
  );
}
