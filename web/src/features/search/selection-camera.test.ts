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
  historyMove: false,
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
    state: {
      handledLocationKey: "next",
      appliedSelectedId: null,
      pending: null,
    },
  });
});

it("handles forward to the same history key again after returning to the list", () => {
  const first = decideSelectionCamera(initial, input);
  const list = decideSelectionCamera(first.state, {
    ...input,
    selectedId: null,
    selectedShop: undefined,
    locationKey: "list",
  });
  expect(list.action).toBe("none");
  expect(decideSelectionCamera(list.state, input)).toMatchObject({
    action: "pan",
    animate: true,
    fromMap: false,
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
    fromMap: false,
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
  [pending, true],
  [{ ...pending, id: "different" }, false],
  [
    {
      ...pending,
      details: { source: "external", latlng: [36, 140] as [number, number] },
    },
    false,
  ],
  [{ ...pending, details: { source: "map" } }, true],
] as const)(
  "targets the shop and recognizes only a matching map selection (%j)",
  (choice, fromMap) => {
    expect(
      decideSelectionCamera({ ...initial, pending: choice }, input),
    ).toEqual({
      action: "pan",
      center: [35, 139],
      fromMap,
      animate: true,
      state: {
        handledLocationKey: "next",
        appliedSelectedId: shop.id,
        pending: null,
      },
    });
  },
);

it("moves like a map tap on a step through the history, but not on the first load or after a pick", () => {
  const history = { ...input, historyMove: true };
  const later = { ...initial, handledLocationKey: "previous" };
  expect(decideSelectionCamera(initial, history)).toMatchObject({
    action: "pan",
    fromMap: false,
  });
  expect(decideSelectionCamera(later, history)).toMatchObject({
    action: "pan",
    fromMap: true,
  });
  expect(
    decideSelectionCamera(
      { ...later, pending: { id: shop.id, details: { source: "external" } } },
      history,
    ),
  ).toMatchObject({ action: "pan", fromMap: false });
});
