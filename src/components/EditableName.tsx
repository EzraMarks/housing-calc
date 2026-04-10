import { useState } from "react";

export function EditableName({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [raw, setRaw] = useState(value);

  const commit = () => {
    setEditing(false);
    if (raw.trim()) onChange(raw.trim());
  };

  if (editing) return (
    <input autoFocus value={raw}
      onChange={(e) => setRaw(e.target.value)}
      onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()}
      style={{ width: "100%", fontWeight: 700, fontSize: 13, background: "#2a2a3e", color: "#fff",
        border: "1px solid #555", borderRadius: 4, padding: "2px 6px", outline: "none", marginBottom: 10 }} />
  );

  return (
    <div onClick={() => { setEditing(true); setRaw(value); }}
      style={{ fontSize: 13, fontWeight: 700, color: "#fff", cursor: "text",
        borderBottom: "1px dashed #555", marginBottom: 10, paddingBottom: 2, display: "inline-block" }}>
      {value}
    </div>
  );
}

export function EditableUrl({ value, onChange }: { value?: string; onChange: (v: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [raw, setRaw] = useState(value ?? "");

  const commit = () => {
    setEditing(false);
    onChange(raw.trim());
  };

  if (editing) return (
    <input autoFocus value={raw} placeholder="https://zillow.com/..."
      onChange={(e) => setRaw(e.target.value)}
      onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()}
      style={{ width: "100%", fontSize: 11, background: "#2a2a3e", color: "#82b1ff",
        border: "1px solid #555", borderRadius: 4, padding: "2px 6px", outline: "none", marginBottom: 10 }} />
  );

  if (!value) return (
    <div onClick={() => { setEditing(true); setRaw(""); }}
      style={{ fontSize: 11, color: "#555", cursor: "pointer", marginBottom: 10 }}>
      + Add listing link
    </div>
  );

  const hostname = (() => { try { return new URL(value).hostname.replace("www.", ""); } catch { return "link"; } })();

  return (
    <div style={{ fontSize: 11, marginBottom: 10, display: "flex", alignItems: "center", gap: 6 }}>
      <a href={value} target="_blank" rel="noopener noreferrer"
        style={{ color: "#82b1ff", textDecoration: "none" }}>
        {hostname}
      </a>
      <span onClick={() => { setEditing(true); setRaw(value); }}
        style={{ color: "#555", cursor: "pointer", fontSize: 10 }}>edit</span>
    </div>
  );
}
