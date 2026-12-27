const GUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export const isCatalogId = (value) => typeof value === 'string' && GUID.test(value);
const nonblank = (text) => typeof text === 'string' && text.trim().length > 0;
const isInt32 = (value) => Number.isInteger(value) && value >= -2_147_483_648 && value <= 2_147_483_647;

export const MAX_LINKS = 10;
export const LINK_TYPES = ['official', 'twitter', 'instagram', 'facebook', 'tabelog', 'reservation', 'other'];
export const LINK_URL_MAX = 2048;
export const LINK_LABEL_MAX = 100;

export function exceedsCodePointLimit(text, max) {
  return text.length > max && (text.length > max * 2 || [...text].length > max);
}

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
    nonblank(tag.slug) && nonblank(tag.label) && nonblank(tag.color) && isInt32(tag.sortOrder) &&
    (tag.category == null || tag.category === 'ramen' || tag.category === 'udon'))) {
    throw new Error('NoodleMap API returned an invalid tag response');
  }
  const byId = indexById(tags, 'tag');
  if (new Set(tags.map((tag) => tag.slug)).size !== tags.length) throw new Error('Duplicate tag slug in catalog');
  return [...byId].map(([id, tag]) => ({ ...tag, id }));
}

const optionalText = (value) => value == null || typeof value === 'string';

function hasScheduleFields({ temporaryClosure, businessHours: hours }) {
  if (temporaryClosure != null && (!nonblank(temporaryClosure.startsOn) || !optionalText(temporaryClosure.reopensOn))) return false;
  if (hours == null) return true;
  return ['weekly', 'irregular'].includes(hours.kind) && optionalText(hours.note) && optionalText(hours.checkedOn) &&
    Array.isArray(hours.days) && hours.days.every((row) =>
      nonblank(row?.day) && Array.isArray(row.periods) &&
      row.periods.every((period) => nonblank(period?.opensAt) && nonblank(period.closesAt)) &&
      (row.closedWeeks == null || (Array.isArray(row.closedWeeks) &&
        row.closedWeeks.every((week) => isInt32(week) && week >= 1 && week <= 5))));
}

export function shopResponse(shop, expectedId) {
  if (!hasShopFields(shop) || !isCatalogId(shop.id) || (expectedId && shop.id.toLowerCase() !== expectedId.toLowerCase()) ||
    typeof shop.eaten !== 'boolean' || typeof shop.favorite !== 'boolean' || !isInt32(shop.mealRecordCount) ||
    shop.mealRecordCount < 0 || !optionalText(shop.nameKana) || !optionalText(shop.openedAt) ||
    (shop.nearestStation != null && (typeof shop.nearestStation.name !== 'string' ||
      !isInt32(shop.nearestStation.distanceMeters) || shop.nearestStation.distanceMeters < 0)) ||
    !optionalText(shop.closedAt) || !hasScheduleFields(shop)) {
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

// Stored links may use custom ports and Japanese paths that the research importer would rewrite or reject.
function validStoredLink(link) {
  if (!LINK_TYPES.includes(link?.type) || !nonblank(link.url) || exceedsCodePointLimit(link.url, LINK_URL_MAX) ||
    (link.label != null && (typeof link.label !== 'string' || exceedsCodePointLimit(link.label, LINK_LABEL_MAX)))) return false;
  const authority = /^https?:\/\/([^/?#@%\\]+)(?:[/?#]|$)/i.exec(link.url)?.[1];
  if (!authority || /\p{Cc}/u.test(link.url)) return false;
  const url = URL.parse(link.url);
  if (!url || !url.hostname || url.port === '0') return false;
  // URL expands short and octal IPv4 addresses that ShopLinkValidation rejects.
  if (/^\d+\.\d+\.\d+\.\d+$/.test(url.hostname)) {
    return authority.split(':')[0].normalize('NFKC').replaceAll('。', '.').replace(/\.$/, '') === url.hostname;
  }
  return true;
}

// A PUT carries current tags and may merge links. Missing fields cannot be treated as empty collections.
export function hasShopFields(shop) {
  return nonblank(shop?.id) && nonblank(shop.name) && typeof shop.address === 'string' &&
    hasCoordinates(shop) && ['ramen', 'udon'].includes(shop.category) &&
    Array.isArray(shop.tags) && shop.tags.every((tag) => nonblank(tag?.id) && nonblank(tag.slug)) &&
    Array.isArray(shop.links) && shop.links.length <= MAX_LINKS && shop.links.every(validStoredLink);
}
