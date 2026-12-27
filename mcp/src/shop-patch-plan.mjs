import { hasShopFields, indexById, LINK_TYPES } from './shop-catalog.mjs';
import {
  mergeLinks,
  normalizeAddress,
  normalizeBusinessHours,
  normalizeGooglePlaceId,
  normalizeLinks,
  normalizeName,
  normalizeNameKana,
  normalizePublicNote,
  normalizeTemporaryClosure,
  resolveTagIds,
  shopLinkToInput,
  validateDate,
} from './shop-fields.mjs';

// The API groups links by ShopLinkType and preserves input order only within a type.
const byLinkType = (a, b) => LINK_TYPES.indexOf(a.type) - LINK_TYPES.indexOf(b.type);
const DEFAULT_OVERWRITABLE = new Set(['closedAt', 'temporaryClosure', 'businessHours']);
const nullable = (normalize) => (value, field) => value === null ? null : normalize(value, field);

export function planShopPatch(currentShop, patch, allTags, { inspectReplacements = false } = {}) {
  if (!hasShopFields(currentShop)) throw new Error('Cannot patch an incomplete shop response');
  const allowOverwrite = patch.allowOverwrite === true || inspectReplacements === true;
  const changes = [];
  const { name, address, lat, lng, category, openedAt, closedAt } = currentShop;
  // PUT clears omitted dates, even when an unrelated field is the only change.
  const values = { name, address, lat, lng, category, openedAt, closedAt };

  function change(field, before, after) {
    if (JSON.stringify(before) === JSON.stringify(after)) return false;
    const clearing = after === null || after === '';
    const populated = before !== null && before !== '';
    if (populated && (!DEFAULT_OVERWRITABLE.has(field) || clearing) && !allowOverwrite) {
      throw new Error(`Refusing to ${clearing ? 'clear' : 'overwrite'} existing ${field} without allowOverwrite=true`);
    }
    changes.push({ field, before, after });
    return true;
  }

  function update(field, normalize) {
    if (patch[field] === undefined) return;
    const next = normalize(patch[field], field);
    if (change(field, currentShop[field] ?? null, next)) values[field] = next;
  }

  update('name', normalizeName);
  update('nameKana', nullable(normalizeNameKana));
  update('address', normalizeAddress);
  if (patch.lat !== undefined || patch.lng !== undefined) {
    if (patch.lat === undefined || patch.lng === undefined) throw new Error('Specify lat and lng together');
    if (typeof patch.lat !== 'number' || !(patch.lat >= -90 && patch.lat <= 90)) throw new Error('Invalid lat');
    if (typeof patch.lng !== 'number' || !(patch.lng >= -180 && patch.lng <= 180)) throw new Error('Invalid lng');
    const next = { lat: patch.lat, lng: patch.lng };
    if (change('coordinates', { lat, lng }, next)) Object.assign(values, next);
  }
  update('googlePlaceId', nullable(normalizeGooglePlaceId));
  update('openedAt', nullable(validateDate));
  update('closedAt', nullable(validateDate));
  const datesSupplied = patch.openedAt !== undefined || patch.closedAt !== undefined;
  if (datesSupplied && values.openedAt && values.closedAt && values.openedAt > values.closedAt) {
    throw new Error('openedAt must not be after closedAt');
  }
  update('temporaryClosure', nullable(normalizeTemporaryClosure));
  update('businessHours', nullable(normalizeBusinessHours));
  update('publicNote', nullable(normalizePublicNote));

  const tags = currentShop.tags;
  const tagIds = [...indexById(tags, 'tag').keys()];
  values.tagIds = tagIds;
  if (patch.addTagSlugs !== undefined && patch.replaceTagSlugs !== undefined) {
    throw new Error('Specify either addTagSlugs or replaceTagSlugs, not both');
  }
  if (patch.addTagSlugs !== undefined) {
    const added = resolveTagIds({ tagSlugs: patch.addTagSlugs }, allTags, category);
    const merged = [...new Set([...tagIds, ...added])];
    if (merged.length !== tagIds.length) {
      const after = merged.map((id) => allTags.find((t) => t.id.toLowerCase() === id)?.slug ?? id);
      changes.push({ field: 'tags', before: tags.map((t) => t.slug), after });
      values.tagIds = merged;
    }
  } else if (patch.replaceTagSlugs !== undefined) {
    const next = resolveTagIds({ tagSlugs: patch.replaceTagSlugs }, allTags, category);
    const currentTagSet = new Set(tagIds);
    const nextTagSet = new Set(next);
    const tagsDiffer =
      currentTagSet.size !== nextTagSet.size ||
      [...nextTagSet].some((id) => !currentTagSet.has(id));
    if (tagsDiffer) {
      if (tagIds.length > 0 && !allowOverwrite) throw new Error('Refusing to replace existing tags without allowOverwrite=true');
      changes.push({ field: 'tags', before: tags.map((t) => t.slug), after: patch.replaceTagSlugs });
      values.tagIds = next;
    }
  }

  if (patch.addLinks !== undefined && patch.replaceLinks !== undefined) {
    throw new Error('Specify either addLinks or replaceLinks, not both');
  }
  if (patch.addLinks !== undefined || patch.replaceLinks !== undefined) {
    const before = currentShop.links.map(shopLinkToInput).sort(byLinkType);
    const replacing = patch.replaceLinks !== undefined;
    const after = (replacing ? normalizeLinks(patch.replaceLinks) : mergeLinks(before, patch.addLinks)).sort(byLinkType);
    const changed = replacing ? JSON.stringify(before) !== JSON.stringify(after) : before.length !== after.length;
    if (changed) {
      if (replacing && before.length > 0 && !allowOverwrite) {
        throw new Error('Refusing to replace existing links without allowOverwrite=true');
      }
      changes.push({ field: 'links', before, after });
      values.links = after;
    }
  }

  return { changes, values };
}

export function toUpdateShopRequest({ values }) {
  const { openedAt, closedAt, ...payload } = values;
  if (openedAt != null) payload.openedAt = openedAt;
  if (closedAt != null) payload.closedAt = closedAt;
  for (const field of ['nameKana', 'googlePlaceId', 'publicNote']) {
    if (payload[field] === null) payload[field] = '';
  }
  for (const field of ['temporaryClosure', 'businessHours']) {
    if (payload[field] === null) payload[field] = {};
  }
  return payload;
}
