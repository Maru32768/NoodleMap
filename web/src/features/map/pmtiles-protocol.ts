import maplibregl from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-csp-worker.js?url";
import { PMTiles, Protocol } from "pmtiles";
import { basemapArchiveUrl } from "./basemap-archive.ts";
import { DeviceCachedSource, tidyTileCache } from "./tile-cache.ts";

const PMTILES_PROTOCOL_KEY = "__noodleMapPmtilesProtocolAdded";

declare global {
  interface Window {
    [PMTILES_PROTOCOL_KEY]?: boolean;
  }
}

export function initializeMapLibreRuntime() {
  // Use MapLibre's prebuilt worker directly. Vite/Rolldown production bundling
  // can break the default worker and prevent GeoJSON overlays from rendering.
  maplibregl.setWorkerUrl(workerUrl);

  if (window[PMTILES_PROTOCOL_KEY]) {
    return;
  }

  const protocol = new Protocol();
  const archive = basemapArchiveUrl();
  if (archive) {
    protocol.add(new PMTiles(new DeviceCachedSource(archive)));
    void tidyTileCache(archive);
  }
  maplibregl.addProtocol("pmtiles", protocol.tile);
  window[PMTILES_PROTOCOL_KEY] = true;
}
