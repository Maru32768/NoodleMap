const PMTILES_PROTOCOL_PREFIX = "pmtiles://";

/** The basemap archive's URL as the pmtiles protocol keys it, when this build has one. */
export function basemapArchiveUrl(): string | undefined {
  const url = import.meta.env.VITE_BASEMAP_PMTILES_URL?.trim();
  if (!url) {
    return undefined;
  }
  return url.startsWith(PMTILES_PROTOCOL_PREFIX)
    ? url.slice(PMTILES_PROTOCOL_PREFIX.length)
    : url;
}

export function basemapSourceUrl(archive: string) {
  return `${PMTILES_PROTOCOL_PREFIX}${archive}`;
}
