import { randomUUID } from 'node:crypto';

export const DEFAULT_ORIGIN = 'https://noodle-map.marulabs.dev';

/**
 * Thin client for NoodleMap's public reads and Bearer-authenticated shop-editor endpoints.
 * Never includes the raw token in URLs or error messages.
 */
export function createApiClient({ origin = DEFAULT_ORIGIN, token, fetchImpl = fetch }) {
  if (!token) throw new Error('NOODLEMAP_API_TOKEN is required');
  const base = origin.replace(/\/+$/, '');

  async function request(method, path, { body, auth = false } = {}) {
    const headers = { Accept: 'application/json' };
    if (auth) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    const response = await fetchImpl(`${base}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });

    const text = await response.text();
    let parsed = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
    }

    if (!response.ok) {
      const type = parsed?.type ? ` (${parsed.type})` : '';
      const fields = Array.isArray(parsed?.fieldErrors)
        ? `: ${parsed.fieldErrors.map((f) => `${f.field}=${f.type}`).join(', ')}`
        : '';
      throw new Error(`NoodleMap API ${method} ${path} failed with ${response.status}${type}${fields}`);
    }
    return parsed;
  }

  return {
    async listShops() {
      const body = await request('GET', '/api/v1/shops');
      if (!Array.isArray(body?.shops)) throw new Error('NoodleMap API returned no shops list');
      return body.shops;
    },
    async listTags() {
      const body = await request('GET', '/api/v1/tags');
      if (!Array.isArray(body?.tags)) throw new Error('NoodleMap API returned no tags list');
      return body.tags;
    },
    async searchPlaces({ q, lat, lng, sessionToken = randomUUID() }) {
      const params = new URLSearchParams({ q, sessionToken });
      if (lat !== undefined && lng !== undefined) {
        params.set('lat', String(lat));
        params.set('lng', String(lng));
      }
      const body = await request('GET', `/api/v1/auth/google-places/autocomplete?${params}`, { auth: true });
      return { sessionToken, suggestions: body?.suggestions ?? [] };
    },
    async getPlaceDetails({ placeId, sessionToken }) {
      const params = new URLSearchParams({ placeId, sessionToken });
      return request('GET', `/api/v1/auth/google-places/details?${params}`, { auth: true });
    },
    async addShop(payload) {
      return request('POST', '/api/v1/auth/shops', { body: payload, auth: true });
    },
    async updateShop(shopId, payload) {
      await request('PUT', `/api/v1/auth/shops/${encodeURIComponent(shopId)}`, { body: payload, auth: true });
    },
  };
}
