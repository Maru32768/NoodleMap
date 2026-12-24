import type { MapBounds } from "@/features/map/map-handle.ts";
import type { Shop } from "@/features/shops/api/use-shops.ts";
import maplibregl, { type Map as MapLibreMap } from "maplibre-gl";

const DEFAULT_MAX_PHOTO_MARKERS = 48;
const VIEWPORT_PADDING_RATIO = 0.15;

function expandBounds(bounds: MapBounds, ratio: number): MapBounds {
  const latPad = Math.max(0.002, (bounds.north - bounds.south) * ratio);
  const lngPad = Math.max(0.002, (bounds.east - bounds.west) * ratio);
  return {
    north: bounds.north + latPad,
    south: bounds.south - latPad,
    east: bounds.east + lngPad,
    west: bounds.west - lngPad,
  };
}

function pointInBounds(
  shop: Pick<Shop, "lat" | "lng">,
  bounds: MapBounds,
): boolean {
  return (
    shop.lat >= bounds.south &&
    shop.lat <= bounds.north &&
    shop.lng >= bounds.west &&
    shop.lng <= bounds.east
  );
}

export function shopPhotoPinUrl(
  shop: Pick<Shop, "coverThumbUrl" | "coverPhotoUrl">,
): string | undefined {
  return shop.coverThumbUrl ?? shop.coverPhotoUrl;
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
    if (padded && !isSelected && !pointInBounds(shop, padded)) {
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
    const rateDiff = (b.rate ?? 0) - (a.rate ?? 0);
    if (rateDiff !== 0) {
      return rateDiff;
    }
    const countDiff = b.mealRecordCount - a.mealRecordCount;
    if (countDiff !== 0) {
      return countDiff;
    }
    return a.id.localeCompare(b.id);
  });

  return eligible.slice(0, maxMarkers);
}

interface MarkerRecord {
  marker: maplibregl.Marker;
  wrapper: HTMLDivElement;
  button: HTMLButtonElement;
  img: HTMLImageElement;
  scoreEl: HTMLSpanElement;
  catEl: HTMLSpanElement;
  photoUrl: string;
  broken: boolean;
  selected: boolean;
  lat: number;
  lng: number;
}

function readMapBounds(map: MapLibreMap): MapBounds | null {
  const bounds = map.getBounds?.();
  if (!bounds) {
    return null;
  }
  return {
    north: bounds.getNorth(),
    south: bounds.getSouth(),
    east: bounds.getEast(),
    west: bounds.getWest(),
  };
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
) {
  let disposed = false;
  let latestShops: Shop[] = [];
  let latestSelectedId: string | null = null;
  const active = new globalThis.Map<string, MarkerRecord>();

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
    rec.button.className = [
      "nm-photo-pin",
      isUdon ? "nm-photo-pin--udon" : "nm-photo-pin--ramen",
      selected ? "nm-photo-pin--selected" : "",
      rec.broken ? "nm-photo-pin--broken" : "",
    ]
      .filter(Boolean)
      .join(" ");
    rec.button.setAttribute(
      "aria-label",
      `${shop.name}(${isUdon ? "うどん" : "ラーメン"})`,
    );
    rec.button.title = shop.name;

    const scoreText = formatPhotoPinScore(shop.rate);
    rec.scoreEl.textContent = scoreText;
    rec.scoreEl.style.display = scoreText ? "inline-flex" : "none";

    rec.catEl.textContent = isUdon ? "う" : "麺";
    rec.catEl.style.display = isUdon ? "inline-flex" : "none";

    if (rec.lat !== shop.lat || rec.lng !== shop.lng) {
      rec.lat = shop.lat;
      rec.lng = shop.lng;
      rec.marker.setLngLat([shop.lng, shop.lat]);
    }
    rec.selected = selected;
    rec.wrapper.style.zIndex = selected ? "20" : shop.favorite ? "10" : "5";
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

    const catEl = document.createElement("span");
    catEl.className = "nm-photo-pin__cat";

    button.append(img, scoreEl, catEl);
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
      catEl,
      photoUrl: "",
      broken: false,
      selected,
      lat: shop.lat,
      lng: shop.lng,
    };

    img.addEventListener("error", () => {
      rec.broken = true;
      button.classList.add("nm-photo-pin--broken");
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
    const visible = selectVisiblePhotoShops(
      latestShops,
      latestSelectedId,
      readMapBounds(map),
    );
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

  const handleMoveEnd = () => {
    sync();
  };

  map.on("moveend", handleMoveEnd);

  return {
    setShops(shops: Shop[]) {
      latestShops = shops;
      sync();
    },
    setSelected(selectedId: string | null) {
      latestSelectedId = selectedId;
      sync();
    },
    sync,
    dispose() {
      disposed = true;
      map.off("moveend", handleMoveEnd);
      for (const rec of active.values()) {
        rec.marker.remove();
      }
      active.clear();
    },
  };
}
