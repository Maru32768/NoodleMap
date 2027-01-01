import type { MapSelectDetails } from "@/features/map/map.tsx";
import type { Shop } from "@/features/shops/api/use-shops.ts";
import type { MapCenter } from "./search-state-storage.ts";

export type SelectionCameraState = {
  handledLocationKey: string | null;
  appliedSelectedId: string | null;
  pending: { id: string; details: MapSelectDetails } | null;
};

type SelectionCameraInput = {
  active: boolean;
  selectedId: string | null;
  shopsLoaded: boolean;
  selectedShop: Shop | undefined;
  mapReady: boolean;
  locationKey: string;
  restoreCamera: boolean;
  historyMove: boolean;
};

type CameraDecision =
  | { action: "none" | "clear"; state: SelectionCameraState }
  | {
      action: "pan";
      state: SelectionCameraState;
      center: MapCenter;
      animate: boolean;
      fromMap: boolean;
    };

export function queueSelectionPending(
  state: SelectionCameraState,
  id: string,
  details: MapSelectDetails,
): SelectionCameraState {
  return { ...state, pending: { id, details } };
}

export function decideSelectionCamera(
  state: SelectionCameraState,
  {
    active,
    selectedId,
    shopsLoaded,
    selectedShop,
    mapReady,
    locationKey,
    restoreCamera,
    historyMove,
  }: SelectionCameraInput,
): CameraDecision {
  if (!active) {
    return { action: "none", state };
  }
  if (!selectedId) {
    return {
      action: "none",
      state: {
        handledLocationKey: locationKey,
        appliedSelectedId: null,
        pending: null,
      },
    };
  }
  if (!shopsLoaded) {
    return { action: "none", state };
  }
  if (!selectedShop) {
    return { action: "clear", state };
  }
  if (!mapReady) {
    return { action: "none", state };
  }
  if (state.handledLocationKey === locationKey) {
    return { action: "none", state };
  }
  // Returning from another page preserves the camera only for an already applied selection.
  if (restoreCamera && state.appliedSelectedId === selectedId) {
    return {
      action: "none",
      state: { ...state, handledLocationKey: locationKey },
    };
  }

  const { pending } = state;
  // A step back or forward to a detail moves the map no more than a tap on its pin does; only a pick from a list or a link zooms in.
  const fromMap = pending
    ? pending.id === selectedId && pending.details.source === "map"
    : historyMove && state.handledLocationKey !== null;
  return {
    action: "pan",
    state: {
      handledLocationKey: locationKey,
      appliedSelectedId: selectedId,
      pending: null,
    },
    center: [selectedShop.lat, selectedShop.lng],
    fromMap,
    animate: pending !== null || state.handledLocationKey !== null,
  };
}
