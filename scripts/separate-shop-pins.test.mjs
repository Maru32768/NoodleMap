import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  applySeparationPlan,
  buildSeparationPlan,
  compareAnchorPriority,
  findOverlapGroups,
  formatPlanMarkdown,
  haversineMeters,
  MIN_PIN_SEPARATION_METERS,
  runSeparateShopPins,
  TARGET_PIN_SEPARATION_METERS,
} from './separate-shop-pins.mjs';

const BASE = { lat: 35.6812, lng: 139.7671 };

function makeShop(overrides = {}) {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    name: '麺屋テスト',
    address: '東京都千代田区',
    lat: BASE.lat,
    lng: BASE.lng,
    category: 'ramen',
    tags: [],
    links: [],
    eaten: false,
    favorite: false,
    mealRecordCount: 0,
    ...overrides,
  };
}

test('MIN_PIN_SEPARATION_METERS matches server/src/test/resources/shop-limits.json', () => {
  const limits = JSON.parse(
    readFileSync(new URL('../server/src/test/resources/shop-limits.json', import.meta.url), 'utf8'),
  );
  assert.equal(MIN_PIN_SEPARATION_METERS, limits.minPinSeparationMeters);
});

test('findOverlapGroups groups transitively connected shops within 5m and excludes isolated shops', () => {
  // Chain: A --(3m)--> B --(3m)--> C (A and C are ~6m apart, but transitively linked via B).
  const a = makeShop({ id: '00000000-0000-4000-8000-00000000000a', name: 'A', lat: BASE.lat, lng: BASE.lng });
  const b = makeShop({ id: '00000000-0000-4000-8000-00000000000b', name: 'B', lat: BASE.lat + 0.000027, lng: BASE.lng });
  const c = makeShop({ id: '00000000-0000-4000-8000-00000000000c', name: 'C', lat: BASE.lat + 0.000054, lng: BASE.lng });
  const isolated = makeShop({ id: '00000000-0000-4000-8000-00000000000d', name: '遠方店', lat: BASE.lat + 0.001, lng: BASE.lng });

  const groups = findOverlapGroups([isolated, c, a, b]);
  assert.equal(groups.length, 1);
  assert.deepEqual(
    groups[0].map((s) => s.name),
    ['A', 'B', 'C'],
  );
});

test('compareAnchorPriority prefers open shops, then higher mealRecordCount, then smaller id', () => {
  const openLow = makeShop({ id: '00000000-0000-4000-8000-000000000002', name: '営業･少', mealRecordCount: 1 });
  const openHighA = makeShop({ id: '00000000-0000-4000-8000-000000000001', name: '営業･多A', mealRecordCount: 5 });
  const openHighB = makeShop({ id: '00000000-0000-4000-8000-000000000003', name: '営業･多B', mealRecordCount: 5 });
  const closedMany = makeShop({
    id: '00000000-0000-4000-8000-000000000000',
    name: '閉店･最多',
    closedAt: '2024-01-01',
    mealRecordCount: 99,
  });

  const sorted = [closedMany, openHighB, openLow, openHighA].sort(compareAnchorPriority);
  assert.deepEqual(
    sorted.map((s) => s.name),
    ['営業･多A', '営業･多B', '営業･少', '閉店･最多'],
  );
});

test('buildSeparationPlan is deterministic and separates all pins by at least 6m from all shops and destinations', () => {
  const shops = [
    makeShop({ id: '00000000-0000-4000-8000-000000000003', name: '3号店', mealRecordCount: 0 }),
    makeShop({ id: '00000000-0000-4000-8000-000000000001', name: '1号店', mealRecordCount: 3 }),
    makeShop({ id: '00000000-0000-4000-8000-000000000002', name: '2号店', mealRecordCount: 1 }),
    makeShop({ id: '00000000-0000-4000-8000-000000000004', name: '4号店(閉店)', closedAt: '2023-05-01', mealRecordCount: 10 }),
  ];

  const planA = buildSeparationPlan(shops);
  const planB = buildSeparationPlan([...shops].reverse());
  assert.deepEqual(planA, planB);

  assert.equal(planA.groupCount, 1);
  assert.equal(planA.moveCount, 3);
  assert.equal(planA.groups[0].anchor.name, '1号店');

  const finalCoords = new Map(shops.map((s) => [s.id, { lat: s.lat, lng: s.lng }]));
  for (const move of planA.groups[0].moves) {
    // Every destination is >= 6m from all original coordinates (excluding itself).
    for (const original of shops) {
      if (original.id === move.id) continue;
      const d = haversineMeters(move.after.lat, move.after.lng, original.lat, original.lng);
      assert.ok(d >= TARGET_PIN_SEPARATION_METERS, `expected >= 6m from ${original.name}, got ${d}`);
    }
    finalCoords.set(move.id, move.after);
  }

  // Every pair of final positions is >= 6m apart.
  const entries = [...finalCoords.entries()];
  for (let i = 0; i < entries.length; i += 1) {
    for (let j = i + 1; j < entries.length; j += 1) {
      const d = haversineMeters(entries[i][1].lat, entries[i][1].lng, entries[j][1].lat, entries[j][1].lng);
      assert.ok(d >= TARGET_PIN_SEPARATION_METERS, `expected final pair >= 6m, got ${d}`);
    }
  }

  const md = formatPlanMarkdown(planA);
  assert.match(md, /\| グループ \| 固定する店 \| 動かす店 \| 移動前の座標 \| 移動後の座標 \| 動かす距離 \|/);
  assert.match(md, /1号店/);
  assert.match(md, /4号店\(閉店\)\(閉店\)|4号店/);
});

test('runSeparateShopPins never writes without --apply', async () => {
  const s1 = makeShop({ id: '00000000-0000-4000-8000-000000000001', name: '店A' });
  const s2 = makeShop({ id: '00000000-0000-4000-8000-000000000002', name: '店B' });
  const requests = [];
  const logs = [];

  const result = await runSeparateShopPins({
    origin: 'https://example.test',
    apply: false,
    token: undefined,
    fetchImpl: async (url, init) => {
      requests.push({ url, method: init?.method ?? 'GET' });
      return Response.json({ shops: [s1, s2] });
    },
    log: (line) => logs.push(line),
  });

  assert.equal(result.applied, false);
  assert.equal(result.updated, 0);
  assert.equal(result.plan.groupCount, 1);
  assert.deepEqual(requests, [{ url: 'https://example.test/api/v1/shops', method: 'GET' }]);
  assert.ok(logs.some((line) => line.includes('Dry-run only')));
});

test('applySeparationPlan aborts if a target shop moved since the plan was built, and verifies after apply', async () => {
  const s1 = makeShop({ id: '00000000-0000-4000-8000-000000000001', name: '固定店', mealRecordCount: 2 });
  const s2 = makeShop({ id: '00000000-0000-4000-8000-000000000002', name: '移動店', mealRecordCount: 0 });
  const plan = buildSeparationPlan([s1, s2]);

  // Drift check aborts before any PUT.
  const driftWrites = [];
  await assert.rejects(
    applySeparationPlan(
      {
        listShops: async () => [s1, { ...s2, lat: s2.lat + 0.001 }],
        listTags: async () => [],
        updateShop: async (...args) => driftWrites.push(args),
      },
      plan,
    ),
    /coordinates changed/,
  );
  assert.equal(driftWrites.length, 0);

  // Successful apply updates s2 and passes post-write verification.
  let current = [s1, s2];
  const writes = [];
  const res = await applySeparationPlan(
    {
      listShops: async () => current,
      listTags: async () => [],
      updateShop: async (id, payload) => {
        writes.push({ id, payload });
        current = current.map((s) => (s.id === id ? { ...s, lat: payload.lat, lng: payload.lng } : s));
      },
    },
    plan,
  );
  assert.deepEqual(res, { updated: 1, remainingGroups: 0 });
  assert.equal(writes.length, 1);
  assert.equal(writes[0].id, s2.id);
});
