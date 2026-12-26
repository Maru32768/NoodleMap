const nonblank = (text) => typeof text === 'string' && text.trim().length > 0;

export function hasCoordinates(row) {
  return Number.isFinite(row?.lat) && Math.abs(row.lat) <= 90 &&
    Number.isFinite(row.lng) && Math.abs(row.lng) <= 180;
}

// A PUT carries current tags and may merge links. Missing fields cannot be treated as empty collections.
export function hasShopFields(shop) {
  return nonblank(shop?.id) && nonblank(shop.name) && typeof shop.address === 'string' &&
    hasCoordinates(shop) && ['ramen', 'udon'].includes(shop.category) &&
    Array.isArray(shop.tags) && shop.tags.every((tag) => nonblank(tag?.id) && nonblank(tag.slug)) &&
    Array.isArray(shop.links) && shop.links.every((link) =>
      nonblank(link?.type) && nonblank(link.url) && (link.label == null || typeof link.label === 'string'));
}
