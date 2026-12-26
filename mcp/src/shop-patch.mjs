import {
  normalizeAddress,
  normalizeBusinessHours,
  normalizeGooglePlaceId,
  normalizeLinks,
  normalizeName,
  normalizeNameKana,
  normalizePublicNote,
  normalizeTemporaryClosure,
  resolveTagIds,
  validateDate,
} from './shop-fields.mjs';
import { indexById } from './shop-catalog.mjs';
import { planShopPatch, toUpdateShopRequest } from './shop-patch-plan.mjs';

export { linkDedupeKey, normalizeLinks, normalizeNameKana, resolveTagIds, validateDate } from './shop-fields.mjs';

export function buildAddShopPayload(input, allTags) {
  const name = normalizeName(input.name);
  const address = normalizeAddress(input.address);
  if (typeof input.lat !== 'number' || input.lat < -90 || input.lat > 90) throw new Error('Invalid lat');
  if (typeof input.lng !== 'number' || input.lng < -180 || input.lng > 180) throw new Error('Invalid lng');
  if (input.category !== 'ramen' && input.category !== 'udon') throw new Error('category must be ramen or udon');

  const openedAt = input.openedAt ? validateDate(input.openedAt, 'openedAt') : undefined;
  const closedAt = input.closedAt ? validateDate(input.closedAt, 'closedAt') : undefined;
  if (openedAt && closedAt && openedAt > closedAt) throw new Error('openedAt must not be after closedAt');

  const tagIds = resolveTagIds({ tagSlugs: input.tagSlugs ?? [], tagIds: input.tagIds ?? [] }, allTags, input.category);
  const links = input.links ? normalizeLinks(input.links) : undefined;

  return {
    name,
    ...(input.nameKana ? { nameKana: normalizeNameKana(input.nameKana) } : {}),
    lat: input.lat,
    lng: input.lng,
    address,
    ...(openedAt ? { openedAt } : {}),
    ...(closedAt ? { closedAt } : {}),
    ...(input.temporaryClosure ? { temporaryClosure: normalizeTemporaryClosure(input.temporaryClosure) } : {}),
    ...(input.businessHours ? { businessHours: normalizeBusinessHours(input.businessHours) } : {}),
    ...(input.googlePlaceId ? { googlePlaceId: normalizeGooglePlaceId(input.googlePlaceId) } : {}),
    category: input.category,
    tagIds,
    ...(input.wishLevel ? { wishLevel: input.wishLevel } : {}),
    ...(input.publicNote ? { publicNote: normalizePublicNote(input.publicNote) } : {}),
    ...(links ? { links } : {}),
  };
}

export function buildPatchShopPayload(currentShop, patch, allTags) {
  const plan = planShopPatch(currentShop, patch, allTags);
  return { payload: toUpdateShopRequest(plan), changes: plan.changes };
}

export async function patchShop(api, patch) {
  const [shops, allTags] = await Promise.all([api.listShops(), api.listTags()]);
  const current = indexById(shops, 'shop').get(patch.shopId.toLowerCase());
  if (!current) throw new Error(`Shop not found: ${patch.shopId}`);
  const { payload, changes } = buildPatchShopPayload(current, patch, allTags);
  if (changes.length === 0) return { shopId: current.id, updated: false, changes: [] };
  await api.updateShop(current.id, payload);
  return { shopId: current.id, updated: true, changes };
}

export function filterShops(shops, { query, category, closedOnly, missingField, limit = 20 } = {}) {
  const normalizedQuery = query?.trim().toLowerCase();
  const cappedLimit = Math.min(Math.max(1, limit), 100);
  const filtered = shops.filter((shop) => {
    if (category && shop.category !== category) return false;
    if (closedOnly && !shop.closedAt) return false;
    if (normalizedQuery) {
      const hay = `${shop.name} ${shop.nameKana ?? ''} ${shop.address}`.toLowerCase();
      if (!hay.includes(normalizedQuery)) return false;
    }
    if (missingField) {
      switch (missingField) {
        case 'nameKana':
          if (shop.nameKana) return false;
          break;
        case 'openedAt':
          if (shop.openedAt) return false;
          break;
        case 'businessHours':
          if (shop.businessHours || shop.closedAt) return false;
          break;
        case 'links':
          if ((shop.links ?? []).length > 0) return false;
          break;
        case 'tags':
          if ((shop.tags ?? []).length > 0) return false;
          break;
        case 'tabelog':
          if ((shop.links ?? []).some((l) => l.type === 'tabelog')) return false;
          break;
        case 'twitter':
          if ((shop.links ?? []).some((l) => l.type === 'twitter')) return false;
          break;
        default:
          throw new Error(`Unknown missingField: ${missingField}`);
      }
    }
    return true;
  });
  return {
    totalMatched: filtered.length,
    shops: filtered.slice(0, cappedLimit),
  };
}
