import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createApiClient } from '../src/client.mjs';
import { createNoodleMapMcpServer } from '../src/server.mjs';

const SHOP_ID = '90475e3c-e722-06c1-83a4-39c190d05518';
const TAGS = [{
  id: '11111111-1111-4111-8111-111111111111', slug: 'tonkotsu-ramen', label: '豚骨',
  category: 'ramen', sortOrder: 10, color: '#ffff00',
}];

test('MCP server exposes shop-only tools, patches closedAt and businessHours, and sends Bearer token safely', async () => {
  const shops = [
    {
      id: SHOP_ID,
      name: '豚骨蒼翔',
      nameKana: null,
      favorite: false, eaten: false, mealRecordCount: 0,
      lat: 35.6975,
      lng: 139.6602,
      address: '東京都杉並区和田3-60-10',
      openedAt: null,
      closedAt: '2026-09-22',
      temporaryClosure: null,
      businessHours: null,
      googlePlaceId: 'place-1',
      category: 'ramen',
      tags: [],
      links: [],
    },
  ];
  const requests = [];
  const api = createApiClient({
    origin: 'https://api.example',
    token: 'nm_secret_token',
    fetchImpl: async (url, init) => {
      const parsed = new URL(url);
      requests.push({ method: init.method, path: parsed.pathname, auth: init.headers.Authorization, body: init.body });
      if (init.method === 'GET' && parsed.pathname === '/api/v1/shops') return Response.json({ shops });
      if (init.method === 'GET' && parsed.pathname === '/api/v1/tags') return Response.json({ tags: TAGS });
      if (init.method === 'GET' && parsed.pathname === '/api/v1/auth/geocode') {
        return Response.json({
          candidates: [{ title: '東京都杉並区和田三丁目60番10号', lat: 35.6975, lng: 139.6602 }],
        });
      }
      if (init.method === 'PUT' && parsed.pathname === `/api/v1/auth/shops/${SHOP_ID}`) {
        const body = JSON.parse(init.body);
        shops[0] = { ...shops[0], ...body, tags: TAGS.filter((t) => body.tagIds.includes(t.id)) };
        if (body.temporaryClosure && !body.temporaryClosure.startsOn) delete shops[0].temporaryClosure;
        if (body.businessHours && !body.businessHours.kind) delete shops[0].businessHours;
        return Response.json(shops[0]);
      }
      return new Response(JSON.stringify({ type: 'not_found' }), { status: 404 });
    },
  });

  const server = createNoodleMapMcpServer(api);
  const client = new Client({ name: 'test-client', version: '0.1.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

  try {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    assert.deepEqual(names, ['add_shop', 'geocode_address', 'get_shop', 'list_tags', 'patch_shop', 'search_places', 'search_shops']);

    const geocodeRes = await client.callTool({ name: 'geocode_address', arguments: { address: '東京都杉並区和田3-60-10' } });
    assert.equal(geocodeRes.isError, undefined);
    const geocodeData = JSON.parse(geocodeRes.content[0].text);
    assert.equal(geocodeData.candidates[0].lat, 35.6975);

    const byId = await client.callTool({ name: 'get_shop', arguments: { shopId: SHOP_ID.toUpperCase() } });
    assert.equal(byId.isError, undefined);
    assert.equal(JSON.parse(byId.content[0].text).id, SHOP_ID);
    const searchRes = await client.callTool({ name: 'search_shops', arguments: { query: '蒼翔' } });
    const searchData = JSON.parse(searchRes.content[0].text);
    assert.equal(searchData.totalMatched, 1);

    const patchRes = await client.callTool({
      name: 'patch_shop',
      arguments: {
        shopId: SHOP_ID,
        closedAt: '2025-12-31',
        businessHours: {
          kind: 'irregular',
          days: [],
          note: '売り切れ次第終了\n最新はX参照',
          checkedOn: '2026-12-14',
        },
        temporaryClosure: { startsOn: '2026-12-20', reopensOn: '2026-12-25' },
        addLinks: [{ type: 'twitter', url: 'https://twitter.com/patapataramen' }],
        addTagSlugs: ['tonkotsu-ramen'],
      },
    });
    assert.equal(patchRes.isError, undefined);
    const patchData = JSON.parse(patchRes.content[0].text);
    assert.equal(patchData.updated, true);
    assert.equal(shops[0].closedAt, '2025-12-31');
    assert.equal(shops[0].businessHours.kind, 'irregular');
    assert.equal(shops[0].temporaryClosure.startsOn, '2026-12-20');
    assert.deepEqual(shops[0].links, [{ type: 'twitter', url: 'https://x.com/patapataramen' }]);

    // Clearing temporaryClosure and businessHours sends {} to the server when allowOverwrite=true.
    const clearRes = await client.callTool({
      name: 'patch_shop',
      arguments: { shopId: SHOP_ID, temporaryClosure: null, businessHours: null, allowOverwrite: true },
    });
    assert.equal(clearRes.isError, undefined);
    const lastPutBody = JSON.parse(requests.filter((r) => r.method === 'PUT').at(-1).body);
    assert.deepEqual(lastPutBody.temporaryClosure, {});
    assert.deepEqual(lastPutBody.businessHours, {});
    assert.equal(shops[0].temporaryClosure, undefined);
    assert.equal(shops[0].businessHours, undefined);

    // The research validator writes a missing note as null.
    const nullNoteRes = await client.callTool({
      name: 'patch_shop',
      arguments: { shopId: SHOP_ID, businessHours: { kind: 'irregular', days: [], note: null } },
    });
    assert.equal(nullNoteRes.isError, undefined);
    const nullNoteBody = JSON.parse(requests.filter((r) => r.method === 'PUT').at(-1).body);
    assert.deepEqual(nullNoteBody.businessHours, { kind: 'irregular', days: [] });

    const putReq = requests.find((r) => r.method === 'PUT');
    assert.equal(putReq.auth, 'Bearer nm_secret_token');

    // Overwriting name without allowOverwrite returns an MCP tool error instead of calling PUT.
    const blocked = await client.callTool({ name: 'patch_shop', arguments: { shopId: SHOP_ID, name: '改名' } });
    assert.equal(blocked.isError, true);
    assert.match(blocked.content[0].text, /allowOverwrite=true/);
  } finally {
    await client.close();
    await server.close();
  }
});

test('concurrent patch_shop calls on the same shop are serialized so neither update is lost', async () => {
  const shops = [
    {
      id: SHOP_ID,
      name: '豚骨蒼翔',
      nameKana: null,
      favorite: false, eaten: false, mealRecordCount: 0,
      lat: 35.6975,
      lng: 139.6602,
      address: '東京都杉並区和田3-60-10',
      openedAt: null,
      closedAt: null,
      temporaryClosure: null,
      businessHours: null,
      category: 'ramen',
      tags: [],
      links: [],
    },
  ];
  const api = createApiClient({
    origin: 'https://api.example',
    token: 'nm_secret_token',
    fetchImpl: async (url, init) => {
      const parsed = new URL(url);
      if (init.method === 'GET' && parsed.pathname === '/api/v1/shops') {
        await new Promise((r) => setTimeout(r, 10));
        return Response.json({ shops: structuredClone(shops) });
      }
      if (init.method === 'GET' && parsed.pathname === '/api/v1/tags') return Response.json({ tags: TAGS });
      if (init.method === 'PUT' && parsed.pathname === `/api/v1/auth/shops/${SHOP_ID}`) {
        const body = JSON.parse(init.body);
        shops[0] = {
          ...shops[0],
          ...body,
          links: body.links ?? shops[0].links,
          tags: TAGS.filter((t) => body.tagIds.includes(t.id)),
        };
        return Response.json(shops[0]);
      }
      return new Response(null, { status: 404 });
    },
  });

  const server = createNoodleMapMcpServer(api);
  const client = new Client({ name: 'test-client', version: '0.1.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

  try {
    const [r1, r2] = await Promise.all([
      client.callTool({ name: 'patch_shop', arguments: { shopId: SHOP_ID, closedAt: '2025-12-31' } }),
      client.callTool({
        name: 'patch_shop',
        arguments: { shopId: SHOP_ID.toUpperCase(), addLinks: [{ type: 'twitter', url: 'https://x.com/patapataramen' }] },
      }),
    ]);
    assert.equal(r1.isError, undefined);
    assert.equal(r2.isError, undefined);
    assert.equal(shops[0].closedAt, '2025-12-31');
    assert.deepEqual(shops[0].links, [{ type: 'twitter', url: 'https://x.com/patapataramen' }]);
  } finally {
    await client.close();
    await server.close();
  }
});

test('add_shop and patch_shop accept public notes up to 2000 Unicode code points', async () => {
  const fields = { name: '麺屋', address: '東京都', category: 'ramen', lat: 35, lng: 139 };
  const shop = { ...fields, id: SHOP_ID, tags: [], links: [] };
  const writes = [];
  const server = createNoodleMapMcpServer({
    listShops: async () => [shop],
    listTags: async () => TAGS,
    addShop: async (payload) => {
      writes.push(payload.publicNote);
      return { ...shop, ...payload };
    },
    updateShop: async (id, payload) => {
      assert.equal(id, SHOP_ID);
      writes.push(payload.publicNote);
    },
  });
  const client = new Client({ name: 'test-client', version: '0.1.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  try {
    const value = '🍜'.repeat(2000);
    for (const [name, args] of [['add_shop', fields], ['patch_shop', { shopId: SHOP_ID }]]) {
      const call = (publicNote) => client.callTool({ name, arguments: { ...args, publicNote } });
      const saved = await call(value);
      assert.equal(saved.isError, undefined, saved.content[0].text.slice(0, 120));
      assert.equal((await call(value + '麺')).isError, true);
    }
    assert.deepEqual(writes, [value, value]);
  } finally {
    await client.close();
    await server.close();
  }
});

test('a failed PUT does not block the next queued patch or reuse a stale shop', async () => {
  let shop = { id: SHOP_ID, name: '麺屋', lat: 35, lng: 139, address: '東京都', category: 'ramen', tags: [], links: [] };
  const events = [];
  const server = createNoodleMapMcpServer({
    listShops: async () => {
      events.push('read');
      return [shop];
    },
    listTags: async () => TAGS,
    updateShop: async (id, payload) => {
      events.push(payload.closedAt);
      if (payload.closedAt === '2025-12-31') {
        shop = { ...shop, openedAt: '2024-01-01' };
        throw new Error('first write failed');
      }
      assert.equal(payload.openedAt, '2024-01-01');
    },
  });
  const client = new Client({ name: 'test-client', version: '0.1.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  try {
    const patch = (closedAt) => client.callTool({ name: 'patch_shop', arguments: { shopId: SHOP_ID, closedAt } });
    const [first, second] = await Promise.all([patch('2025-12-31'), patch('2026-01-01')]);
    assert.equal(first.isError, true);
    assert.match(first.content[0].text, /first write failed/);
    assert.equal(second.isError, undefined);
    assert.equal(JSON.parse(second.content[0].text).updated, true);
    assert.deepEqual(events, ['read', '2025-12-31', 'read', '2026-01-01']);
  } finally {
    await client.close();
    await server.close();
  }
});

test('createApiClient rejects malformed tokens and never leaks the token in error messages', async () => {
  assert.throws(
    () => createApiClient({ origin: 'https://api.example', token: 'nm_bad\nline' }),
    /invalid format/,
  );
  const api = createApiClient({
    origin: 'https://api.example',
    token: 'nm_super_secret',
    fetchImpl: async () => Response.json({ type: 'authentication_required' }, { status: 401 }),
  });
  await assert.rejects(
    api.updateShop(SHOP_ID, {}),
    (err) => /401 \(authentication_required\)/.test(err.message) && !err.message.includes('nm_super_secret'),
  );
  const failingApi = createApiClient({
    origin: 'https://api.example',
    token: 'nm_super_secret',
    fetchImpl: async () => {
      throw new TypeError('failed with Bearer nm_super_secret');
    },
  });
  await assert.rejects(
    failingApi.updateShop(SHOP_ID, {}),
    (err) => /network error/.test(err.message) && !err.message.includes('nm_super_secret'),
  );
});
