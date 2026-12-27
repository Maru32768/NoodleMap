import { canonicalLinkUrl, LINK_TYPES } from '../../.claude/skills/shop-research/scripts/validate-results.mjs';
import { exceedsCodePointLimit, indexById, LINK_LABEL_MAX, MAX_LINKS } from './shop-catalog.mjs';

const NAME_MAX = 100;
const KANA_MAX = 100;
const PUBLIC_NOTE_MAX = 2000;
const HOURS_NOTE_MAX = 500;
const CASE_INSENSITIVE_LINK_TYPES = new Set(['twitter', 'instagram', 'facebook']);
const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const BUSINESS_DAYS = [...WEEKDAYS, 'holiday'];
const FORBIDDEN_CHARS = /[\p{Cc}\p{Cf}]/u;

function cleanText(raw, field, max, { allowNewlines = false, codePoints = false } = {}) {
  if (typeof raw !== 'string') throw new Error(`${field} must be a string`);
  const text = raw.normalize('NFC').trim();
  if (!text) throw new Error(`${field} must not be blank`);
  if (codePoints ? exceedsCodePointLimit(text, max) : text.length > max) {
    throw new Error(`${field} exceeds ${max} characters`);
  }
  const check = allowNewlines ? text.replace(/\r?\n/g, '') : text;
  if (FORBIDDEN_CHARS.test(check)) throw new Error(`${field} contains forbidden control characters`);
  return text;
}

export const normalizeName = (raw) => cleanText(raw, 'name', NAME_MAX);
export const normalizeAddress = (raw) => cleanText(raw, 'address', 300);
export const normalizeGooglePlaceId = (raw) => cleanText(raw, 'googlePlaceId', 512);
export const normalizePublicNote = (raw) => cleanText(raw, 'publicNote', PUBLIC_NOTE_MAX, {
  allowNewlines: true,
  codePoints: true,
});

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
    return `${type}:${parsed.protocol}//${parsed.host}${parsed.pathname}${parsed.search}`;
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
      : cleanText(item.label, 'link.label', LINK_LABEL_MAX, { codePoints: true });
    out.push(label === undefined ? { type: item.type, url } : { type: item.type, label, url });
  }
  if (out.length > MAX_LINKS) throw new Error(`At most ${MAX_LINKS} links are allowed`);
  return out;
}

export function shopLinkToInput(link) {
  return link.label ? { type: link.type, label: link.label, url: link.url } : { type: link.type, url: link.url };
}

export function mergeLinks(currentLinks, links) {
  const incoming = normalizeLinks(links);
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
  return merged;
}

export function normalizeTemporaryClosure(raw) {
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

export function normalizeBusinessHours(raw) {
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
      if (
        closedWeeks.some((w) => !Number.isInteger(w) || w < 1 || w > 5) ||
        new Set(closedWeeks).size !== closedWeeks.length
      ) {
        throw new Error(`Invalid closedWeeks on ${row.day}`);
      }
    }
    byDay.set(
      row.day,
      closedWeeks.length > 0
        ? { day: row.day, periods, closedWeeks: [...closedWeeks].sort((a, b) => a - b) }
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
  const byId = indexById(allTags, 'tag');
  if (bySlug.size !== allTags.length) throw new Error('Duplicate tag slug in catalog');
  const resolved = [];
  const seen = new Set();
  const addTag = (tag, label) => {
    if (!tag) throw new Error(`Unknown tag: ${label}`);
    if (tag.category && tag.category !== shopCategory) {
      throw new Error(`Tag ${tag.slug} belongs to ${tag.category}, not ${shopCategory}`);
    }
    const id = tag.id.toLowerCase();
    if (!seen.has(id)) {
      seen.add(id);
      resolved.push(id);
    }
  };
  for (const slug of tagSlugs) addTag(bySlug.get(slug), slug);
  for (const id of tagIds) addTag(byId.get(id.toLowerCase()), id);
  return resolved;
}
