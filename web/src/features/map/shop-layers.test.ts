import { makeShop } from "@/test/fixtures.ts";
import type { Map as MapLibreMap } from "maplibre-gl";
import { expect, it, vi } from "vitest";
import {
  installShopSources,
  selectedShopFilter,
  toPointGeoJson,
  toShopsGeoJson,
} from "./shop-layers.ts";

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

it("installs the sources before layers in paint order and uses the same selection filter on updates", () => {
  const order: string[] = [];
  const addSource = vi.fn((id: string) => {
    order.push(id);
  });
  const addLayer = vi.fn(({ id }: { id: string }) => {
    order.push(id);
  });
  const shop = makeShop();
  const draft = toPointGeoJson(shop);
  const userLocation = toPointGeoJson(null);
  installShopSources({ addSource, addLayer } as unknown as MapLibreMap, {
    shops: [shop],
    draft,
    userLocation,
    selectedId: shop.id,
    onShopsReady: (count) => order.push("ready-" + count),
  });
  expect(order).toEqual([
    "shops",
    "ready-1",
    "draft-shop",
    "user-location",
    "shop-selected",
    "shop-pins",
    "shop-labels",
    "draft-shop-pin",
    "user-location-halo",
    "user-location-dot",
  ]);
  expect(addSource).toHaveBeenCalledWith("draft-shop", {
    type: "geojson",
    data: draft,
  });
  expect(addSource).toHaveBeenCalledWith("user-location", {
    type: "geojson",
    data: userLocation,
  });
  expect(addLayer).toHaveBeenNthCalledWith(
    1,
    expect.objectContaining({ filter: ["==", ["get", "id"], shop.id] }),
  );
  expect(selectedShopFilter(null)).toEqual(["==", ["get", "id"], ""]);
});
