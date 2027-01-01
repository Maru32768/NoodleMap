import { makeShop } from "@/test/fixtures.ts";
import maplibregl, { type Map as MapLibreMap } from "maplibre-gl";
import { describe, expect, it, vi } from "vitest";
import {
  createPhotoMarkersController,
  formatPhotoPinScore,
  selectVisiblePhotoShops,
} from "./photo-markers.ts";

describe("selectVisiblePhotoShops", () => {
  const bounds = { north: 35.7, south: 35.68, east: 139.71, west: 139.69 };

  it("keeps padded photo pins on both sides of the antimeridian", () => {
    const shops = [-168, 168, 0].map((lng) =>
      makeShop({
        lng,
        lat: 35.69,
        favorite: true,
        coverPhotoUrl: "https://img.example/fav.jpg",
      }),
    );
    for (const east of [190, -170]) {
      const view = { ...bounds, west: 170, east };
      const visible = selectVisiblePhotoShops(shops, null, view);
      expect(visible.map(({ lng }) => lng).sort((a, b) => a - b)).toEqual([
        -168, 168,
      ]);
    }
  });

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

describe("formatPhotoPinScore", () => {
  it("keeps integer scores compact and preserves one decimal place like PreferenceBadge", () => {
    expect(formatPhotoPinScore(undefined)).toBe("");
    expect(formatPhotoPinScore(80)).toBe("80");
    expect(formatPhotoPinScore(79.5)).toBe("79.5");
  });
});

describe("createPhotoMarkersController", () => {
  it("preserves MapLibre marker root classes and keeps broken photo markers hidden across syncs", () => {
    const container = document.createElement("div");
    const fakeMap = {
      getContainer: () => container,
      getBounds: () => ({
        getNorth: () => 35.7,
        getSouth: () => 35.68,
        getEast: () => 139.71,
        getWest: () => 139.69,
      }),
      project: () => new maplibregl.Point(100, 100),
      transform: {
        locationPoint: () => new maplibregl.Point(100, 100),
        elevation: () => 0,
      },
      _getMapId: () => 1,
      on: vi.fn(),
      off: vi.fn(),
    } as unknown as MapLibreMap;

    const addToSpy = vi
      .spyOn(maplibregl.Marker.prototype, "addTo")
      .mockImplementation(function (this: maplibregl.Marker) {
        const el = this.getElement();
        el.classList.add("maplibregl-marker");
        container.appendChild(el);
        return this;
      });
    const removeSpy = vi
      .spyOn(maplibregl.Marker.prototype, "remove")
      .mockImplementation(function (this: maplibregl.Marker) {
        this.getElement().remove();
        return this;
      });

    try {
      const controller = createPhotoMarkersController(fakeMap, vi.fn());
      const shop = makeShop({
        id: "fav-1",
        name: "テスト麺",
        lat: 35.69,
        lng: 139.7,
        rate: 89.5,
        favorite: true,
        coverThumbUrl: "https://img.example/broken.jpg",
      });

      controller.setShops([shop]);

      const wrapper = container.firstElementChild as HTMLDivElement;
      const button = wrapper.querySelector("button") as HTMLButtonElement;
      const img = wrapper.querySelector("img") as HTMLImageElement;

      expect(wrapper.classList.contains("maplibregl-marker")).toBe(true);
      expect(wrapper.classList.contains("nm-photo-pin-wrap")).toBe(true);
      expect(button.textContent).toContain("89.5");
      const paused = button.querySelector<HTMLElement>(".nm-photo-pin__paused");
      expect(paused?.style.display).toBe("none");

      const hoverClass = "nm-photo-pin-wrap--hover";
      expect(controller.setHovered("fav-1")).toBe(true);
      expect(wrapper.classList.contains(hoverClass)).toBe(true);
      expect(controller.setHovered("no-photo")).toBe(false);
      expect(wrapper.classList.contains(hoverClass)).toBe(false);

      img.dispatchEvent(new Event("error"));
      expect(button.classList.contains("nm-photo-pin--broken")).toBe(true);
      // A broken photo is hidden, so the pin under it is the one to enlarge.
      expect(controller.setHovered("fav-1")).toBe(false);
      expect(wrapper.classList.contains(hoverClass)).toBe(false);

      // Re-syncing with the same URL must keep both MapLibre's root class and --broken.
      controller.setSelected("fav-1");
      expect(wrapper.classList.contains("maplibregl-marker")).toBe(true);
      expect(button.classList.contains("nm-photo-pin--broken")).toBe(true);
      expect(button.classList.contains("nm-photo-pin--selected")).toBe(true);

      // Updating the URL clears the broken state for a fresh load.
      controller.setShops([
        {
          ...shop,
          coverThumbUrl: "https://img.example/fixed.jpg",
          closureStatus: "temporarilyClosed",
        },
      ]);
      expect(button.classList.contains("nm-photo-pin--broken")).toBe(false);
      expect(paused?.style.display).toBe("grid");
      expect(button.getAttribute("aria-label")).toBe(
        "テスト麺(ラーメン、臨時休業)",
      );

      // Does not subscribe directly to raw map moveend (wheelZoom fires it per frame).
      expect(fakeMap.on).not.toHaveBeenCalled();

      controller.dispose();
    } finally {
      addToSpy.mockRestore();
      removeSpy.mockRestore();
    }
  });

  it("applies selected-shop priority, viewport culling, marker cap, and skips unchanged DOM writes on re-sync", () => {
    const container = document.createElement("div");
    const fakeMap = {
      getContainer: () => container,
      getBounds: () => ({
        getNorth: () => 35.7,
        getSouth: () => 35.68,
        getEast: () => 139.71,
        getWest: () => 139.69,
      }),
      project: () => new maplibregl.Point(100, 100),
      transform: {
        locationPoint: () => new maplibregl.Point(100, 100),
        elevation: () => 0,
      },
      _getMapId: () => 1,
      on: vi.fn(),
      off: vi.fn(),
    } as unknown as MapLibreMap;

    const addToSpy = vi
      .spyOn(maplibregl.Marker.prototype, "addTo")
      .mockImplementation(function (this: maplibregl.Marker) {
        const el = this.getElement();
        el.classList.add("maplibregl-marker");
        container.appendChild(el);
        return this;
      });
    const removeSpy = vi
      .spyOn(maplibregl.Marker.prototype, "remove")
      .mockImplementation(function (this: maplibregl.Marker) {
        this.getElement().remove();
        return this;
      });

    try {
      const low = makeShop({
        id: "low",
        name: "低レート",
        lat: 35.69,
        lng: 139.7,
        rate: 80,
        favorite: true,
        coverThumbUrl: "https://img.example/low.jpg",
      });
      const high = makeShop({
        id: "high",
        name: "高レート",
        lat: 35.695,
        lng: 139.705,
        rate: 95,
        favorite: true,
        coverThumbUrl: "https://img.example/high.jpg",
      });
      const far = makeShop({
        id: "far",
        name: "遠方",
        lat: 34.0,
        lng: 135.0,
        rate: 60,
        favorite: false,
        coverThumbUrl: "https://img.example/far.jpg",
      });

      const controller = createPhotoMarkersController(fakeMap, vi.fn(), 2);
      controller.setShops([low, high, far]);
      expect(
        Array.from(container.querySelectorAll("button")).map((b) => b.title),
      ).toEqual(["高レート", "低レート"]);

      // Selecting the off-screen non-favorite shop brings it in ahead of the lower-rated favorite.
      controller.setSelected("far");
      expect(
        Array.from(container.querySelectorAll("button")).map((b) => b.title),
      ).toEqual(["高レート", "遠方"]);

      // Unchanged re-sync must not rewrite button attributes.
      const btn = container.querySelector("button") as HTMLButtonElement;
      const setAttrSpy = vi.spyOn(btn, "setAttribute");
      controller.sync();
      expect(setAttrSpy).not.toHaveBeenCalled();

      controller.dispose();
    } finally {
      addToSpy.mockRestore();
      removeSpy.mockRestore();
    }
  });
});
