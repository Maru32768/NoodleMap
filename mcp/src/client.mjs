import { catalogShops, catalogTags, hasCoordinates, shopResponse } from './shop-catalog.mjs';

export const DEFAULT_ORIGIN = 'https://noodle-map.marulabs.dev';

const TOKEN_PATTERN = /^nm_[A-Za-z0-9_-]+$/;
const nonblank = (value) => typeof value === 'string' && value.trim().length > 0;

const CHECK_WRITE = 'Check the shop before retrying the write.';

// Response.json() silently substitutes U+FFFD in fields that may be written back to a shop.
export async function readResponseJson(response) {
  const utf8 = new TextDecoder('utf-8', { fatal: true });
  return JSON.parse(utf8.decode(await response.arrayBuffer()));
}

function confirmedShop(shop, expectedId) {
  try {
    return shopResponse(shop, expectedId);
  } catch {
    throw new Error(`NoodleMap API returned an invalid shop response. ${CHECK_WRITE}`);
  }
}

function errorDetails(body, token) {
  const code = (s) => typeof s === 'string' && /^[a-zA-Z][a-zA-Z0-9_.\[\]-]{0,79}$/.test(s) && !s.includes(token);
  const type = code(body?.type) ? ` (${body.type})` : '';
  const fields = Array.isArray(body?.fieldErrors)
    ? body.fieldErrors.filter((f) => code(f?.field) && code(f?.type)).map((f) => `${f.field}=${f.type}`)
    : [];
  const tooClose = fields.includes('lat=duplicate') || fields.includes('lng=duplicate')
    ? ' (another shop is within 5m)'
    : '';
  return fields.length ? `${type}: ${fields.join(', ')}${tooClose}` : type;
}

/**
 * Thin client for NoodleMap's public reads and Bearer-authenticated shop-editor endpoints.
 * Validates the token format up front and never includes the raw token in URLs or error messages.
 */
export function createApiClient({ origin = DEFAULT_ORIGIN, token, fetchImpl = fetch }) {
  if (!token) throw new Error('NOODLEMAP_API_TOKEN is required');
  if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) {
    throw new Error('NOODLEMAP_API_TOKEN has an invalid format (expected nm_... without whitespace or control characters)');
  }
  const base = origin.replace(/\/+$/, '');

  async function request(method, path, { body, auth = false } = {}) {
    const headers = { Accept: 'application/json' };
    if (auth) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    const label = `NoodleMap API ${method} ${path.split('?')[0].replaceAll(token, '[redacted]')}`;
    const hint = method === 'GET' ? '' : `. ${CHECK_WRITE}`;
    let response;
    let parsed;
    try {
      response = await fetchImpl(`${base}${path}`, {
        method,
        headers,
        redirect: 'error',
        signal: AbortSignal.timeout(30_000),
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new Error(`${label} network error${hint}`);
    }

    try {
      parsed = await readResponseJson(response);
    } catch {
      // A proxy may return HTML or interrupt the stream. Keep the status, never echo the body.
    }
    if (!response.ok) {
      const uncertain = response.status === 408 || response.status >= 500;
      throw new Error(`${label} failed with ${response.status}${errorDetails(parsed, token)}${uncertain ? hint : ''}`);
    }
    if (response.status !== 200 || parsed === undefined) {
      throw new Error(`${label} invalid response (HTTP ${response.status})${hint}`);
    }
    return parsed;
  }

  return {
    async listShops() {
      const body = await request('GET', '/api/v1/shops');
      if (!Array.isArray(body?.shops)) throw new Error('NoodleMap API returned no shops list');
      return catalogShops(body.shops);
    },
    async listTags() {
      const body = await request('GET', '/api/v1/tags');
      if (!Array.isArray(body?.tags)) throw new Error('NoodleMap API returned no tags list');
      return catalogTags(body.tags);
    },
    async searchPlaces({ q, lat, lng }) {
      const params = new URLSearchParams({ q });
      if (lat !== undefined && lng !== undefined) {
        params.set('lat', String(lat));
        params.set('lng', String(lng));
      }
      const body = await request('GET', `/api/v1/auth/google-places/autocomplete?${params}`, { auth: true });
      if (!Array.isArray(body?.suggestions) || !body.suggestions.every((item) =>
        nonblank(item?.placeId) && nonblank(item.mainText) &&
        (item.secondaryText === undefined || typeof item.secondaryText === 'string'))) {
        throw new Error('NoodleMap API returned an invalid suggestions response');
      }
      return { suggestions: body.suggestions };
    },
    async geocodeAddress({ q }) {
      const params = new URLSearchParams({ q });
      const body = await request('GET', `/api/v1/auth/geocode?${params}`, { auth: true });
      if (!Array.isArray(body?.candidates) || !body.candidates.every((item) => nonblank(item?.title) && hasCoordinates(item))) {
        throw new Error('NoodleMap API returned an invalid geocode response');
      }
      return { candidates: body.candidates };
    },
    async addShop(payload) {
      return confirmedShop(await request('POST', '/api/v1/auth/shops', { body: payload, auth: true }));
    },
    async updateShop(shopId, payload) {
      const shop = await request('PUT', `/api/v1/auth/shops/${encodeURIComponent(shopId)}`, { body: payload, auth: true });
      confirmedShop(shop, shopId);
    },
  };
}
