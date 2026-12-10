export interface HeaderOptionList { key: string; values: string[] }

export function withCurrent(values: readonly string[], current: string | undefined): { values: string[]; currentNotInList: boolean } {
  const missing = current !== undefined && current !== "" && !values.includes(current);
  return { values: missing ? [current, ...values] : [...values], currentNotInList: missing };
}

function distance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row.push(Math.min(row[j - 1]! + 1, previous[j]! + 1, previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)));
    }
    previous = row;
  }
  return previous[b.length]!;
}

export function closestMatches(input: string, values: readonly string[], limit = 5): string[] {
  if (!input || limit <= 0) return [];
  const query = input.toLowerCase();
  return [...new Set(values)].map((value, index) => {
    const lower = value.toLowerCase();
    return { value, index, rank: lower === query ? 0 : lower.includes(query) ? 1 : 2, distance: distance(query, lower) };
  }).sort((a, b) => a.rank - b.rank || a.distance - b.distance || a.index - b.index)
    .slice(0, limit).map(item => item.value);
}

export function validateConstant(input: string, values: readonly string[]): { ok: true } | { ok: false; code: "UNKNOWN_CONSTANT"; message: string; closest: string[] } {
  if (values.includes(input)) return { ok: true };
  const closest = closestMatches(input, values);
  return { ok: false, code: "UNKNOWN_CONSTANT", message: `Unknown constant ${input}. Closest matches: ${closest.join(", ") || "none"}`, closest };
}
