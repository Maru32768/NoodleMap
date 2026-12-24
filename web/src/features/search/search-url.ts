import type { MapBounds } from "@/features/map/map-handle.ts";
import {
  DEFAULT_FILTERS,
  type MapView,
} from "@/features/search/search-state-storage.ts";
import type { SearchFilters } from "@/features/search/utils.ts";
import type { Shop } from "@/features/shops/api/use-shops.ts";
import { DEFAULT_SYSTEM_TAG_SELECTION } from "@/features/shops/status.ts";
import { SEARCH_PATH } from "@/utils/path.ts";

export interface ZineHeaderInfo {
  title: string;
  note?: string;
}

export interface ParsedSearchUrl {
  isZine: boolean;
  zine: ZineHeaderInfo | null;
  hasUrlOverrides: boolean;
  query: string;
  filters: SearchFilters;
  mapView: MapView;
  bounds: MapBounds | null;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseFinite(raw: string | null): number | null {
  if (!raw) {
    return null;
  }
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function parseBounds(raw: string | null): MapBounds | null {
  if (!raw) {
    return null;
  }
  const parts = raw.split(",").map((s) => Number(s.trim()));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
    return null;
  }
  const [south, west, north, east] = parts;
  if (south > north || west > east) {
    return null;
  }
  return { south, west, north, east };
}

export function parseSearchUrlState(
  search: string,
  fallback: { query: string; filters: SearchFilters; mapView: MapView },
): ParsedSearchUrl {
  const params = new URLSearchParams(search);
  const isZine = params.get("zine") === "1";
  const hasFilterOrViewParams = [
    "zine",
    "title",
    "note",
    "q",
    "cat",
    "st",
    "fav",
    "walk",
    "tags",
    "open",
    "lat",
    "lng",
    "z",
    "bounds",
  ].some((k) => params.has(k));

  if (!hasFilterOrViewParams) {
    return {
      isZine: false,
      zine: null,
      hasUrlOverrides: false,
      query: fallback.query,
      filters: fallback.filters,
      mapView: fallback.mapView,
      bounds: null,
    };
  }

  // Zine / shared filter links start from clean defaults so the viewer's own
  // saved localStorage filters never unexpectedly hide curated shops.
  const baseFilters = isZine ? DEFAULT_FILTERS : fallback.filters;
  const cat = params.get("cat");
  const st = params.get("st");
  const fav = parseFinite(params.get("fav"));
  const walk = parseFinite(params.get("walk"));
  const rawTags = params.get("tags");
  const parsedUserTags = rawTags
    ? rawTags
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter((s) => UUID_PATTERN.test(s))
    : [];

  const filters: SearchFilters = {
    ...baseFilters,
    ramen: cat === "udon" ? false : cat === "ramen" ? true : baseFilters.ramen,
    udon: cat === "ramen" ? false : cat === "udon" ? true : baseFilters.udon,
    eaten: st === "wish" ? false : st === "eaten" ? true : baseFilters.eaten,
    wish: st === "eaten" ? false : st === "wish" ? true : baseFilters.wish,
    favMin: fav !== null && fav >= 0 && fav <= 100 ? fav : baseFilters.favMin,
    walkMax:
      walk !== null && walk >= 0 && walk <= 60
        ? Math.round(walk)
        : baseFilters.walkMax,
    tagIds:
      parsedUserTags.length > 0
        ? [...DEFAULT_SYSTEM_TAG_SELECTION, ...new Set(parsedUserTags)]
        : baseFilters.tagIds,
    openAt: params.get("open") === "now" ? "now" : baseFilters.openAt,
  };

  const lat = parseFinite(params.get("lat"));
  const lng = parseFinite(params.get("lng"));
  const z = parseFinite(params.get("z"));
  const mapView: MapView = {
    center:
      lat !== null &&
      lng !== null &&
      lat >= -90 &&
      lat <= 90 &&
      lng >= -180 &&
      lng <= 180
        ? [lat, lng]
        : fallback.mapView.center,
    zoom: z !== null && z >= 1 && z <= 20 ? z : fallback.mapView.zoom,
  };

  const title = params.get("title")?.trim() || "Maru's Noodle Map特集";
  const note = params.get("note")?.trim() || undefined;

  return {
    isZine,
    zine: isZine ? { title, note } : null,
    hasUrlOverrides: true,
    query: params.get("q") ?? (isZine ? "" : fallback.query),
    filters,
    mapView,
    bounds: parseBounds(params.get("bounds")),
  };
}

export function buildZineUrl(opts: {
  origin: string;
  title: string;
  note?: string;
  query: string;
  filters: SearchFilters;
  mapView: MapView;
  bounds?: MapBounds | null;
}): string {
  const params = new URLSearchParams();
  params.set("zine", "1");
  const cleanTitle = opts.title.trim() || "Maru's Noodle Map特集";
  params.set("title", cleanTitle);
  const cleanNote = opts.note?.trim();
  if (cleanNote) {
    params.set("note", cleanNote);
  }
  if (opts.filters.ramen && !opts.filters.udon) {
    params.set("cat", "ramen");
  } else if (!opts.filters.ramen && opts.filters.udon) {
    params.set("cat", "udon");
  }
  if (opts.filters.eaten && !opts.filters.wish) {
    params.set("st", "eaten");
  } else if (!opts.filters.eaten && opts.filters.wish) {
    params.set("st", "wish");
  }
  if (opts.filters.favMin > 0) {
    params.set("fav", String(opts.filters.favMin));
  }
  if (opts.filters.walkMax > 0) {
    params.set("walk", String(opts.filters.walkMax));
  }
  const cleanQuery = opts.query.trim();
  if (cleanQuery) {
    params.set("q", cleanQuery);
  }
  const userTagIds = opts.filters.tagIds.filter((id) => UUID_PATTERN.test(id));
  if (userTagIds.length > 0) {
    params.set("tags", userTagIds.slice(0, 10).join(","));
  }
  if (opts.bounds && !cleanQuery) {
    const b = opts.bounds;
    params.set(
      "bounds",
      `${b.south.toFixed(5)},${b.west.toFixed(5)},${b.north.toFixed(5)},${b.east.toFixed(5)}`,
    );
  }
  params.set("lat", opts.mapView.center[0].toFixed(5));
  params.set("lng", opts.mapView.center[1].toFixed(5));
  params.set("z", opts.mapView.zoom.toFixed(2));
  if (opts.filters.openAt === "now") {
    params.set("open", "now");
  }
  return `${opts.origin}${SEARCH_PATH}?${params.toString()}`;
}

/** Suggests a short editorial title from active filters, query, and visible shops. */
export function suggestZineTitle(opts: {
  query: string;
  filters: SearchFilters;
  listShops: readonly Shop[];
}): string {
  const { query, filters, listShops } = opts;
  const cleanQuery = query.trim();
  const catLabel =
    filters.ramen && !filters.udon
      ? "ラーメン"
      : !filters.ramen && filters.udon
        ? "うどん"
        : "麺";
  const prefix =
    filters.favMin >= 90
      ? "推し90+"
      : filters.favMin >= 80
        ? "再訪したい"
        : !filters.eaten && filters.wish
          ? "気になる未訪問"
          : "";

  if (cleanQuery) {
    return `${cleanQuery}の${prefix}${catLabel}特集`;
  }

  const stationCounts = new Map<string, number>();
  for (const shop of listShops.slice(0, 40)) {
    const name = shop.nearestStation?.name;
    if (name) {
      stationCounts.set(name, (stationCounts.get(name) ?? 0) + 1);
    }
  }
  const topStation = [...stationCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (topStation) {
    return `${topStation}周辺の${prefix}${catLabel}特集`;
  }
  return `Maruの${prefix}${catLabel}特集`;
}
