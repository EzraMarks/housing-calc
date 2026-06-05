import type { CalcResult } from "../types";
import { $ } from "../format";

export function ComparisonCard({ result, lowResult, highResult, isSelected, onClick, onRemove, canRemove }: {
  result: CalcResult; lowResult?: CalcResult | null; highResult?: CalcResult | null;
  isSelected: boolean; onClick: () => void; onRemove: () => void; canRemove: boolean;
}) {
  const snap10 = result.snapshotAtYear(10);
  const lo10 = lowResult?.snapshotAtYear(10);
  const hi10 = highResult?.snapshotAtYear(10);
  const hasRange = lo10 && hi10;
  const rangeColor = hasRange
    ? (lo10.buyAdvantage > 0 && hi10.buyAdvantage > 0 ? "#2ecc71"
      : lo10.buyAdvantage < 0 && hi10.buyAdvantage < 0 ? "#e74c3c" : "#d4a017")
    : undefined;
  return (
    <div onClick={onClick} style={{
      background: isSelected ? "#2a2a4a" : "#16162a", borderRadius: 8, padding: "10px 14px",
      cursor: "pointer", border: isSelected ? "2px solid #82b1ff" : "2px solid transparent",
      transition: "all 0.15s", position: "relative", flex: "1 1 180px", maxWidth: 280, minWidth: 150,
    }}>
      {canRemove && (
        <button onClick={(e) => { e.stopPropagation(); onRemove(); }}
          style={{ position: "absolute", top: 4, right: 6, background: "none", border: "none",
            color: "#555", cursor: "pointer", fontSize: 14, lineHeight: 1, padding: "2px 4px" }}
          title="Remove scenario">x</button>
      )}
      <div style={{ fontSize: 12, fontWeight: 600, color: isSelected ? "#fff" : "#aaa", marginBottom: 4 }}>
        {result.name}
      </div>
      <div style={{ display: "flex", gap: 10, fontSize: 11 }}>
        <span><span style={{ color: "#666" }}>Net </span><span style={{ color: "#ccc", fontFamily: "'IBM Plex Mono', monospace" }}>{$(result.netMonthly)}/mo</span></span>
        <span>
          <span style={{ color: "#666" }}>10yr </span>
          <span style={{ fontFamily: "'IBM Plex Mono', monospace", fontWeight: 600,
            color: snap10.buyAdvantage > 0 ? "#2ecc71" : "#e74c3c" }}>{$(snap10.buyAdvantage)}</span>
          {hasRange && (
            <span style={{ fontSize: 9, fontFamily: "'IBM Plex Mono', monospace", color: rangeColor, marginLeft: 4 }}>
              ({$(lo10.buyAdvantage)} to {$(hi10.buyAdvantage)})
            </span>
          )}
        </span>
      </div>
    </div>
  );
}
