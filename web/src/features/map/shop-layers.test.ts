import { makeShop } from "@/test/fixtures.ts";
import type { MapLayerMouseEvent, Map as MapLibreMap } from "maplibre-gl";
import { afterEach, expect, it, vi } from "vitest";
import {
  createShopLayersController,
  selectedShopFilter,
  toPointGeoJson,
  toShopsGeoJson,
} from "./shop-layers.ts";

afterEach(() => {
  vi.useRealTimers();
});

function createFakeMap() {
  const order: string[] = [];
  const sources = new Map<string, { setData: ReturnType<typeof vi.fn> }>();
  const layers = new Set<string>();
  const listeners = new Map<
    string,
    Array<(event: MapLayerMouseEvent) => void>
  >();
  const addSource = vi.fn((id: string) => {
    order.push(id);
    sources.set(id, { setData: vi.fn() });
  });
  const addLayer = vi.fn(({ id }: { id: string }) => {
    order.push(id);
    layers.add(id);
  });
  const getSource = vi.fn((id: string) => sources.get(id));
  const getLayer = vi.fn((id: string) => (layers.has(id) ? {} : undefined));
  const setFilter = vi.fn();
  const on = vi.fn(
    (
      type: string,
      layerId: string,
      handler: (event: MapLayerMouseEvent) => void,
    ) => {
      const key = `${type}:${layerId}`;
      listeners.set(key, [...(listeners.get(key) ?? []), handler]);
    },
  );
  const off = vi.fn(
    (
      type: string,
      layerId: string,
      handler: (event: MapLayerMouseEvent) => void,
    ) => {
      const key = `${type}:${layerId}`;
      listeners.set(
        key,
        (listeners.get(key) ?? []).filter((item) => item !== handler),
      );
    },
  );
  const firePinClick = (event: MapLayerMouseEvent) => {
    for (const handler of listeners.get("click:shop-pins") ?? []) {
      handler(event);
    }
  };
  return {
    map: {
      addSource,
      addLayer,
      getSource,
      getLayer,
      setFilter,
      on,
      off,
    } as unknown as MapLibreMap,
    order,
    sources,
    addSource,
    addLayer,
    setFilter,
    firePinClick,
  };
}

it("projects shops in order with the matching icon and distance", () => {
  const shops = [
    makeShop({ lat: 35, lng: 139 }),
    makeShop({
      lat: 36,
      lng: 139,
      category: "udon",
      eaten: false,
      wishLevel: "high",
      temporaryClosure: { startsOn: "2020-01-01" },
    }),
    makeShop({ lat: 37, lng: 139, closedAt: "2020-01-01" }),
    makeShop({ lat: 38, lng: 139, eaten: false }),
  ];
  const { features } = toShopsGeoJson(shops);
  expect(features.map((f) => f.id)).toEqual(shops.map((s) => s.id));
  expect(features.map((f) => f.properties.icon)).toEqual([
    "shop-pin-eaten-ramen-accent",
    "shop-pin-wish-udon-accent-paused",
    "shop-pin-closed-ramen-normal",
    "shop-pin-wish-ramen-normal",
  ]);
  expect(features[0]).toMatchObject({
    geometry: { coordinates: [139, 35] },
    properties: { id: shops[0].id, name: shops[0].name, nearestKm: 111 },
  });
  expect(toShopsGeoJson([shops[0]]).features[0].properties.nearestKm).toBe(99);
  expect(toShopsGeoJson([]).features).toEqual([]);
});

it("clears missing points and uses longitude first for draft and location", () => {
  expect(toPointGeoJson(null).features).toEqual([]);
  expect(toPointGeoJson({ lat: 0, lng: 139 }).features).toEqual([
    {
      type: "Feature",
      properties: {},
      geometry: { type: "Point", coordinates: [139, 0] },
    },
  ]);
});

it("installs sources before layers in paint order, updates sources and selection, and cleans up click listeners", () => {
  const fake = createFakeMap();
  const onPinClick = vi.fn();
  const controller = createShopLayersController(fake.map, onPinClick);
  const shop = makeShop({ lat: 35.6, lng: 139.7 });
  expect(controller.isReady()).toBe(false);

  controller.install({
    shops: [shop],
    draft: { lat: 35.6, lng: 139.7 },
    userLocation: { lat: 35.7, lng: 139.8 },
    selectedId: shop.id,
  });

  expect(controller.isReady()).toBe(true);
  expect(fake.order).toEqual([
    "shops",
    "draft-shop",
    "user-location",
    "shop-selected",
    "shop-pins",
    "shop-hover",
    "shop-labels",
    "draft-shop-pin",
    "user-location-halo",
    "user-location-dot",
  ]);
  expect(fake.addSource).toHaveBeenCalledWith("draft-shop", {
    type: "geojson",
    data: toPointGeoJson({ lat: 35.6, lng: 139.7 }),
  });
  expect(fake.addSource).toHaveBeenCalledWith("user-location", {
    type: "geojson",
    data: toPointGeoJson({ lat: 35.7, lng: 139.8 }),
  });
  expect(fake.addLayer).toHaveBeenNthCalledWith(
    1,
    expect.objectContaining({ filter: ["==", ["get", "id"], shop.id] }),
  );
  expect(selectedShopFilter(null)).toEqual(["==", ["get", "id"], ""]);

  fake.firePinClick({
    features: [
      {
        properties: { id: shop.id },
        geometry: { type: "Point", coordinates: [139.7, 35.6] },
      },
    ],
  } as unknown as MapLayerMouseEvent);
  expect(onPinClick).toHaveBeenCalledWith(shop.id, [35.6, 139.7]);

  controller.setSelected(null);
  expect(fake.setFilter).toHaveBeenCalledWith("shop-selected", [
    "==",
    ["get", "id"],
    "",
  ]);
  controller.setHovered(shop.id);
  expect(fake.setFilter).toHaveBeenCalledWith("shop-hover", [
    "==",
    ["get", "id"],
    shop.id,
  ]);
  controller.setHovered(null);
  expect(fake.setFilter).toHaveBeenCalledWith("shop-hover", [
    "==",
    ["get", "id"],
    "",
  ]);
  controller.setDraft(null);
  expect(fake.sources.get("draft-shop")!.setData).toHaveBeenCalledWith(
    toPointGeoJson(null),
  );
  controller.setUserLocation({ lat: 35.5, lng: 139.6 });
  expect(fake.sources.get("user-location")!.setData).toHaveBeenCalledWith(
    toPointGeoJson({ lat: 35.5, lng: 139.6 }),
  );

  controller.dispose();
  expect(controller.isReady()).toBe(false);
  fake.firePinClick({
    features: [
      {
        properties: { id: shop.id },
        geometry: { type: "Point", coordinates: [139.7, 35.6] },
      },
    ],
  } as unknown as MapLayerMouseEvent);
  expect(onPinClick).toHaveBeenCalledOnce();
});

it("populates immediately from zero shops, coalesces subsequent updates, and cancels pending updates on dispose", () => {
  vi.useFakeTimers();
  const fake = createFakeMap();
  const controller = createShopLayersController(fake.map, vi.fn());
  const first = makeShop({ name: "first" });
  const second = makeShop({ name: "second" });
  const third = makeShop({ name: "third" });

  controller.install({ shops: [], selectedId: null });
  const shopsSource = fake.sources.get("shops")!;

  controller.setShops([first]);
  expect(shopsSource.setData).toHaveBeenCalledOnce();

  controller.setShops([first, second]);
  controller.setShops([first, second, third]);
  expect(shopsSource.setData).toHaveBeenCalledOnce();

  vi.advanceTimersByTime(149);
  expect(shopsSource.setData).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(1);
  expect(shopsSource.setData).toHaveBeenCalledTimes(2);
  expect(
    shopsSource.setData.mock.calls[1][0].features.map(
      (f: { id: string }) => f.id,
    ),
  ).toEqual([first.id, second.id, third.id]);

  controller.setShops([second]);
  controller.dispose();
  vi.advanceTimersByTime(200);
  expect(shopsSource.setData).toHaveBeenCalledTimes(2);
  controller.setSelected("after-dispose");
  expect(fake.setFilter).not.toHaveBeenCalled();
});
