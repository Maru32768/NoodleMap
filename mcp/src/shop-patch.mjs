import { canonicalLinkUrl, LINK_TYPES } from '../../.claude/skills/shop-research/scripts/validate-results.mjs';

const MAX_LINKS = 10;
const NAME_MAX = 100;
const KANA_MAX = 100;
const LABEL_MAX = 100;
const PUBLIC_NOTE_MAX = 2000;
const HOURS_NOTE_MAX = 500;
const CASE_INSENSITIVE_LINK_TYPES = new Set(['twitter', 'instagram', 'facebook']);
const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const BUSINESS_DAYS = [...WEEKDAYS, 'holiday'];
const FORBIDDEN_CHARS = /[\p{Cc}\p{Cf}]/u;

function cleanText(raw, field, max, { allowNewlines = false } = {}) {
  if (typeof raw !== 'string') throw new Error(`${field} must be a string`);
  const text = raw.normalize('NFC').trim();
  if (!text) throw new Error(`${field} must not be blank`);
  if (text.length > max) throw new Error(`${field} exceeds ${max} characters`);
  const check = allowNewlines ? text.replace(/\r?\n/g, '') : text;
  if (FORBIDDEN_CHARS.test(check)) throw new Error(`${field} contains forbidden control characters`);
  return text;
}

export function normalizeNameKana(raw) {
  const kana = cleanText(raw, 'nameKana', KANA_MAX)
    .normalize('NFKC')
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
  if (!/^[ぁ-ゖー ]+$/.test(kana)) {
    throw new Error('nameKana must contain only hiragana, ー, and spaces');
  }
  return kana;
}

export function validateDate(raw, field) {
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    throw new Error(`${field} must be YYYY-MM-DD`);
  }
  const date = new Date(`${raw}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== raw) {
    throw new Error(`${field} is not a real calendar date`);
  }
  return raw;
}

export function linkDedupeKey(type, rawUrl) {
  const normalized = canonicalLinkUrl(type, rawUrl) ?? rawUrl.trim();
  if (CASE_INSENSITIVE_LINK_TYPES.has(type)) {
    return `${type}:${normalized.toLowerCase()}`;
  }
  try {
    const parsed = new URL(normalized);
    // Hostnames are case-insensitive, while path and query case can distinguish pages.
    return `${type}:${parsed.protocol}//${parsed.hostname.toLowerCase()}${parsed.pathname}${parsed.search}`;
  } catch {
    return `${type}:${normalized}`;
  }
}

export function normalizeLinks(links) {
  if (!Array.isArray(links)) throw new Error('links must be an array');
  const out = [];
  const seen = new Set();
  for (const item of links) {
    if (!item || typeof item !== 'object' || !LINK_TYPES.includes(item.type)) {
      throw new Error(`Invalid link type: ${item?.type}`);
    }
    const url = canonicalLinkUrl(item.type, item.url);
    if (!url) throw new Error(`Invalid URL for link type ${item.type}: ${item.url}`);
    const key = linkDedupeKey(item.type, url);
    if (seen.has(key)) continue;
    seen.add(key);
    const label = item.label === undefined || item.label === null || item.label.trim() === ''
      ? undefined
      : cleanText(item.label, 'link.label', LABEL_MAX);
    out.push(label === undefined ? { type: item.type, url } : { type: item.type, label, url });
  }
  if (out.length > MAX_LINKS) throw new Error(`At most ${MAX_LINKS} links are allowed`);
  return out;
}

function normalizeTemporaryClosure(raw) {
  const startsOn = validateDate(raw.startsOn, 'temporaryClosure.startsOn');
  const reopensOn = raw.reopensOn ? validateDate(raw.reopensOn, 'temporaryClosure.reopensOn') : undefined;
  if (reopensOn && reopensOn <= startsOn) {
    throw new Error('temporaryClosure.reopensOn must be after startsOn');
  }
  return reopensOn ? { startsOn, reopensOn } : { startsOn };
}

function parseMinutes(raw, field) {
  const match = typeof raw === 'string' ? /^([0-9]{2}):([0-5][0-9])$/.exec(raw) : null;
  if (!match) throw new Error(`${field} must be HH:MM`);
  return Number(match[1]) * 60 + Number(match[2]);
}

function normalizeBusinessHours(raw) {
  if (!raw || (raw.kind !== 'weekly' && raw.kind !== 'irregular')) {
    throw new Error('businessHours.kind must be weekly or irregular');
  }
  const note = raw.note ? cleanText(raw.note, 'businessHours.note', HOURS_NOTE_MAX, { allowNewlines: true }) : undefined;
  const checkedOn = raw.checkedOn ? validateDate(raw.checkedOn, 'businessHours.checkedOn') : undefined;
  if (raw.kind === 'irregular') {
    if (Array.isArray(raw.days) && raw.days.length > 0) {
      throw new Error('irregular businessHours must not include days');
    }
    return {
      kind: 'irregular',
      days: [],
      ...(note ? { note } : {}),
      ...(checkedOn ? { checkedOn } : {}),
    };
  }
  if (!Array.isArray(raw.days)) throw new Error('weekly businessHours requires days');
  const byDay = new Map();
  for (const row of raw.days) {
    if (!BUSINESS_DAYS.includes(row.day)) throw new Error(`Unknown business day: ${row.day}`);
    if (byDay.has(row.day)) throw new Error(`Duplicate business day: ${row.day}`);
    if (!Array.isArray(row.periods) || row.periods.length > 4) {
      throw new Error(`Invalid periods for ${row.day}`);
    }
    let prevClose = 0;
    const periods = row.periods.map((p) => {
      const opens = parseMinutes(p.opensAt, 'opensAt');
      const closes = parseMinutes(p.closesAt, 'closesAt');
      if (opens >= 24 * 60 || closes <= opens || closes > opens + 24 * 60) {
        throw new Error(`Out-of-range business period on ${row.day}`);
      }
      if (opens < prevClose) throw new Error(`Overlapping business periods on ${row.day}`);
      prevClose = closes;
      return { opensAt: p.opensAt, closesAt: p.closesAt };
    });
    const closedWeeks = row.closedWeeks ?? [];
    if (closedWeeks.length > 0) {
      if (row.day === 'holiday' || periods.length === 0) {
        throw new Error(`closedWeeks cannot be set on ${row.day} without periods`);
      }
      if (closedWeeks.some((w) => !Number.isInteger(w) || w < 1 || w > 5)) {
        throw new Error(`Invalid closedWeeks on ${row.day}`);
      }
    }
    byDay.set(
      row.day,
      closedWeeks.length > 0
        ? { day: row.day, periods, closedWeeks: [...new Set(closedWeeks)].sort((a, b) => a - b) }
        : { day: row.day, periods },
    );
  }
  if (WEEKDAYS.some((d) => !byDay.has(d))) {
    throw new Error('weekly businessHours must include all seven weekdays mon..sun');
  }
  return {
    kind: 'weekly',
    days: BUSINESS_DAYS.filter((d) => byDay.has(d)).map((d) => byDay.get(d)),
    ...(note ? { note } : {}),
    ...(checkedOn ? { checkedOn } : {}),
  };
}

export function resolveTagIds({ tagSlugs = [], tagIds = [] }, allTags, shopCategory) {
  const bySlug = new Map(allTags.map((t) => [t.slug, t]));
  const byId = new Map(allTags.map((t) => [t.id, t]));
  const resolved = [];
  const seen = new Set();
  const addTag = (tag, label) => {
    if (!tag) throw new Error(`Unknown tag: ${label}`);
    if (tag.category && tag.category !== shopCategory) {
      throw new Error(`Tag ${tag.slug} belongs to ${tag.category}, not ${shopCategory}`);
    }
    if (!seen.has(tag.id)) {
      seen.add(tag.id);
      resolved.push(tag.id);
    }
  };
  for (const slug of tagSlugs) addTag(bySlug.get(slug), slug);
  for (const id of tagIds) addTag(byId.get(id), id);
  return resolved;
}

export function buildAddShopPayload(input, allTags) {
  const name = cleanText(input.name, 'name', NAME_MAX);
  const address = cleanText(input.address, 'address', 300);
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
    ...(input.googlePlaceId ? { googlePlaceId: cleanText(input.googlePlaceId, 'googlePlaceId', 512) } : {}),
    category: input.category,
    tagIds,
    ...(input.wishLevel ? { wishLevel: input.wishLevel } : {}),
    ...(input.publicNote ? { publicNote: cleanText(input.publicNote, 'publicNote', PUBLIC_NOTE_MAX, { allowNewlines: true }) } : {}),
    ...(links ? { links } : {}),
  };
}

function shopLinkToInput(link) {
  return link.label ? { type: link.type, label: link.label, url: link.url } : { type: link.type, url: link.url };
}

/**
 * Merges a partial shop update onto the current shop record without dropping omitted fields.
 * closedAt, businessHours, and temporaryClosure can be updated by default (closedAt often holds
 * placeholder dates); clearing them or overwriting other populated fields requires allowOverwrite=true.
 */
export function buildPatchShopPayload(currentShop, patch, allTags) {
  const allowOverwrite = patch.allowOverwrite === true;
  const changes = [];

  const guardOverwrite = (field, currentValue, nextValue, { defaultOverwritable = false } = {}) => {
    if (JSON.stringify(currentValue ?? null) === JSON.stringify(nextValue ?? null)) return;
    const isClearing = nextValue === null || nextValue === undefined || nextValue === '';
    const hasCurrent = currentValue !== null && currentValue !== undefined && currentValue !== '';
    if (hasCurrent && (!defaultOverwritable || isClearing) && !allowOverwrite) {
      throw new Error(
        `Refusing to ${isClearing ? 'clear' : 'overwrite'} existing ${field} without allowOverwrite=true`,
      );
    }
    changes.push({ field, before: currentValue ?? null, after: nextValue ?? null });
  };

  let name = currentShop.name;
  if (patch.name !== undefined) {
    const next = cleanText(patch.name, 'name', NAME_MAX);
    guardOverwrite('name', currentShop.name, next);
    name = next;
  }

  let nameKana;
  if (patch.nameKana !== undefined) {
    const next = patch.nameKana === null ? '' : normalizeNameKana(patch.nameKana);
    guardOverwrite('nameKana', currentShop.nameKana ?? null, next === '' ? null : next);
    if ((currentShop.nameKana ?? null) !== (next === '' ? null : next)) nameKana = next;
  }

  let address = currentShop.address;
  if (patch.address !== undefined) {
    const next = cleanText(patch.address, 'address', 300);
    guardOverwrite('address', currentShop.address, next);
    address = next;
  }

  let { lat, lng } = currentShop;
  if (patch.lat !== undefined || patch.lng !== undefined) {
    if (patch.lat === undefined || patch.lng === undefined) throw new Error('Specify lat and lng together');
    if (typeof patch.lat !== 'number' || !(patch.lat >= -90 && patch.lat <= 90)) throw new Error('Invalid lat');
    if (typeof patch.lng !== 'number' || !(patch.lng >= -180 && patch.lng <= 180)) throw new Error('Invalid lng');
    guardOverwrite('coordinates', { lat, lng }, { lat: patch.lat, lng: patch.lng });
    lat = patch.lat;
    lng = patch.lng;
  }

  let googlePlaceId;
  if (patch.googlePlaceId !== undefined) {
    const next = patch.googlePlaceId === null ? '' : cleanText(patch.googlePlaceId, 'googlePlaceId', 512);
    guardOverwrite('googlePlaceId', currentShop.googlePlaceId ?? null, next === '' ? null : next);
    if ((currentShop.googlePlaceId ?? null) !== (next === '' ? null : next)) googlePlaceId = next;
  }

  let openedAt = currentShop.openedAt ?? undefined;
  if (patch.openedAt !== undefined) {
    const next = patch.openedAt === null ? undefined : validateDate(patch.openedAt, 'openedAt');
    guardOverwrite('openedAt', currentShop.openedAt ?? null, next ?? null);
    openedAt = next;
  }

  let closedAt = currentShop.closedAt ?? undefined;
  if (patch.closedAt !== undefined) {
    const next = patch.closedAt === null ? undefined : validateDate(patch.closedAt, 'closedAt');
    guardOverwrite('closedAt', currentShop.closedAt ?? null, next ?? null, { defaultOverwritable: true });
    closedAt = next;
  }

  if ((patch.openedAt !== undefined || patch.closedAt !== undefined) && openedAt && closedAt && openedAt > closedAt) {
    throw new Error('openedAt must not be after closedAt');
  }

  let temporaryClosure;
  if (patch.temporaryClosure !== undefined) {
    const next = patch.temporaryClosure === null ? {} : normalizeTemporaryClosure(patch.temporaryClosure);
    guardOverwrite('temporaryClosure', currentShop.temporaryClosure ?? null, patch.temporaryClosure === null ? null : next, {
      defaultOverwritable: true,
    });
    if (JSON.stringify(currentShop.temporaryClosure ?? null) !== JSON.stringify(patch.temporaryClosure === null ? null : next)) {
      temporaryClosure = next;
    }
  }

  let businessHours;
  if (patch.businessHours !== undefined) {
    const next = patch.businessHours === null ? {} : normalizeBusinessHours(patch.businessHours);
    guardOverwrite('businessHours', currentShop.businessHours ?? null, patch.businessHours === null ? null : next, {
      defaultOverwritable: true,
    });
    if (JSON.stringify(currentShop.businessHours ?? null) !== JSON.stringify(patch.businessHours === null ? null : next)) {
      businessHours = next;
    }
  }

  let publicNote;
  if (patch.publicNote !== undefined) {
    const next = patch.publicNote === null ? '' : cleanText(patch.publicNote, 'publicNote', PUBLIC_NOTE_MAX, { allowNewlines: true });
    guardOverwrite('publicNote', currentShop.publicNote ?? null, next === '' ? null : next);
    if ((currentShop.publicNote ?? null) !== (next === '' ? null : next)) publicNote = next;
  }

  let tagIds = (currentShop.tags ?? []).map((t) => t.id);
  if (patch.addTagSlugs !== undefined && patch.replaceTagSlugs !== undefined) {
    throw new Error('Specify either addTagSlugs or replaceTagSlugs, not both');
  }
  if (patch.addTagSlugs !== undefined) {
    const added = resolveTagIds({ tagSlugs: patch.addTagSlugs }, allTags, currentShop.category);
    const merged = [...new Set([...tagIds, ...added])];
    if (merged.length !== tagIds.length) {
      changes.push({ field: 'tags', before: (currentShop.tags ?? []).map((t) => t.slug), after: merged.map((id) => allTags.find((t) => t.id === id)?.slug ?? id) });
      tagIds = merged;
    }
  } else if (patch.replaceTagSlugs !== undefined) {
    const nextIds = resolveTagIds({ tagSlugs: patch.replaceTagSlugs }, allTags, currentShop.category);
    if (JSON.stringify(tagIds) !== JSON.stringify(nextIds)) {
      if (tagIds.length > 0 && !allowOverwrite) {
        throw new Error('Refusing to replace existing tags without allowOverwrite=true');
      }
      changes.push({ field: 'tags', before: (currentShop.tags ?? []).map((t) => t.slug), after: patch.replaceTagSlugs });
      tagIds = nextIds;
    }
  }

  let links;
  const currentLinks = (currentShop.links ?? []).map(shopLinkToInput);
  if (patch.addLinks !== undefined && patch.replaceLinks !== undefined) {
    throw new Error('Specify either addLinks or replaceLinks, not both');
  }
  if (patch.addLinks !== undefined) {
    const incoming = normalizeLinks(patch.addLinks);
    const seen = new Set(currentLinks.map((l) => linkDedupeKey(l.type, l.url)));
    const merged = [...currentLinks];
    for (const link of incoming) {
      const key = linkDedupeKey(link.type, link.url);
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(link);
      }
    }
    if (merged.length > MAX_LINKS) throw new Error(`At most ${MAX_LINKS} links are allowed`);
    if (merged.length !== currentLinks.length) {
      changes.push({ field: 'links', before: currentLinks, after: merged });
      links = merged;
    }
  } else if (patch.replaceLinks !== undefined) {
    const nextLinks = normalizeLinks(patch.replaceLinks);
    if (JSON.stringify(currentLinks) !== JSON.stringify(nextLinks)) {
      if (currentLinks.length > 0 && !allowOverwrite) {
        throw new Error('Refusing to replace existing links without allowOverwrite=true');
      }
      changes.push({ field: 'links', before: currentLinks, after: nextLinks });
      links = nextLinks;
    }
  }

  // Omit unchanged optional fields so UpdateShopRequest keeps the server's stored values untouched.
  const payload = {
    name,
    ...(nameKana !== undefined ? { nameKana } : {}),
    lat,
    lng,
    address,
    ...(openedAt !== undefined ? { openedAt } : {}),
    ...(closedAt !== undefined ? { closedAt } : {}),
    ...(googlePlaceId !== undefined ? { googlePlaceId } : {}),
    ...(temporaryClosure !== undefined ? { temporaryClosure } : {}),
    ...(businessHours !== undefined ? { businessHours } : {}),
    category: currentShop.category,
    tagIds,
    ...(publicNote !== undefined ? { publicNote } : {}),
    ...(links !== undefined ? { links } : {}),
  };

  return { payload, changes };
}

/** Reads the shop's current record, merges the patch into it, and saves it when anything changes. */
export async function patchShop(api, patch) {
  const [shops, allTags] = await Promise.all([api.listShops(), api.listTags()]);
  const current = shops.find((s) => s.id === patch.shopId);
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
