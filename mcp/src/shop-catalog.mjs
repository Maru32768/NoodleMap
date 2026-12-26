const GUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export const isCatalogId = (value) => typeof value === 'string' && GUID.test(value);
const nonblank = (text) => typeof text === 'string' && text.trim().length > 0;

export function indexById(rows, kind) {
  const byId = new Map();
  for (const row of rows) {
    if (!nonblank(row?.id)) throw new Error(`Invalid ${kind} ID in catalog`);
    const id = row.id.toLowerCase();
    if (byId.has(id)) throw new Error(`Duplicate ${kind} ID in catalog`);
    byId.set(id, row);
  }
  return byId;
}

export function catalogTags(tags) {
  if (!Array.isArray(tags) || !tags.every((tag) => isCatalogId(tag?.id) &&
    nonblank(tag.slug) && nonblank(tag.label) && nonblank(tag.color) && Number.isInteger(tag.sortOrder) &&
    (tag.category == null || tag.category === 'ramen' || tag.category === 'udon'))) {
    throw new Error('NoodleMap API returned an invalid tag response');
  }
  const byId = indexById(tags, 'tag');
  if (new Set(tags.map((tag) => tag.slug)).size !== tags.length) throw new Error('Duplicate tag slug in catalog');
  return [...byId].map(([id, tag]) => ({ ...tag, id }));
}

export function shopResponse(shop, expectedId) {
  if (!hasShopFields(shop) || !isCatalogId(shop.id) || (expectedId && shop.id.toLowerCase() !== expectedId.toLowerCase()) ||
    typeof shop.eaten !== 'boolean' || typeof shop.favorite !== 'boolean' || !Number.isInteger(shop.mealRecordCount) ||
    shop.mealRecordCount < 0) {
    throw new Error('NoodleMap API returned an invalid shop response');
  }
  return { ...shop, id: shop.id.toLowerCase(), tags: catalogTags(shop.tags) };
}

export function catalogShops(shops) {
  return [...indexById(shops, 'shop').values()].map((shop) => shopResponse(shop));
}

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
