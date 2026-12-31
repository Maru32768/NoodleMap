import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  applySeparationPlan,
  buildSeparationPlan,
  compareAnchorPriority,
  findNearestClearCoordinate,
  findOverlapGroups,
  formatPlanMarkdown,
  haversineMeters,
  MIN_PIN_SEPARATION_METERS,
  runSeparateShopPins,
  TARGET_PIN_SEPARATION_METERS,
} from './separate-shop-pins.mjs';

const BASE = { lat: 35.6812, lng: 139.7671 };
const ORIGIN = 'https://example.test';
const TODAY = '2026-12-31';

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

test('the pin distances match server/src/test/resources/shop-limits.json', () => {
  const limits = JSON.parse(
    readFileSync(new URL('../server/src/test/resources/shop-limits.json', import.meta.url), 'utf8'),
  );
  assert.equal(MIN_PIN_SEPARATION_METERS, limits.minPinSeparationMeters);
  assert.equal(TARGET_PIN_SEPARATION_METERS, limits.pinShiftDistanceMeters);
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

  const sorted = [closedMany, openHighB, openLow, openHighA].sort((a, b) => compareAnchorPriority(a, b, TODAY));
  assert.deepEqual(
    sorted.map((s) => s.name),
    ['営業･多A', '営業･多B', '営業･少', '閉店･最多'],
  );
});

test('compareAnchorPriority treats a shop closing later, or today, by the date', () => {
  const open = makeShop({ id: '00000000-0000-4000-8000-000000000001', name: '営業中', mealRecordCount: 0 });
  const closingLater = makeShop({
    id: '00000000-0000-4000-8000-000000000002',
    name: '閉店予定',
    closedAt: '2099-01-01',
    mealRecordCount: 2,
  });
  const closedToday = makeShop({ ...closingLater, name: '今日閉店', closedAt: TODAY });

  assert.ok(compareAnchorPriority(closingLater, open, TODAY) < 0);
  assert.ok(compareAnchorPriority(closedToday, open, TODAY) > 0);
});

test('buildSeparationPlan is deterministic and separates all pins by at least 6m from all shops and destinations', () => {
  const shops = [
    makeShop({ id: '00000000-0000-4000-8000-000000000003', name: '3号店', mealRecordCount: 0 }),
    makeShop({ id: '00000000-0000-4000-8000-000000000001', name: '1号店', mealRecordCount: 3 }),
    makeShop({ id: '00000000-0000-4000-8000-000000000002', name: '2号店', mealRecordCount: 1 }),
    makeShop({ id: '00000000-0000-4000-8000-000000000004', name: '4号店', closedAt: '2023-05-01', mealRecordCount: 10 }),
  ];

  const planA = buildSeparationPlan(shops, { today: TODAY });
  const planB = buildSeparationPlan([...shops].reverse(), { today: TODAY });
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
  assert.match(md, /\| 4号店\(閉店\) \|/);
  assert.doesNotMatch(md, /[123]号店\(閉店\)/);
});

test('buildSeparationPlan does not depend on the order of the shops when spots tie', () => {
  const shops = [
    makeShop({ id: '00000000-0000-4000-8000-00000000000a', name: 'A', lat: 35.681201, lng: 139.767144, mealRecordCount: 2 }),
    makeShop({ id: '00000000-0000-4000-8000-00000000000b', name: 'B', lat: 35.681199, lng: 139.767056, mealRecordCount: 0 }),
    makeShop({ id: '00000000-0000-4000-8000-00000000000c', name: 'C', lat: 35.6812, lng: 139.7671, mealRecordCount: 1 }),
  ];

  assert.deepEqual(
    buildSeparationPlan(shops, { today: TODAY }),
    buildSeparationPlan([...shops].reverse(), { today: TODAY }),
  );
});

test('findNearestClearCoordinate finds the sliver between three shops instead of going around them', () => {
  const point = { lat: 35.6812, lng: 139.7671 };
  const obstacles = [
    { lat: 35.681256, lng: 139.76714 },
    { lat: 35.681162, lng: 139.767128 },
    { lat: 35.681218, lng: 139.767034 },
  ];

  const found = findNearestClearCoordinate(point, obstacles);

  assert.ok(found.dist < 2, `moved ${found.dist}m`);
  for (const obstacle of obstacles) {
    const d = haversineMeters(found.lat, found.lng, obstacle.lat, obstacle.lng);
    assert.ok(d >= TARGET_PIN_SEPARATION_METERS, `${d}m from a shop`);
  }
});

test('runSeparateShopPins never writes without --apply', async () => {
  const s1 = makeShop({ id: '00000000-0000-4000-8000-000000000001', name: '店A' });
  const s2 = makeShop({ id: '00000000-0000-4000-8000-000000000002', name: '店B' });
  const requests = [];
  const logs = [];

  const result = await runSeparateShopPins({
    origin: ORIGIN,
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

function fakeApi(initial, { onUpdate } = {}) {
  const state = { shops: initial, writes: [] };
  return {
    state,
    listShops: async () => state.shops,
    listTags: async () => [],
    updateShop: async (id, payload) => {
      state.writes.push({ id, payload });
      state.shops = state.shops.map((shop) => (shop.id === id ? { ...shop, ...payload } : shop));
      onUpdate?.(state);
    },
  };
}

const anchorShop = makeShop({ id: '00000000-0000-4000-8000-000000000001', name: '固定店', mealRecordCount: 2 });
const moverShop = makeShop({ id: '00000000-0000-4000-8000-000000000002', name: '移動店', mealRecordCount: 0 });

test('applySeparationPlan moves the planned shops and verifies none are left too close', async () => {
  const plan = buildSeparationPlan([anchorShop, moverShop], { origin: ORIGIN, today: TODAY });
  const api = fakeApi([anchorShop, moverShop]);

  const result = await applySeparationPlan(api, plan, { origin: ORIGIN });

  assert.deepEqual(result, { updated: 1, remainingGroups: 0 });
  assert.deepEqual(
    api.state.writes.map((write) => write.id),
    [moverShop.id],
  );
});

test('applySeparationPlan writes nothing when a planned shop has moved since the plan', async () => {
  const plan = buildSeparationPlan([anchorShop, moverShop], { origin: ORIGIN, today: TODAY });
  const api = fakeApi([anchorShop, { ...moverShop, lat: moverShop.lat + 0.001 }]);

  await assert.rejects(applySeparationPlan(api, plan, { origin: ORIGIN }), /coordinates changed/);
  assert.equal(api.state.writes.length, 0);
});

test('applySeparationPlan writes nothing for a plan built against another origin or other distances', async () => {
  const plan = buildSeparationPlan([anchorShop, moverShop], { origin: 'https://staging.example.test', today: TODAY });
  const api = fakeApi([anchorShop, moverShop]);

  await assert.rejects(applySeparationPlan(api, plan, { origin: ORIGIN }), /built for https:\/\/staging\.example\.test/);
  await assert.rejects(
    applySeparationPlan(api, { ...plan, origin: ORIGIN, minDistanceMeters: 1 }, { origin: ORIGIN }),
    /1m\/6m apart/,
  );
  assert.equal(api.state.writes.length, 0);
});

test('applySeparationPlan writes nothing when a destination in the plan is not clear', async () => {
  const plan = buildSeparationPlan([anchorShop, moverShop], { origin: ORIGIN, today: TODAY });
  plan.groups[0].moves[0].after = { lat: anchorShop.lat + 0.00001, lng: anchorShop.lng };
  const api = fakeApi([anchorShop, moverShop]);

  await assert.rejects(applySeparationPlan(api, plan, { origin: ORIGIN }), /destination is within 6m of 固定店/);
  assert.equal(api.state.writes.length, 0);
});

test('applySeparationPlan stops instead of overwriting a shop edited while it runs', async () => {
  const third = makeShop({ id: '00000000-0000-4000-8000-000000000003', name: '後で編集される店', mealRecordCount: 0 });
  const plan = buildSeparationPlan([anchorShop, moverShop, third], { origin: ORIGIN, today: TODAY });
  const api = fakeApi([anchorShop, moverShop, third], {
    onUpdate: (state) => {
      state.shops = state.shops.map((shop) => (shop.id === third.id ? { ...shop, name: 'edited', lat: 36 } : shop));
    },
  });

  await assert.rejects(applySeparationPlan(api, plan, { origin: ORIGIN }), /Stopped after 1 of 2 updates/);

  assert.equal(api.state.writes.length, 1);
  assert.deepEqual(
    api.state.shops.find((shop) => shop.id === third.id),
    { ...third, name: 'edited', lat: 36 },
  );
});

test('applySeparationPlan skips the moves an earlier run already wrote', async () => {
  const third = makeShop({ id: '00000000-0000-4000-8000-000000000003', name: '3号店', mealRecordCount: 0 });
  const plan = buildSeparationPlan([anchorShop, moverShop, third], { origin: ORIGIN, today: TODAY });
  const [first] = plan.groups[0].moves;
  const api = fakeApi(
    [anchorShop, moverShop, third].map((shop) => (shop.id === first.id ? { ...shop, ...first.after } : shop)),
  );

  const result = await applySeparationPlan(api, plan, { origin: ORIGIN });

  assert.deepEqual(result, { updated: 1, remainingGroups: 0 });
  assert.notEqual(api.state.writes[0].id, first.id);
});
