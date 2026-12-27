const canonicalUuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isApiUuid(value: unknown): value is string {
  return typeof value === "string" && canonicalUuid.test(value);
}

export function hasDistinctIds(rows: readonly { id: string }[]) {
  return new Set(rows.map((row) => row.id)).size === rows.length;
}

export function readableRows<T extends { id: string }>(
  rows: readonly T[],
  valid: (row: T) => boolean,
) {
  // A share URL selects by ID regardless of case. A malformed duplicate
  // makes even the readable copy ambiguous.
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const row of rows) {
    if (typeof row?.id !== "string") {
      continue;
    }
    const id = row.id.toLowerCase();
    if (seen.has(id)) {
      duplicates.add(id);
    }
    seen.add(id);
  }
  return rows.filter((row) => valid(row) && !duplicates.has(row.id));
}

export function optionalString(value: unknown) {
  return value === undefined || typeof value === "string";
}
