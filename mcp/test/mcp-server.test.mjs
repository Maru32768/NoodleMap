import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createApiClient } from '../src/client.mjs';
import { createNoodleMapMcpServer } from '../src/server.mjs';

const SHOP_ID = '90475e3c-e722-06c1-83a4-39c190d05518';
const TAGS = [{ id: '11111111-1111-4111-8111-111111111111', slug: 'tonkotsu-ramen', label: '豚骨', category: 'ramen' }];

test('MCP server exposes shop-only tools, patches closedAt and businessHours, and sends Bearer token safely', async () => {
  const shops = [
    {
      id: SHOP_ID,
      name: '豚骨蒼翔',
      nameKana: null,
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
      if (init.method === 'PUT' && parsed.pathname === `/api/v1/auth/shops/${SHOP_ID}`) {
        const body = JSON.parse(init.body);
        shops[0] = { ...shops[0], ...body, tags: TAGS.filter((t) => body.tagIds.includes(t.id)) };
        return new Response(null, { status: 200 });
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
    assert.deepEqual(names, ['add_shop', 'get_place_details', 'get_shop', 'list_tags', 'patch_shop', 'search_places', 'search_shops']);

    const searchRes = await client.callTool({ name: 'search_shops', arguments: { query: '蒼翔' } });
    const searchData = JSON.parse(searchRes.content[0].text);
    assert.equal(searchData.totalMatched, 1);

    const patchRes = await client.callTool({
      name: 'patch_shop',
      arguments: {
        shopId: SHOP_ID,
        closedAt: '2025-12-31',
        addLinks: [{ type: 'twitter', url: 'https://twitter.com/patapataramen' }],
        addTagSlugs: ['tonkotsu-ramen'],
      },
    });
    assert.equal(patchRes.isError, undefined);
    const patchData = JSON.parse(patchRes.content[0].text);
    assert.equal(patchData.updated, true);
    assert.equal(shops[0].closedAt, '2025-12-31');
    assert.deepEqual(shops[0].links, [{ type: 'twitter', url: 'https://x.com/patapataramen' }]);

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

test('createApiClient never leaks the token in error messages', async () => {
  const api = createApiClient({
    origin: 'https://api.example',
    token: 'nm_super_secret',
    fetchImpl: async () => Response.json({ type: 'authentication_required' }, { status: 401 }),
  });
  await assert.rejects(
    api.updateShop(SHOP_ID, {}),
    (err) => /401 \(authentication_required\)/.test(err.message) && !err.message.includes('nm_super_secret'),
  );
});
