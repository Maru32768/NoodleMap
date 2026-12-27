const canonicalUuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isApiUuid(value: unknown): value is string {
  return typeof value === "string" && canonicalUuid.test(value);
}

export function hasDistinctIds(rows: readonly { id: string }[]) {
  return new Set(rows.map((row) => row.id)).size === rows.length;
}

export function optionalString(value: unknown) {
  return value === undefined || typeof value === "string";
}
