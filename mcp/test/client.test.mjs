import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApiClient } from '../src/client.mjs';

const token = 'nm_synthetic_test_token';
const id = '90475e3c-e722-06c1-83a4-39c190d05518';
const shop = {
  id, name: '麺屋', address: '東京都', lat: 35, lng: 139, category: 'ramen', tags: [], links: [],
  favorite: false, eaten: false, mealRecordCount: 0,
};

function clientWith(reply) {
  return createApiClient({ origin: 'https://api.example', token, fetchImpl: reply });
}

test('an invalid UTF-8 shop name cannot become a replacement character in the next PUT', async () => {
  const reply = (obj) => {
    const bytes = Buffer.from(JSON.stringify(obj));
    bytes[bytes.indexOf('麺')] = 0xff;
    return new Response(bytes);
  };
  await assert.rejects(clientWith(() => reply({ shops: [shop] })).listShops(), /invalid response.*200/i);
  await assert.rejects(clientWith(() => reply(shop)).updateShop(id, {}), /check the shop before retrying/i);
  const explicit = { ...shop, name: '\uFFFD🍜' };
  assert.deepEqual(await clientWith(() => Response.json({ shops: [explicit] })).listShops(), [explicit]);
});

test('reads reject malformed rows and ambiguous IDs and return lowercase IDs', async () => {
  const tag = { id: '11111111-1111-4111-8111-1111111111ab', slug: 'tag', label: '汁', color: '#ffddee', sortOrder: 1 };
  const upper = { ...tag, id: tag.id.toUpperCase() };
  const mixed = { ...shop, id: shop.id.toUpperCase(), tags: [upper] };
  const api = (rows) => clientWith(() => Response.json(rows));
  assert.deepEqual(await api({ shops: [mixed] }).listShops(), [{ ...shop, tags: [tag] }]);
  assert.deepEqual(await api({ tags: [upper] }).listTags(), [tag]);
  for (const tags of [
    [null], [tag, upper], [{ ...tag, slug: null }], [{ ...tag, category: 'wrong' }],
    [tag, { ...tag, id }], [{ ...tag, id: 'a' }], [{ ...tag, sortOrder: '1' }],
  ]) {
    await assert.rejects(api({ tags }).listTags(), /tag|shop/i);
    await assert.rejects(api({ shops: [{ ...shop, tags }] }).listShops(), /tag|shop/i);
  }
  for (const shops of [[null], [shop, mixed], [{ ...shop, links: null }], [{ ...shop, id: 'no id' }],
    [{ ...shop, mealRecordCount: -1 }], [{ ...shop, favorite: 1 }]]) {
    await assert.rejects(api({ shops }).listShops(), /shop/i);
  }
});

test('reads and write confirmations enforce int32 bounds and valid weeks of the month', async () => {
  const tag = { id, slug: 'tag', label: '塩', color: '#fff', sortOrder: 0 };
  const api = (body) => clientWith(() => Response.json(body));
  const hours = (closedWeeks) => ({
    kind: 'weekly', days: [{ day: 'sun', periods: [{ opensAt: '11:00', closesAt: '15:00' }], closedWeeks }],
  });
  const sunday = { ...shop, businessHours: hours([1, 5]) };
  assert.deepEqual(await api({ shops: [sunday] }).listShops(), [sunday]);
  for (const week of [0, 6, 2_147_483_648, 1.5]) {
    const invalid = { ...shop, businessHours: hours([week]) };
    await assert.rejects(api({ shops: [invalid] }).listShops(), /invalid shop/);
    await assert.rejects(api(invalid).updateShop(id, {}), /check the shop before retrying/i);
  }
  for (const value of [-2_147_483_648, 2_147_483_647]) {
    const tags = [{ ...tag, sortOrder: value }];
    const valid = { ...shop, tags, mealRecordCount: 2_147_483_647, nearestStation: { name: '新宿', distanceMeters: 0 } };
    assert.deepEqual(await api({ tags }).listTags(), tags);
    assert.deepEqual(await api({ shops: [valid] }).listShops(), [valid]);
  }
  for (const value of [-2_147_483_649, 2_147_483_648, 1.25, Number.MAX_VALUE]) {
    const tags = [{ ...tag, sortOrder: value }];
    await assert.rejects(api({ tags }).listTags(), /invalid tag/);
    for (const change of [{ tags }, { mealRecordCount: value }, { nearestStation: { name: '新宿', distanceMeters: value } }]) {
      const invalid = { ...shop, ...change };
      await assert.rejects(api({ shops: [invalid] }).listShops(), /invalid (tag|shop)/);
      await assert.rejects(api(invalid).updateShop(id, {}), /check the shop before retrying/i);
    }
  }
});

test('stored links can use the full Unicode length of the API fields', async () => {
  const prefix = 'https://shop.example/';
  const url = prefix + '𠮷'.repeat(2048 - prefix.length);
  const label = '🍜'.repeat(100);
  const link = { type: 'official', url, label };
  const api = (value) => clientWith(() => Response.json({ shops: [{ ...shop, links: [value] }] }));
  assert.deepEqual((await api(link).listShops())[0].links, [link]);
  for (const longer of [{ ...link, url: url + '麺' }, { ...link, label: label + '麺' }]) {
    await assert.rejects(api(longer).listShops(), /invalid shop response/);
  }
});

test('catalog links must be usable before they can confirm a write or enter a later patch', async () => {
  const link = { type: 'official', label: '麺'.repeat(100), url: 'https://らーめん.jp:8443/昼 の 献立#先頭' };
  const row = { ...shop, links: Array.from({ length: 10 }, (_, i) => ({ ...link, url: link.url + i })) };
  const api = (value) => clientWith(() => Response.json(value));
  assert.deepEqual(await api({ shops: [row] }).listShops(), [row]);
  assert.deepEqual(await api(row).addShop({}), row);
  for (const url of ['https://192.0.2.9.:8443/%41', 'https://１９２。０。２。９/']) {
    const numeric = { ...shop, links: [{ ...link, url }] };
    assert.deepEqual(await api({ shops: [numeric] }).listShops(), [numeric]);
  }
  for (const links of [
    [...row.links, link], [{ ...link, type: 'unknown' }], [{ ...link, label: link.label + '麺' }],
    ...['broken', 'https:menu', 'http://192.0.2.09/', 'https://shop.example:0/',
      'https://a%41.example/', 'https://192.0.2.011/', 'https://192.00.2.1./', 'https://1.2.3/', 'https://0xc0.0.2.1/',
      'https://shop.example/' + 'a'.repeat(2048), 'ftp://shop.example/'].map((url) => [{ ...link, url }]),
  ]) {
    const invalid = { ...shop, links };
    await assert.rejects(api({ shops: [invalid] }).listShops(), /invalid shop response/);
    await assert.rejects(api(invalid).updateShop(id, {}), /check the shop before retrying/i);
  }
});

test('place and geocode results must be complete arrays with valid items', async () => {
  const query = { q: '東京' };
  const cases = [
    ['suggestions', 'searchPlaces', { placeId: 'p1', mainText: '麺屋' },
      [{}, { placeId: 'p', mainText: '' }, { placeId: 'p', mainText: '麺屋', secondaryText: 1 }]],
    ['candidates', 'geocodeAddress', { title: '東京都', lat: 35, lng: 139 },
      [{}, { title: 'x', lat: 91, lng: 139 }, { title: 'x', lat: 1, lng: '2' }]],
  ];
  for (const [key, method, valid, invalid] of cases) {
    for (const body of [{}, null, { [key]: {} }, { [key]: [null] }, ...invalid.map((item) => ({ [key]: [valid, item] }))]) {
      await assert.rejects(clientWith(() => Response.json(body))[method](query), /invalid.*response/i);
    }
    for (const items of [[], [valid]]) {
      const body = { [key]: items };
      assert.deepEqual(await clientWith(() => Response.json(body))[method](query), body);
    }
  }
});

test('ambiguous write responses are reported once and never silently retried', async () => {
  for (const reply of [
    () => new Response(null, { status: 204 }),
    () => new Response('<html>ok</html>'),
    () => Response.json(shop, { status: 206 }),
    () => Response.json({ id }),
    () => Response.json({ ...shop, id: 'invalid' }),
    () => Response.json({ ...shop, tags: null }),
    () => Response.json({ ...shop, links: null }),
  ]) {
    for (const send of [(api) => api.addShop({}), (api) => api.updateShop(id, {})]) {
      let attempts = 0;
      const api = clientWith(() => { attempts++; return reply(); });
      await assert.rejects(send(api), /invalid.*response.*check the shop before retrying/i);
      assert.equal(attempts, 1);
    }
  }
  const api = clientWith(() => Response.json(shop));
  await assert.rejects(api.updateShop('11111111-1111-4111-8111-111111111111', {}), /invalid.*response/i);
  assert.deepEqual(await api.addShop({}), shop);
  await api.updateShop(id.toUpperCase(), {});
});

test('timeouts and server errors do not invite a blind write retry', async () => {
  for (const status of [408, 500, 502, 503, 504, 524]) {
    let requests = 0;
    const api = clientWith(() => {
      requests++;
      return new Response('lost reply ' + token, { status });
    });
    for (const send of [() => api.addShop({}), () => api.updateShop(id, {})]) {
      await assert.rejects(send(), (error) => error.message.includes(String(status)) &&
        error.message.includes('Check the shop before retrying') && !error.message.includes(token));
    }
    await assert.rejects(api.listShops(), (error) =>
      error.message.includes(String(status)) && !error.message.includes('retrying'));
    assert.equal(requests, 3);
  }
  await assert.rejects(clientWith(() => Response.json({ type: 'invalid_request' }, { status: 400 })).addShop({}),
    (error) => error.message.endsWith('400 (invalid_request)'));
});

test('unreadable bodies and malformed error fields preserve HTTP status without reflecting secrets', async () => {
  const bad = () => new Response(new ReadableStream({
    start(controller) { controller.error(new Error(`body failed: ${token}`)); },
  }), { status: 502 });
  const replies = [
    bad,
    () => Response.json({ type: token, fieldErrors: [null, 2, { field: 'name', type: token }] }, { status: 502 }),
    () => Response.json({ type: { message: token }, fieldErrors: ['bad'] }, { status: 502 }),
  ];
  for (const reply of replies) {
    await assert.rejects(clientWith(reply).searchPlaces({ q: token }), (error) =>
      error.message.includes('502') && !error.message.includes(token) && !error.message.includes('[object Object]'));
  }
  const error = { type: 'invalid_request', fieldErrors: [null, { field: 'name', type: 'too_long' }] };
  await assert.rejects(clientWith(() => Response.json(error, { status: 400 })).addShop({}),
    /400 \(invalid_request\): name=too_long/);

  const tooCloseError = {
    type: 'invalid_request',
    fieldErrors: [
      { field: 'lat', type: 'duplicate' },
      { field: 'lng', type: 'duplicate' },
    ],
  };
  await assert.rejects(
    clientWith(() => Response.json(tooCloseError, { status: 400 })).updateShop(id, {}),
    /400 \(invalid_request\): lat=duplicate, lng=duplicate \(another shop is within 5m\)/,
  );
});

test('authenticated requests reject redirects, have a deadline and keep the query out of errors', async () => {
  let settings;
  const request = clientWith((_url, init) => {
    settings = init;
    throw new Error('not for callers');
  });
  await assert.rejects(request.geocodeAddress({ q: 'private-address' }), (error) =>
    error.message.includes('network error') && !error.message.includes('private-address') &&
    !error.message.includes('not for callers'));
  assert.equal(settings.redirect, 'error');
  assert.ok(settings.signal instanceof AbortSignal);
});
