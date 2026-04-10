// ============================================================
// TRACED VALUES — numbers that remember how they were derived
// ============================================================

export interface TracedTerm {
  label: string;
  value: number;
  sign: "+" | "-";
}

export interface Traced {
  value: number;
  label: string;
  terms: TracedTerm[];
}

/**
 * Create a Traced value by summing/subtracting its terms.
 * The .value is the arithmetic result; the .terms array is the breakdown.
 */
export function traced(label: string, terms: TracedTerm[]): Traced {
  let value = 0;
  for (const t of terms) {
    value += t.sign === "+" ? t.value : -t.value;
  }
  return { value, label, terms };
}
