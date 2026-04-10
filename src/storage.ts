import type { SaveData } from "./types";

const STORAGE_KEY = "housing-calc";

export function loadFromStorage(): SaveData | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as SaveData;
  } catch {
    return null;
  }
}

export function saveToStorage(data: SaveData) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
}

export function exportJson(data: SaveData) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "housing-calc.json";
  link.click();
  URL.revokeObjectURL(url);
}
