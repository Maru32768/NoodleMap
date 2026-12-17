import { buildNearestKmMap, LatLngPoint } from "@/features/map/nearest-km.ts";
import { describe, expect, it } from "vitest";

function bruteForceNearestKmMap(
  shops: readonly LatLngPoint[],
): Map<string, number> {
  const result = new Map<string, number>();
  for (const r of shops) {
    let minSq = Infinity;
    for (const o of shops) {
      if (o.id === r.id) {
        continue;
      }
      const dLat = (r.lat - o.lat) * 111;
      const dLng = (r.lng - o.lng) * 91;
      const dSq = dLat * dLat + dLng * dLng;
      if (dSq < minSq) {
        minSq = dSq;
      }
    }
    result.set(r.id, minSq === Infinity ? 99 : Math.sqrt(minSq));
  }
  return result;
}

describe("buildNearestKmMap", () => {
  it("handles empty and single-shop inputs", () => {
    expect([...buildNearestKmMap([])]).toEqual([]);
    expect([...buildNearestKmMap([{ id: "a", lat: 35.68, lng: 139.7 }])]).toEqual([
      ["a", 99],
    ]);
  });

  it("matches brute-force distances across dense, cell-boundary, duplicate, and isolated shops", () => {
    const shops: LatLngPoint[] = [
      // Duplicate coordinates (distance 0).
      { id: "dup-1", lat: 35.6895, lng: 139.7005 },
      { id: "dup-2", lat: 35.6895, lng: 139.7005 },
      // Dense cluster across multiple 5 km cell boundaries.
      ...Array.from({ length: 120 }, (_, i) => ({
        id: `cluster-${i}`,
        lat: 35.6 + (i % 15) * 0.012,
        lng: 139.6 + Math.floor(i / 15) * 0.018,
      })),
      // Sparse shops > 5 km apart (fallback path).
      { id: "yokohama", lat: 35.4437, lng: 139.638 },
      { id: "sapporo", lat: 43.0618, lng: 141.3545 },
      { id: "naha", lat: 26.2124, lng: 127.6809 },
    ];

    const actual = buildNearestKmMap(shops);
    const expected = bruteForceNearestKmMap(shops);

    expect(actual.size).toBe(expected.size);
    for (const [id, dist] of expected) {
      expect(actual.get(id)).toBeCloseTo(dist, 9);
    }
  });
});
