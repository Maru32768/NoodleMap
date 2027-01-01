import {
  isInBounds,
  readMapBounds,
  unwrappedEast,
  type MapBounds,
} from "@/features/map/map-handle.ts";
import type { Shop } from "@/features/shops/api/use-shops.ts";
import maplibregl, { type Map as MapLibreMap } from "maplibre-gl";

const DEFAULT_MAX_PHOTO_MARKERS = 48;
const HOVER_CLASS = "nm-photo-pin-wrap--hover";
const VIEWPORT_PADDING_RATIO = 0.15;

function expandBounds(bounds: MapBounds, ratio: number): MapBounds {
  const latPad = Math.max(0.002, (bounds.north - bounds.south) * ratio);
  const east = unwrappedEast(bounds);
  const lngPad = Math.max(0.002, (east - bounds.west) * ratio);
  return {
    north: bounds.north + latPad,
    south: bounds.south - latPad,
    east: east + lngPad,
    west: bounds.west - lngPad,
  };
}

export function shopPhotoPinUrl(
  shop: Pick<Shop, "coverThumbUrl" | "coverPhotoUrl">,
): string | undefined {
  return shop.coverThumbUrl ?? shop.coverPhotoUrl;
}

function comparePhotoShopPriority(a: Shop, b: Shop): number {
  const rateDiff = (b.rate ?? 0) - (a.rate ?? 0);
  if (rateDiff !== 0) {
    return rateDiff;
  }
  const countDiff = b.mealRecordCount - a.mealRecordCount;
  if (countDiff !== 0) {
    return countDiff;
  }
  return a.id.localeCompare(b.id);
}

/**
 * Picks shops that get a DOM photo marker: favorite (80+) shops and the
 * currently selected shop when open and photographed, culled to the padded
 * viewport and capped so dense zooms stay crisp and fast.
 */
export function selectVisiblePhotoShops(
  shops: readonly Shop[],
  selectedId: string | null,
  bounds: MapBounds | null,
  maxMarkers = DEFAULT_MAX_PHOTO_MARKERS,
): Shop[] {
  const padded = bounds ? expandBounds(bounds, VIEWPORT_PADDING_RATIO) : null;
  const eligible = shops.filter((shop) => {
    if (shop.lifecycleStatus === "closed") {
      return false;
    }
    if (!shopPhotoPinUrl(shop)) {
      return false;
    }
    const isSelected = shop.id === selectedId;
    if (!isSelected && !shop.favorite) {
      return false;
    }
    if (padded && !isSelected && !isInBounds(shop, padded)) {
      return false;
    }
    return true;
  });

  eligible.sort((a, b) => {
    const aSel = a.id === selectedId ? 1 : 0;
    const bSel = b.id === selectedId ? 1 : 0;
    if (aSel !== bSel) {
      return bSel - aSel;
    }
    return comparePhotoShopPriority(a, b);
  });

  return eligible.slice(0, maxMarkers);
}

interface MarkerRecord {
  marker: maplibregl.Marker;
  wrapper: HTMLDivElement;
  button: HTMLButtonElement;
  img: HTMLImageElement;
  scoreEl: HTMLSpanElement;
  pausedEl: HTMLSpanElement;
  photoUrl: string;
  broken: boolean;
  selected: boolean;
  lat: number;
  lng: number;
  className: string;
  ariaLabel: string;
  title: string;
  scoreText: string;
  scoreDisplay: string;
  pausedDisplay: string;
  zIndex: string;
}

export function formatPhotoPinScore(rate: number | undefined): string {
  if (rate === undefined) {
    return "";
  }
  return Number.isInteger(rate) ? String(rate) : rate.toFixed(1);
}

export function createPhotoMarkersController(
  map: MapLibreMap,
  onPinClick: (id: string, latlng: [number, number]) => void,
  maxMarkers = DEFAULT_MAX_PHOTO_MARKERS,
) {
  let disposed = false;
  let sortedFavoritePhotoShops: Shop[] = [];
  const photoShopById = new globalThis.Map<string, Shop>();
  let latestSelectedId: string | null = null;
  const active = new globalThis.Map<string, MarkerRecord>();
  let hovered: MarkerRecord | undefined;

  const pickVisible = (bounds: MapBounds | null): Shop[] => {
    const padded = bounds ? expandBounds(bounds, VIEWPORT_PADDING_RATIO) : null;
    const visible: Shop[] = [];
    if (latestSelectedId) {
      const selected = photoShopById.get(latestSelectedId);
      if (selected) {
        visible.push(selected);
      }
    }
    for (const shop of sortedFavoritePhotoShops) {
      if (visible.length >= maxMarkers) {
        break;
      }
      if (shop.id === latestSelectedId) {
        continue;
      }
      if (padded && !isInBounds(shop, padded)) {
        continue;
      }
      visible.push(shop);
    }
    return visible;
  };

  const applyMarkerState = (
    rec: MarkerRecord,
    shop: Shop,
    selected: boolean,
  ) => {
    const nextUrl = shopPhotoPinUrl(shop) ?? "";
    if (rec.photoUrl !== nextUrl) {
      rec.photoUrl = nextUrl;
      rec.broken = false;
      rec.img.src = nextUrl;
    }

    const isUdon = shop.category === "udon";
    const nextClassName = [
      "nm-photo-pin",
      isUdon ? "nm-photo-pin--udon" : "nm-photo-pin--ramen",
      selected ? "nm-photo-pin--selected" : "",
      rec.broken ? "nm-photo-pin--broken" : "",
    ]
      .filter(Boolean)
      .join(" ");
    if (rec.className !== nextClassName) {
      rec.className = nextClassName;
      rec.button.className = nextClassName;
    }

    const paused = shop.closureStatus === "temporarilyClosed";
    const nextAriaLabel = `${shop.name}(${isUdon ? "うどん" : "ラーメン"}${paused ? "、臨時休業" : ""})`;
    if (rec.ariaLabel !== nextAriaLabel) {
      rec.ariaLabel = nextAriaLabel;
      rec.button.setAttribute("aria-label", nextAriaLabel);
    }
    if (rec.title !== shop.name) {
      rec.title = shop.name;
      rec.button.title = shop.name;
    }

    const scoreText = formatPhotoPinScore(shop.rate);
    if (rec.scoreText !== scoreText) {
      rec.scoreText = scoreText;
      rec.scoreEl.textContent = scoreText;
    }
    const scoreDisplay = scoreText ? "inline-flex" : "none";
    if (rec.scoreDisplay !== scoreDisplay) {
      rec.scoreDisplay = scoreDisplay;
      rec.scoreEl.style.display = scoreDisplay;
    }
    const pausedDisplay = paused ? "grid" : "none";
    if (rec.pausedDisplay !== pausedDisplay) {
      rec.pausedDisplay = pausedDisplay;
      rec.pausedEl.style.display = pausedDisplay;
    }

    if (rec.lat !== shop.lat || rec.lng !== shop.lng) {
      rec.lat = shop.lat;
      rec.lng = shop.lng;
      rec.marker.setLngLat([shop.lng, shop.lat]);
    }
    rec.selected = selected;
    const nextZIndex = selected ? "20" : shop.favorite ? "10" : "5";
    if (rec.zIndex !== nextZIndex) {
      rec.zIndex = nextZIndex;
      rec.wrapper.style.zIndex = nextZIndex;
    }
  };

  const createRecord = (shop: Shop, selected: boolean): MarkerRecord => {
    // MapLibre owns classes, position, and translate transform on the marker
    // root element, so keep an untouched wrapper around the interactive button.
    const wrapper = document.createElement("div");
    wrapper.className = "nm-photo-pin-wrap";

    const button = document.createElement("button");
    button.type = "button";

    const img = document.createElement("img");
    img.className = "nm-photo-pin__img";
    img.alt = "";
    img.decoding = "async";
    img.loading = "lazy";

    const scoreEl = document.createElement("span");
    scoreEl.className = "nm-photo-pin__score";

    const pausedEl = document.createElement("span");
    pausedEl.className = "nm-photo-pin__paused";
    pausedEl.textContent = "休";

    button.append(img, scoreEl, pausedEl);
    wrapper.append(button);

    const marker = new maplibregl.Marker({
      element: wrapper,
      anchor: "center",
      offset: [0, -18],
    })
      .setLngLat([shop.lng, shop.lat])
      .addTo(map);

    const rec: MarkerRecord = {
      marker,
      wrapper,
      button,
      img,
      scoreEl,
      pausedEl,
      photoUrl: "",
      broken: false,
      selected,
      lat: shop.lat,
      lng: shop.lng,
      className: "",
      ariaLabel: "",
      title: "",
      scoreText: "",
      scoreDisplay: "",
      pausedDisplay: "",
      zIndex: "",
    };

    img.addEventListener("error", () => {
      rec.broken = true;
      button.classList.add("nm-photo-pin--broken");
      rec.className = button.className;
    });
    button.addEventListener("click", (e) => {
      e.stopPropagation();
      onPinClick(shop.id, [rec.lat, rec.lng]);
    });

    applyMarkerState(rec, shop, selected);
    return rec;
  };

  const sync = () => {
    if (disposed) {
      return;
    }
    const visible = pickVisible(readMapBounds(map));
    const keepIds = new Set(visible.map((s) => s.id));

    for (const [id, rec] of active) {
      if (!keepIds.has(id)) {
        rec.marker.remove();
        active.delete(id);
      }
    }

    for (const shop of visible) {
      const selected = shop.id === latestSelectedId;
      const existing = active.get(shop.id);
      if (existing) {
        applyMarkerState(existing, shop, selected);
      } else {
        active.set(shop.id, createRecord(shop, selected));
      }
    }
  };

  // Callers trigger sync() on settled moves instead of raw map `moveend`, because
  // wheelZoom emits synchronous `moveend` on every rAF step via animate:false easeTo.
  return {
    setShops(shops: Shop[]) {
      photoShopById.clear();
      const favorites: Shop[] = [];
      for (const shop of shops) {
        if (shop.lifecycleStatus === "closed" || !shopPhotoPinUrl(shop)) {
          continue;
        }
        photoShopById.set(shop.id, shop);
        if (shop.favorite) {
          favorites.push(shop);
        }
      }
      favorites.sort(comparePhotoShopPriority);
      sortedFavoritePhotoShops = favorites;
      sync();
    },
    setSelected(selectedId: string | null) {
      latestSelectedId = selectedId;
      sync();
    },
    sync,
    /** Whether the shop shows a photo, which then enlarges in place of the pin it covers. */
    setHovered(id: string | null) {
      hovered?.wrapper.classList.remove(HOVER_CLASS);
      const rec = id ? active.get(id) : undefined;
      hovered = rec?.broken ? undefined : rec;
      hovered?.wrapper.classList.add(HOVER_CLASS);
      return Boolean(hovered);
    },
    dispose() {
      disposed = true;
      for (const rec of active.values()) {
        rec.marker.remove();
      }
      active.clear();
      photoShopById.clear();
      sortedFavoritePhotoShops = [];
    },
  };
}
