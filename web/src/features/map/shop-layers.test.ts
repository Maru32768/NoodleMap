import { makeShop } from "@/test/fixtures.ts";
import type {
  LayerSpecification,
  MapLayerMouseEvent,
  Map as MapLibreMap,
  SourceSpecification,
  StyleSpecification,
} from "maplibre-gl";
import { afterEach, expect, it, vi } from "vitest";
import {
  createShopLayersController,
  keepShopLayers,
  selectedShopFilter,
  toPointGeoJson,
  toShopsGeoJson,
} from "./shop-layers.ts";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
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
  const setFeatureState = vi.fn();
  const queryRenderedFeatures = vi.fn((): unknown[] => []);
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
      setFeatureState,
      queryRenderedFeatures,
      project: () => ({ x: 100, y: 50 }),
      on,
      off,
    } as unknown as MapLibreMap,
    order,
    sources,
    addSource,
    addLayer,
    setFilter,
    setFeatureState,
    queryRenderedFeatures,
    firePinClick,
  };
}

it("projects shops sorted in draw order (closed to accent) with the matching icon and distance", () => {
  const eatenAccent = makeShop({ lat: 35, lng: 139, rate: 85, favorite: true });
  const wishAccent = makeShop({
    lat: 36,
    lng: 139,
    category: "udon",
    eaten: false,
    wishLevel: "high",
    temporaryClosure: { startsOn: "2020-01-01" },
  });
  const closed = makeShop({ lat: 37, lng: 139, closedAt: "2020-01-01" });
  const wishNormal = makeShop({ lat: 38, lng: 139, eaten: false });
  const shops = [eatenAccent, wishAccent, closed, wishNormal];
  const { features } = toShopsGeoJson(shops);
  expect(features.map((f) => f.id)).toEqual([
    closed.id,
    wishNormal.id,
    wishAccent.id,
    eatenAccent.id,
  ]);
  expect(features.map((f) => f.properties.icon)).toEqual([
    "shop-pin-closed-ramen-normal",
    "shop-pin-wish-ramen-normal",
    "shop-pin-wish-udon-accent-paused",
    "shop-pin-eaten-ramen-accent",
  ]);
  expect(features[3]).toMatchObject({
    geometry: { coordinates: [139, 35] },
    properties: { id: eatenAccent.id, name: eatenAccent.name, nearestKm: 111 },
  });
  expect(toShopsGeoJson([eatenAccent]).features[0].properties.nearestKm).toBe(
    99,
  );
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
  expect(fake.addLayer).toHaveBeenNthCalledWith(
    2,
    expect.objectContaining({
      id: "shop-pins",
      layout: expect.objectContaining({ "symbol-z-order": "source" }),
    }),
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

it("draws the hovered shop's name enlarged on a screen that hovers, while the name is shown", () => {
  const hovered = {
    id: "a",
    icon: "shop-pin-wish-ramen-normal",
    lngLat: [139.7, 35.6] as [number, number],
  };

  // jsdom matches no media query, as a touch screen does not match (hover: hover).
  const touch = createFakeMap();
  const onTouch = createShopLayersController(touch.map, vi.fn());
  onTouch.install();
  onTouch.setHovered(hovered);
  expect(touch.order).not.toContain("shop-labels-hovered");
  expect(touch.setFeatureState).not.toHaveBeenCalled();

  vi.spyOn(window, "matchMedia").mockImplementation(
    (query) => ({ matches: query === "(hover: hover)" }) as MediaQueryList,
  );
  const fake = createFakeMap();
  const controller = createShopLayersController(fake.map, vi.fn());
  controller.install();
  expect(fake.order.slice(3, 7)).toEqual([
    "shop-selected",
    "shop-pins",
    "shop-labels",
    "shop-labels-hovered",
  ]);
  const layers = (
    fake.addLayer.mock.calls as unknown as [LayerSpecification][]
  ).map(([layer]) => layer);
  const enlarged = layers.find((layer) => layer.id === "shop-labels-hovered");
  expect(enlarged).toMatchObject({
    layout: { "text-size": 12 * 1.15, "text-allow-overlap": true },
    paint: { "text-halo-color": "rgba(255,255,255,0.92)" },
  });
  const dark = keepShopLayers(
    { version: 8, sources: {}, layers },
    { version: 8, sources: {}, layers: [] },
    "dark",
  ).layers.find((layer) => layer.id === "shop-labels-hovered");
  expect(dark).toMatchObject({
    paint: {
      "text-halo-color": "rgba(29,26,22,0.92)",
      "text-opacity": [
        "case",
        ["boolean", ["feature-state", "hovered"], false],
        1,
        0,
      ],
    },
  });

  // Hidden by a collision: half an em inside where the name would end, nothing is drawn.
  controller.setHovered(hovered);
  expect(fake.queryRenderedFeatures).toHaveBeenCalledWith(
    [76, expect.closeTo(30.8)],
    { layers: ["shop-labels"], filter: ["==", ["get", "id"], "a"] },
  );
  expect(fake.setFeatureState).not.toHaveBeenCalled();

  fake.queryRenderedFeatures.mockReturnValue([{}]);
  controller.setHovered(hovered);
  expect(fake.setFeatureState.mock.calls).toEqual([
    [{ source: "shops", id: "a" }, { hovered: true }],
  ]);
  controller.setHovered(null);
  expect(fake.setFeatureState).toHaveBeenLastCalledWith(
    { source: "shops", id: "a" },
    { hovered: false },
  );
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

it("carries the shop sources, layers and selection into a style for another color mode", () => {
  const fake = createFakeMap();
  createShopLayersController(fake.map, vi.fn()).install({
    shops: [makeShop({ id: "a", name: "店" })],
    draft: { lat: 35.6, lng: 139.7 },
    userLocation: { lat: 35.7, lng: 139.8 },
    selectedId: "a",
  });
  const installedSources = Object.fromEntries(
    fake.addSource.mock.calls as unknown as [string, SourceSpecification][],
  );
  const installedLayers = (
    fake.addLayer.mock.calls as unknown as [LayerSpecification][]
  ).map(([layer]) => layer);
  const previous: StyleSpecification = {
    version: 8,
    sources: {
      base: { type: "vector", url: "pmtiles://old" },
      ...installedSources,
    },
    layers: [{ id: "old-background", type: "background" }, ...installedLayers],
  };
  const next: StyleSpecification = {
    version: 8,
    sources: { base: { type: "vector", url: "pmtiles://new" } },
    layers: [{ id: "background", type: "background" }],
  };

  const kept = keepShopLayers(previous, next, "dark");

  expect(kept.sources).toEqual({
    base: { type: "vector", url: "pmtiles://new" },
    ...installedSources,
  });
  expect(kept.sources["user-location"]).toMatchObject({
    data: toPointGeoJson({ lat: 35.7, lng: 139.8 }),
  });
  expect(kept.layers.map((layer) => layer.id)).toEqual([
    "background",
    "shop-selected",
    "shop-pins",
    "shop-labels",
    "draft-shop-pin",
    "user-location-halo",
    "user-location-dot",
  ]);
  expect(kept.layers.slice(1)).toEqual(
    installedLayers.map((layer) =>
      layer.id === "shop-labels"
        ? {
            ...layer,
            paint: expect.objectContaining({
              "text-halo-color": "rgba(29,26,22,0.92)",
            }),
          }
        : layer,
    ),
  );
  expect(kept.layers[1]).toMatchObject({ filter: selectedShopFilter("a") });
});
