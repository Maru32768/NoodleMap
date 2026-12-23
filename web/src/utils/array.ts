import { useMemo, useState } from "react";

function compareSortValues(av: unknown, bv: unknown): number {
  if (typeof av === "string" && typeof bv === "string") {
    return av.localeCompare(bv, "ja");
  }
  if (typeof av === "number" && typeof bv === "number") {
    return av > bv ? 1 : av < bv ? -1 : 0;
  }
  if (typeof av === "boolean" && typeof bv === "boolean") {
    return Number(av) - Number(bv);
  }
  return 0;
}

export function useSort<T extends object>(
  data: T[],
  initialSortKey?: keyof T,
  initialSortOrder?: "ASC" | "DESC",
) {
  const [sortKey, setSortKey] = useState<keyof T | undefined>(initialSortKey);
  const [sortOrder, setSortOrder] = useState<"ASC" | "DESC" | undefined>(
    initialSortOrder,
  );

  const sortedData = useMemo(() => {
    if (sortKey && sortOrder) {
      return data.toSorted((a, b) => {
        const direction = sortOrder === "ASC" ? 1 : -1;
        return compareSortValues(a[sortKey], b[sortKey]) * direction;
      });
    }
    return data;
  }, [data, sortKey, sortOrder]);

  return {
    sortedData,
    sortKey,
    setSortKey,
    sortOrder,
    setSortOrder,
  };
}
