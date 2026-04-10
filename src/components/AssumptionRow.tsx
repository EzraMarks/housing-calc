import { LabelWithTip } from "./InfoBubble";
import { EditableValue } from "./EditableValue";

export function AssumptionRow({ label, value, onChange, format, tip, formula, onFormulaChange }: {
  label: string; value: number; onChange: (v: number) => void; format?: "dollar" | "percent" | "number";
  tip?: string; formula?: string; onFormulaChange?: (f: string | undefined) => void;
}) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", padding: "3px 0", fontSize: 12 }}>
      <LabelWithTip label={label} tip={tip} />
      <EditableValue value={value} onChange={onChange} format={format} formula={formula} onFormulaChange={onFormulaChange} />
    </div>
  );
}
