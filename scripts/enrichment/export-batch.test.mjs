import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { BATCH_COUNT, batchOf, batchProgress, exportBatch, fetchCatalog } from './export-batch.mjs';

const shoyu = { id: 't1', slug: 'shoyu-ramen', label: '醤油', category: 'ramen', sortOrder: 10, color: '#000' };
const queue = { id: 't2', slug: 'queue', label: '行列', sortOrder: 20, color: '#111' };

function makeCatalog() {
  return {
    tags: [queue, shoyu],
    shops: [
      {
        id: 'b',
        name: '閉店した店',
        nameKana: 'へいてん',
        address: '東京都杉並区',
        category: 'udon',
        openedAt: '2020-01-01',
        closedAt: '2026-09-22',
        lat: 35.7,
        lng: 139.6,
        googlePlaceId: 'place-b',
        rate: 10,
        eaten: true,
        favorite: false,
        mealRecordCount: 2,
        tags: [],
        links: [],
      },
      {
        id: 'a',
        name: '営業中の店',
        address: '東京都港区',
        category: 'ramen',
        temporaryClosure: { startsOn: '2026-11-01' },
        lat: 35.6,
        lng: 139.7,
        googlePlaceId: 'place-a',
        rate: 95,
        wishLevel: 'high',
        eaten: false,
        favorite: true,
        mealRecordCount: 0,
        tags: [queue, shoyu],
        links: [
          { type: 'official', label: '公式', url: 'https://a.example/' },
          { type: 'twitter', url: 'https://x.com/a' },
        ],
      },
    ],
  };
}

const options = { runId: 'run-1', fields: ['name', 'tag'] };

test('a batch carries exactly the public shop fields', () => {
  const batch = exportBatch(makeCatalog(), options);
  assert.deepEqual(Object.keys(batch.shops[0]).sort(), [
    'address',
    'businessHours',
    'category',
    'closedAt',
    'id',
    'links',
    'name',
    'nameKana',
    'openedAt',
    'tags',
    'temporaryClosure',
  ]);
  assert.deepEqual(Object.keys(batch.tags[0]).sort(), ['category', 'label', 'slug']);
  const text = JSON.stringify(batch);
  for (const secret of ['place-a', '106-0032', '35.6', '"rate"', '"high"', 'wish', 'favorite', 'mealRecordCount']) {
    assert.ok(!text.includes(secret), secret);
  }
});

test('the hours in an isolated batch include only named schedule fields without altering source text', () => {
  const extra = { privateField: 'not-for-research' };
  const hours = {
    kind: 'weekly', note: '11時～ 🍜', checkedOn: '2026-12-22',
    days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((day) => day === 'mon'
      ? { day, periods: [{ opensAt: '10:00', closesAt: '17:00' }], closedWeeks: [1, 4] }
      : { day, periods: [] }),
  };
  const expanded = structuredClone(hours);
  Object.assign(expanded, extra);
  Object.assign(expanded.days[0], extra);
  Object.assign(expanded.days[0].periods[0], extra);
  const batch = exportBatch({ shops: [{ ...fullShop, businessHours: expanded }], tags: [] }, options);
  assert.deepEqual(batch.shops[0].businessHours, hours);
  assert.ok(!JSON.stringify(batch).includes('not-for-research'));
  assert.equal(expanded.privateField, extra.privateField);
});

test('tags keep their sort order and links their display order', () => {
  const batch = exportBatch(makeCatalog(), { ...options, shopIds: ['a'] });
  assert.deepEqual(batch.tags.map((tag) => tag.slug), ['shoyu-ramen', 'queue']);
  assert.deepEqual(batch.shops[0].tags, ['shoyu-ramen', 'queue']);
  assert.deepEqual(batch.shops[0].links.map((link) => link.type), ['official', 'twitter']);
});

test('a value the API leaves out reaches the batch as null', () => {
  const [shop] = exportBatch(makeCatalog(), { ...options, shopIds: ['a'] }).shops;
  assert.equal(shop.nameKana, null);
  assert.equal(shop.openedAt, null);
  assert.equal(shop.closedAt, null);
  assert.equal(shop.businessHours, null);
  assert.deepEqual(shop.temporaryClosure, { startsOn: '2026-11-01', reopensOn: null });
  assert.deepEqual(shop.links[1], { type: 'twitter', label: null, url: 'https://x.com/a' });
  assert.equal(exportBatch(makeCatalog(), options).tags[1].category, null);
});

test('the selection options narrow the shops', () => {
  const ids = (extra) => exportBatch(makeCatalog(), { ...options, ...extra }).shops.map((shop) => shop.id);
  assert.deepEqual(ids({}), ['a', 'b']);
  assert.deepEqual(ids({ shopIds: ['b'] }), ['b']);
  assert.deepEqual(ids({ skipShopIds: new Set(['a']) }), ['b']);
  assert.deepEqual(ids({ batch: batchOf('a') }), batchOf('a') === batchOf('b') ? ['a', 'b'] : ['a']);
});

test('every shop falls in exactly one batch, and a new shop moves no other shop', () => {
  const catalog = makeCatalog();
  const batches = () =>
    Array.from({ length: BATCH_COUNT }, (_, batch) =>
      exportBatch(catalog, { ...options, batch }).shops.map((shop) => shop.id),
    );
  const before = batches();
  assert.deepEqual(before.flat().sort(), ['a', 'b']);

  catalog.shops.push({ id: 'c', name: '新しい店', address: '東京都', category: 'ramen', tags: [], links: [] });
  const after = batches();
  assert.deepEqual(after.flat().sort(), ['a', 'b', 'c']);
  after.forEach((ids, batch) => assert.deepEqual(ids.filter((id) => id !== 'c'), before[batch]));
});

test('the assignment of a shop never changes', () => {
  // Results on disk are filed by this number, so a changed hash would orphan them.
  assert.equal(batchOf('11111111-2222-4333-8444-555555555555'), 2);
});

test('progress counts the shops of each batch and the ones already researched', () => {
  const id = '11111111-2222-4333-8444-555555555555';
  const progress = batchProgress([id, 'a'], (batch) => new Set(batch === batchOf(id) ? [id] : []));
  assert.equal(progress.length, BATCH_COUNT);
  assert.equal(progress.reduce((sum, entry) => sum + entry.shops, 0), 2);
  assert.equal(progress.reduce((sum, entry) => sum + entry.researched, 0), 1);
  assert.equal(progress[batchOf(id)].researched, 1);
});

test('an unknown field stops the export', () => {
  assert.throws(() => exportBatch(makeCatalog(), { ...options, fields: ['rate'] }), /Unknown field/);
});

async function withServer(handler, run) {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await run(`http://127.0.0.1:${server.address().port}`);
  } finally {
    server.close();
  }
}

const fullTag = { ...shoyu, id: '2997ca2b-6579-4543-9caa-1f0099068f0f' };
const fullShop = { ...makeCatalog().shops[0], id: 'bad392d9-887a-42f2-be7d-13b34b108d11' };

test('an unreadable UTF-8 sequence cannot enter the research batch or its error text', async () => {
  await withServer((request, response) => {
    if (request.url.endsWith('/tags')) return response.end('{"tags":[]}');
    const bytes = Buffer.from(JSON.stringify({ shops: [{ ...fullShop, name: 'private-input🍜' }] }));
    bytes[bytes.indexOf('🍜') + 1] = 0xff;
    response.end(bytes);
  }, (origin) => assert.rejects(fetchCatalog(origin), (error) =>
    error.message.includes('unreadable JSON') && !error.message.includes('private-input')));
});

test('requested and previously researched UUIDs match canonical batches in any case', () => {
  const catalog = { shops: [fullShop], tags: [] };
  const id = fullShop.id;
  const batch = batchOf(id);
  const upper = id.toUpperCase();
  for (const value of [id, upper, id.slice(0, 8) + upper.slice(8)]) {
    const result = exportBatch(catalog, { ...options, batch, shopIds: [value] });
    assert.deepEqual(result.shops.map((shop) => shop.id), [id]);
    const skipShopIds = new Set([value]);
    assert.deepEqual(exportBatch(catalog, { ...options, batch, skipShopIds }).shops, []);
    assert.equal(batchProgress([id], () => skipShopIds)[batch].researched, 1);
    assert.deepEqual([...skipShopIds], [value]);
  }
});

test('export never partitions a partial or ambiguous catalog', async () => {
  for (const [status, shops, tags] of [
    [206, [], []],
    [200, [fullShop, { ...fullShop, id: fullShop.id.toUpperCase() }], []],
    [200, [{ ...fullShop, links: null }], []],
    [200, [{ ...fullShop, links: [{ type: 'official', url: 'broken' }] }], []],
    [200, [{ ...fullShop, links: [{ type: 'unknown', url: 'https://shop.example/' }] }], []],
    [200, [{ ...fullShop, mealRecordCount: 2_147_483_648 }], []],
    [200, [fullShop], [{ ...fullTag, sortOrder: -2_147_483_649 }]],
    [200, [{ ...fullShop, nameKana: { extra: true } }], []],
    [200, [{ ...fullShop, closedAt: [] }], []],
    [200, [{ ...fullShop, temporaryClosure: { startsOn: { privateField: 'unexpected' } } }], []],
    [200, [{ ...fullShop, businessHours: { kind: 'irregular', days: [], note: { extra: true } } }], []],
    [200, [{ ...fullShop, businessHours: { kind: 'weekly', days: [{ day: 'mon', periods: [null] }] } }], []],
    [200, [fullShop], [fullTag, fullTag]],
    [200, [fullShop], [{ ...fullTag, slug: null }]],
  ]) {
    await withServer((request, response) => {
      response.statusCode = status;
      response.end(JSON.stringify(request.url.endsWith('/shops') ? { shops } : { tags }));
    }, (origin) => assert.rejects(fetchCatalog(origin), /206|tag|shop/i));
  }
});

test('the catalog comes from the public shop and tag endpoints', async () => {
  const bodies = { '/api/v1/shops': { shops: [fullShop] }, '/api/v1/tags': { tags: [fullTag] } };
  await withServer(
    (request, response) => response.end(JSON.stringify(bodies[request.url])),
    async (origin) => assert.deepEqual(await fetchCatalog(origin), { shops: [fullShop], tags: [fullTag] }),
  );
});

test('a failed or malformed response stops the export instead of writing a short batch', async () => {
  await withServer(
    (_request, response) => {
      response.statusCode = 500;
      response.end('{}');
    },
    (origin) => assert.rejects(fetchCatalog(origin), /answered 500/),
  );
  await withServer(
    (_request, response) => response.end('{}'),
    (origin) => assert.rejects(fetchCatalog(origin), /returned no (shops|tags) list/),
  );
});
