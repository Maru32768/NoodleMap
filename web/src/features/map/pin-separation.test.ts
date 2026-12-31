import { distanceM } from "@/features/map/lat-lng.ts";
import {
  formatPinShiftNotice,
  MIN_PIN_SEPARATION_METERS,
  type PinNeighbor,
  separateShopPin,
  TARGET_PIN_SEPARATION_METERS,
} from "@/features/map/pin-separation.ts";
import { describe, expect, it } from "vitest";

const BASE = { lat: 35.6812, lng: 139.7671 };

function shop(id: string, name: string, lat: number, lng: number): PinNeighbor {
  return { id, name, lat, lng };
}

describe("separateShopPin", () => {
  it("leaves coordinates untouched when every other shop is at least 5m away", () => {
    // 0.000046 deg north is ~5.11 m (>= 5 m).
    const existing = [shop("a", "麺屋A", BASE.lat + 0.000046, BASE.lng)];
    const result = separateShopPin(BASE, existing);
    expect(result).toEqual({ shifted: false, lat: BASE.lat, lng: BASE.lng });
  });

  it("shifts an overlapping point to at least 6m from every shop and reports the avoided shop", () => {
    const existing = [shop("a", "麺屋A", BASE.lat, BASE.lng)];
    const result = separateShopPin(BASE, existing);
    expect(result.shifted).toBe(true);
    if (!result.shifted) {
      throw new Error("expected shift");
    }
    expect(distanceM(result, existing[0])).toBeGreaterThanOrEqual(
      TARGET_PIN_SEPARATION_METERS,
    );
    expect(distanceM(result, existing[0])).toBeLessThan(7);
    expect(result.avoidedShops.map((s) => s.name)).toEqual(["麺屋A"]);
    expect(formatPinShiftNotice(result)).toBe(
      "｢麺屋A｣と重なるため、ピンを6mずらしました",
    );
  });

  it("pushes radially along the shortest direction when slightly inside 5m", () => {
    // ~3 m north of shop A; moving ~3 m further north reaches 6 m.
    const existing = [shop("a", "麺屋A", BASE.lat, BASE.lng)];
    const input = { lat: BASE.lat + 0.000027, lng: BASE.lng };
    expect(distanceM(input, existing[0])).toBeLessThan(
      MIN_PIN_SEPARATION_METERS,
    );

    const result = separateShopPin(input, existing);
    expect(result.shifted).toBe(true);
    if (!result.shifted) {
      throw new Error("expected shift");
    }
    expect(distanceM(result, existing[0])).toBeGreaterThanOrEqual(
      TARGET_PIN_SEPARATION_METERS,
    );
    expect(result.movedMeters).toBeLessThan(4);
  });

  it("separates 3 or more shops placed at the exact same coordinate sequentially", () => {
    const placed: PinNeighbor[] = [shop("s1", "1号店", BASE.lat, BASE.lng)];
    for (let i = 2; i <= 8; i++) {
      const result = separateShopPin(BASE, placed);
      expect(result.shifted).toBe(true);
      if (!result.shifted) {
        throw new Error(`expected shift for shop ${i}`);
      }
      for (const prev of placed) {
        expect(distanceM(result, prev)).toBeGreaterThanOrEqual(
          TARGET_PIN_SEPARATION_METERS,
        );
      }
      placed.push(shop(`s${i}`, `${i}号店`, result.lat, result.lng));
    }

    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        expect(distanceM(placed[i], placed[j])).toBeGreaterThanOrEqual(
          TARGET_PIN_SEPARATION_METERS,
        );
      }
    }
  });

  it("avoids shifting into a second nearby shop in a dense cluster", () => {
    const existing = [
      shop("a", "麺屋A", BASE.lat, BASE.lng),
      // Place another shop 6.2 m east (the first ring direction).
      shop("b", "麺屋B", BASE.lat, BASE.lng + 0.000068),
      shop("c", "麺屋C", BASE.lat + 0.000056, BASE.lng),
    ];
    const result = separateShopPin(BASE, existing);
    expect(result.shifted).toBe(true);
    if (!result.shifted) {
      throw new Error("expected shift");
    }
    for (const s of existing) {
      expect(distanceM(result, s)).toBeGreaterThanOrEqual(
        TARGET_PIN_SEPARATION_METERS,
      );
    }
  });

  it("excludes the shop being edited when excludeShopId is given", () => {
    const self = shop("self", "自店", BASE.lat, BASE.lng);
    const result = separateShopPin(
      { lat: BASE.lat + 0.00001, lng: BASE.lng },
      [self],
      { excludeShopId: "self" },
    );
    expect(result).toEqual({
      shifted: false,
      lat: BASE.lat + 0.00001,
      lng: BASE.lng,
    });
  });

  it("finds the sliver between three shops instead of going around them", () => {
    const point = { lat: 35.6812, lng: 139.7671 };
    const existing = [
      shop("a", "麺屋A", 35.681256, 139.76714),
      shop("b", "麺屋B", 35.681162, 139.767128),
      shop("c", "麺屋C", 35.681218, 139.767034),
    ];

    const result = separateShopPin(point, existing);

    if (!result.shifted) {
      throw new Error("expected shift");
    }
    expect(result.movedMeters).toBeLessThan(2);
    for (const other of existing) {
      expect(distanceM(result, other)).toBeGreaterThanOrEqual(
        TARGET_PIN_SEPARATION_METERS,
      );
    }
  });

  it("is deterministic for the same input", () => {
    const existing = [
      shop("a", "麺屋A", BASE.lat, BASE.lng),
      shop("b", "麺屋B", BASE.lat, BASE.lng),
    ];
    const first = separateShopPin(BASE, existing);
    const second = separateShopPin(BASE, existing);
    expect(first).toEqual(second);
    if (first.shifted) {
      expect(formatPinShiftNotice(first)).toBe(
        "｢麺屋A｣ほか1店と重なるため、ピンを6mずらしました",
      );
    }
  });
});
