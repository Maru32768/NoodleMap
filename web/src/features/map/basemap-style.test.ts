import { afterEach, describe, expect, it, vi } from "vitest";
import { createBasemapStyle } from "./basemap-style.ts";
import { MAP_ATTRIBUTION } from "./map-attribution.ts";

describe("basemap source selection", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("uses the offline background in dev E2E and production without a tile URL", () => {
    vi.stubEnv("VITE_BASEMAP_PMTILES_URL", " ");
    for (const [mode, dev] of [
      ["e2e", true],
      ["production", false],
    ] as const) {
      vi.stubEnv("MODE", mode);
      vi.stubEnv("DEV", dev);
      const style = createBasemapStyle();
      expect(style.sources).toEqual({});
      expect(style.layers.map((layer) => layer.type)).toEqual(["background"]);
    }
  });

  it("retains local development tiles and the production attribution for configured PMTiles", () => {
    vi.stubEnv("DEV", true);
    vi.stubEnv("MODE", "development");
    vi.stubEnv("VITE_BASEMAP_PMTILES_URL", "");
    expect(createBasemapStyle().sources.osm).toMatchObject({
      type: "raster",
    });
    vi.stubEnv("VITE_BASEMAP_PMTILES_URL", "https://tiles.example/map.pmtiles");
    expect(createBasemapStyle().sources.protomaps).toMatchObject({
      type: "vector",
      url: "pmtiles://https://tiles.example/map.pmtiles",
      attribution: MAP_ATTRIBUTION,
    });
  });

  it("draws the dark flavor and its sprite in dark mode", () => {
    vi.stubEnv("VITE_BASEMAP_PMTILES_URL", "https://tiles.example/map.pmtiles");
    const light = createBasemapStyle("light");
    const dark = createBasemapStyle("dark");
    expect(light.sprite).toMatch(/\/light$/);
    expect(dark.sprite).toMatch(/\/dark$/);
    // The same layers, so switching modes only changes their paint.
    expect(dark.layers.map((layer) => layer.id)).toEqual(
      light.layers.map((layer) => layer.id),
    );
    const background = (style: typeof light) =>
      style.layers.find((layer) => layer.id === "background")?.paint;
    expect(background(dark)).not.toEqual(background(light));

    vi.stubEnv("VITE_BASEMAP_PMTILES_URL", " ");
    vi.stubEnv("MODE", "e2e");
    expect(createBasemapStyle("dark").layers[0]).toMatchObject({
      paint: { "background-color": "#1f1b17" },
    });
  });
});
