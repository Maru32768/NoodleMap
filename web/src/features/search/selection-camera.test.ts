import { makeShop } from "@/test/fixtures.ts";
import { expect, it } from "vitest";
import {
  decideSelectionCamera,
  type SelectionCameraState,
} from "./selection-camera.ts";

const shop = makeShop({ lat: 35, lng: 139 });
const input = {
  active: true,
  selectedId: shop.id,
  selectedShop: shop,
  shopsLoaded: true,
  mapReady: true,
  locationKey: "next",
  restoreCamera: false,
};
const initial: SelectionCameraState = {
  handledLocationKey: null,
  appliedSelectedId: null,
  pending: null,
};
const pending = {
  id: shop.id,
  details: { source: "map" as const, latlng: [36, 140] as [number, number] },
};
const applied: SelectionCameraState = {
  handledLocationKey: "previous",
  appliedSelectedId: shop.id,
  pending,
};

it("ignores inactive pages before resetting an empty selection", () => {
  const empty = {
    ...input,
    selectedId: null,
    selectedShop: undefined,
    shopsLoaded: false,
  };
  expect(decideSelectionCamera(applied, { ...empty, active: false })).toEqual({
    action: "none",
    state: applied,
  });
  expect(decideSelectionCamera(applied, empty)).toEqual({
    action: "none",
    state: { ...applied, appliedSelectedId: null },
  });
});

it("waits for shops, then clears a missing shop even before map readiness", () => {
  const missing = { ...input, selectedShop: undefined, mapReady: false };
  expect(
    decideSelectionCamera(applied, { ...missing, shopsLoaded: false }),
  ).toEqual({ action: "none", state: applied });
  expect(decideSelectionCamera(applied, missing)).toEqual({
    action: "clear",
    state: applied,
  });
});

it("waits for the map and skips handled keys before restoring the camera", () => {
  const back = { ...input, restoreCamera: true };
  expect(decideSelectionCamera(applied, { ...back, mapReady: false })).toEqual({
    action: "none",
    state: applied,
  });
  expect(
    decideSelectionCamera(applied, { ...input, locationKey: "previous" }),
  ).toEqual({ action: "none", state: applied });
  expect(decideSelectionCamera(applied, back)).toEqual({
    action: "none",
    state: { ...applied, handledLocationKey: "next" },
  });
  expect(
    decideSelectionCamera({ ...applied, appliedSelectedId: "other" }, back),
  ).toMatchObject({ action: "pan", animate: true });
});

it("jumps to a deep link, then animates later navigations without a pending click", () => {
  const first = decideSelectionCamera(initial, input);
  expect(first).toEqual({
    action: "pan",
    center: [35, 139],
    animate: false,
    state: {
      handledLocationKey: "next",
      appliedSelectedId: shop.id,
      pending: null,
    },
  });
  expect(
    decideSelectionCamera(first.state, { ...input, locationKey: "later" }),
  ).toMatchObject({ action: "pan", animate: true });
});

it.each([
  [pending, [36, 140]],
  [{ ...pending, id: "different" }, [35, 139]],
  [
    {
      ...pending,
      details: { source: "external", latlng: [36, 140] as [number, number] },
    },
    [35, 139],
  ],
  [{ ...pending, details: { source: "map" } }, [35, 139]],
] as const)(
  "animates pending selections and uses coordinates only for the matching map pin (%j)",
  (choice, center) => {
    expect(
      decideSelectionCamera({ ...initial, pending: choice }, input),
    ).toEqual({
      action: "pan",
      center,
      animate: true,
      state: {
        handledLocationKey: "next",
        appliedSelectedId: shop.id,
        pending: null,
      },
    });
  },
);
