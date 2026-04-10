import { useState } from "react";

export function InfoBubble({ tip }: { tip: string }) {
  const [show, setShow] = useState(false);
  return (
    <span style={{ position: "relative", display: "inline-block", marginLeft: 4 }}
      onMouseEnter={() => setShow(true)} onMouseLeave={() => setShow(false)}>
      <span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center",
        width: 14, height: 14, borderRadius: "50%", background: "#2a2a4a", color: "#666",
        fontSize: 9, fontWeight: 700, cursor: "help", userSelect: "none" }}>?</span>
      {show && (
        <div style={{ position: "absolute", bottom: "calc(100% + 6px)", left: "50%", transform: "translateX(-50%)",
          background: "#2a2a4a", color: "#ccc", fontSize: 11, lineHeight: 1.4, padding: "8px 10px",
          borderRadius: 6, width: 220, zIndex: 10, border: "1px solid #3a3a5a",
          pointerEvents: "none", whiteSpace: "normal" }}>
          {tip}
          <div style={{ position: "absolute", top: "100%", left: "50%", transform: "translateX(-50%)",
            width: 0, height: 0, borderLeft: "5px solid transparent", borderRight: "5px solid transparent",
            borderTop: "5px solid #3a3a5a" }} />
        </div>
      )}
    </span>
  );
}

export function LabelWithTip({ label, tip }: { label: string; tip?: string }) {
  return (
    <span style={{ color: "#888", display: "inline-flex", alignItems: "center" }}>
      {label}
      {tip && <InfoBubble tip={tip} />}
    </span>
  );
}
