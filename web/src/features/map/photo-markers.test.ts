import { makeShop } from "@/test/fixtures.ts";
import { describe, expect, it } from "vitest";
import { selectVisiblePhotoShops } from "./photo-markers.ts";

describe("selectVisiblePhotoShops", () => {
  const bounds = { north: 35.7, south: 35.68, east: 139.71, west: 139.69 };

  it("includes favorite shops with photos and the selected shop, excluding closed or photo-less shops", () => {
    const fav = makeShop({
      id: "fav",
      lat: 35.69,
      lng: 139.7,
      rate: 85,
      favorite: true,
      coverPhotoUrl: "https://img.example/fav.jpg",
    });
    const normal = makeShop({
      id: "normal",
      lat: 35.691,
      lng: 139.701,
      rate: 60,
      favorite: false,
      coverPhotoUrl: "https://img.example/normal.jpg",
    });
    const closedFav = makeShop({
      id: "closed-fav",
      lat: 35.692,
      lng: 139.702,
      rate: 90,
      favorite: true,
      closedAt: "2020-01-01",
      coverPhotoUrl: "https://img.example/closed.jpg",
    });
    const noPhoto = makeShop({
      id: "no-photo",
      lat: 35.693,
      lng: 139.703,
      rate: 95,
      favorite: true,
      coverPhotoUrl: undefined,
    });

    expect(
      selectVisiblePhotoShops(
        [fav, normal, closedFav, noPhoto],
        null,
        bounds,
      ).map((s) => s.id),
    ).toEqual(["fav"]);

    expect(
      selectVisiblePhotoShops(
        [fav, normal, closedFav, noPhoto],
        "normal",
        bounds,
      ).map((s) => s.id),
    ).toEqual(["normal", "fav"]);
  });

  it("culls off-screen favorites while keeping the selected shop and respecting the marker cap", () => {
    const insideLow = makeShop({
      id: "in-low",
      lat: 35.69,
      lng: 139.7,
      rate: 80,
      favorite: true,
      coverThumbUrl: "https://img.example/low-thumb.jpg",
    });
    const insideHigh = makeShop({
      id: "in-high",
      lat: 35.695,
      lng: 139.705,
      rate: 100,
      favorite: true,
      coverThumbUrl: "https://img.example/high-thumb.jpg",
    });
    const farAway = makeShop({
      id: "far",
      lat: 34.0,
      lng: 135.0,
      rate: 95,
      favorite: true,
      coverPhotoUrl: "https://img.example/far.jpg",
    });

    expect(
      selectVisiblePhotoShops([insideLow, insideHigh, farAway], null, bounds, 1).map(
        (s) => s.id,
      ),
    ).toEqual(["in-high"]);

    expect(
      selectVisiblePhotoShops([insideLow, insideHigh, farAway], "far", bounds, 2).map(
        (s) => s.id,
      ),
    ).toEqual(["far", "in-high"]);
  });
});
