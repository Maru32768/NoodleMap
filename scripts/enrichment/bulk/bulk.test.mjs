import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateResults } from '../../../.claude/skills/shop-research/scripts/validate-results.mjs';
import { patchShop } from '../../../mcp/src/shop-patch.mjs';
import { batchOf, exportBatch } from '../export-batch.mjs';
import { previewPatches, writePatches } from './apply.mjs';
import { envWithoutSecrets } from './child-env.mjs';
import { latestHeld, renameGroup } from './held-report.mjs';
import { holdReplacements, planRegistration } from './register.mjs';
import { readJsonl } from './run-folder.mjs';
import { childEnvFor, chunkHealth, stripChunkArtifacts } from './run-queue.mjs';
import { splitShops } from './split-chunks.mjs';
import { pickLane } from './weekly-limits.mjs';

const A = '018ff6e8-5291-7a01-9ab8-0000000000aa';
const B = '018ff6e8-5291-7a01-9ab8-0000000000bb';
const C = '018ff6e8-5291-7a01-9ab8-0000000000cc';
const TODAY = '2026-12-17';

const proposal = (field, proposedValue, { shopId = A, reviewReasons = [], note = '' } = {}) => ({
  kind: 'proposal',
  shopId,
  field,
  proposedValue,
  reviewReasons,
  evidence: [{ url: 'https://example.com/', note }],
});
const notice = (noticeKind, shopId = A) => ({ kind: 'notice', shopId, noticeKind, note: '移転先は未定', url: 'https://x.com/a/status/1' });
const plan = (rows, hold) => planRegistration(rows, { hold, today: TODAY });
const heldReasons = (rows, hold) => plan(rows, hold).held.map((h) => h.why);
const weekly = (note = null) => ({ kind: 'weekly', days: [], note });

test('plain values become one patch per shop', () => {
  const { patches, held } = plan([
    proposal('business_hours', weekly()),
    proposal('name_kana', 'らーめん'),
    proposal('tag', 'shoyu-ramen'),
    proposal('link', { type: 'twitter', url: 'https://x.com/a', label: null }),
    proposal('opened_at', '2020-01-01', { shopId: B }),
  ]);
  assert.deepEqual(held, []);
  assert.deepEqual(patches, [
    { shopId: A, businessHours: weekly(), nameKana: 'らーめん', addTagSlugs: ['shoyu-ramen'], addLinks: [{ type: 'twitter', url: 'https://x.com/a' }] },
    { shopId: B, openedAt: '2020-01-01' },
  ]);
});

test('values that need a decision are held', () => {
  assert.deepEqual(heldReasons([proposal('name', '新しい名前')]), ['name_change']);
  assert.deepEqual(heldReasons([proposal('closed_at', '2026-12-01')]), ['closed_at']);
  assert.deepEqual(heldReasons([proposal('name_kana', 'x', { reviewReasons: ['replaces_existing_value'] })]), ['replaces_existing_value']);
  assert.deepEqual(heldReasons([proposal('business_hours', weekly('水曜は要確認'))]), ['uncertain_hours']);
  assert.deepEqual(heldReasons([proposal('temporary_closure', { startsOn: '2026-12-30', reopensOn: null })]), ['open_ended_closure']);
});

test('irregular hours need a source that says so', () => {
  const irregular = { kind: 'irregular', days: [], note: null };
  assert.deepEqual(heldReasons([proposal('business_hours', irregular)]), ['uncertain_hours']);
  assert.deepEqual(heldReasons([proposal('business_hours', irregular, { note: '不定休と記載' })]), []);
});

test('a notice about the identity of a shop holds all its values and no other shop', () => {
  for (const kind of ['address_differs', 'multiple_candidates', 'suspected_injection', 'possibly_closed', 'closed_without_date']) {
    const { patches, held } = plan([notice(kind), proposal('tag', 'shio-ramen'), proposal('tag', 'shio-ramen', { shopId: B })]);
    assert.deepEqual(held.map((h) => [h.shopId, h.field, h.why]), [[A, 'tag', kind], [A, 'notice', kind]]);
    assert.deepEqual(patches.map((p) => p.shopId), [B]);
  }
});

test('a move is written only when the shop announced it', () => {
  const closure = proposal('temporary_closure', { startsOn: '2026-12-28', reopensOn: null });
  assert.deepEqual(plan([notice('possibly_relocated'), closure]), {
    held: [],
    patches: [{ shopId: A, temporaryClosure: { startsOn: '2026-12-28' }, publicNote: '移転先は未定(2026-12-17時点)。告知: https://x.com/a/status/1' }],
  });
  const rumour = plan([notice('possibly_relocated'), proposal('tag', 'shio-ramen')]);
  assert.deepEqual(rumour.patches, []);
  assert.deepEqual(rumour.held.map((h) => [h.field, h.why]), [
    ['tag', 'possibly_relocated'],
    ['notice', 'possibly_relocated'],
  ]);
});

test('a notice without any proposal still reaches the user', () => {
  assert.deepEqual(plan([notice('closed_without_date')]).held.map((h) => [h.field, h.value]), [['notice', '移転先は未定']]);
});

test('the reading of a name that is not settled is held with it', () => {
  const rows = (name) => [proposal('name', name), proposal('name_kana', 'x')];
  const reasons = (name) => planRegistration(rows(name), { names: new Map([[A, 'ちばき屋']]), today: TODAY }).held.map((h) => h.field);
  assert.deepEqual(reasons('ちばき屋 葛西店'), ['name', 'name_kana']);
  assert.deepEqual(reasons('ちばき 屋'), ['name']);
});

test('a closure that has ended is dropped', () => {
  assert.deepEqual(plan([proposal('temporary_closure', { startsOn: '2026-12-10', reopensOn: TODAY })]), { patches: [], held: [] });
});

test('what the reviewer listed is held', () => {
  const rows = [
    proposal('name_kana', 'x'),
    proposal('business_hours', weekly()),
    proposal('link', { type: 'other', url: 'https://example.com/a' }),
    proposal('tag', 't'),
  ];
  assert.deepEqual(heldReasons(rows, { kana: [A.slice(0, -1)], urls: ['https://example.com/a'] }), ['uncertain_reading', 'operator_hold']);
  assert.deepEqual(heldReasons(rows, { hours: [A] }), ['uncertain_hours']);
  assert.deepEqual(heldReasons(rows, { shops: [A] }), Array(4).fill('operator_hold'));
  assert.deepEqual(heldReasons(rows, { kana: [''] }), []);
});

const shop = (id, extra = {}) => ({ id, name: '麺屋', lat: 35, lng: 139, address: '東京都', category: 'ramen', tags: [], links: [], ...extra });

const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const open = (opensAt, checkedOn) => ({ kind: 'weekly', days: DAYS.map((day) => ({ day, periods: [{ opensAt, closesAt: '15:00' }] })), checkedOn });

test('a value that would replace one in production is held, with both values', () => {
  const current = { businessHours: open('11:00', '2026-11-01'), temporaryClosure: { startsOn: '2026-12-01' }, publicNote: 'おすすめは塩' };
  const catalog = { shops: [shop(A, current)], tags: [] };
  const patch = { shopId: A, businessHours: open('10:00', TODAY), temporaryClosure: { startsOn: '2026-12-28' }, publicNote: '移転予定(2026-12-17時点)', openedAt: '2020-01-01' };
  const { patches, held } = holdReplacements({ patches: [patch], held: [] }, catalog, TODAY);
  assert.deepEqual(patches, [{ shopId: A, openedAt: '2020-01-01' }]);
  assert.deepEqual(held.map((h) => [h.field, h.why]), [
    ['temporary_closure', 'replaces_existing_value'],
    ['business_hours', 'replaces_existing_value'],
    ['notice', 'replaces_existing_value'],
  ]);
  assert.deepEqual(held[1].current, current.businessHours);
});

test('confirming the same week, replacing an ended closure, and registering again are not held', () => {
  const current = { businessHours: open('11:00', '2026-11-01'), temporaryClosure: { startsOn: '2026-11-01', reopensOn: '2026-11-03' }, publicNote: '移転予定(2026-12-16時点)' };
  const patch = { shopId: A, businessHours: open('11:00', TODAY), temporaryClosure: { startsOn: '2026-12-28' }, publicNote: '移転予定(2026-12-17時点)' };
  const { patches, held } = holdReplacements({ patches: [patch], held: [] }, { shops: [shop(A, current)], tags: [] }, TODAY);
  assert.deepEqual(held, []);
  assert.deepEqual(patches, [{ shopId: A, businessHours: patch.businessHours, temporaryClosure: patch.temporaryClosure }]);
});

test('a replacement verified in API display order stays a no-op on the next run', async () => {
  const x = { type: 'twitter', url: 'https://x.com/noodles' };
  const review = { type: 'tabelog', url: 'https://tabelog.com/tokyo/A1319/A131905/13000001/' };
  const patches = [{ shopId: A, replaceLinks: [review, x] }];
  let current = shop(A);
  let writes = 0;
  const api = {
    listShops: async () => [current],
    listTags: async () => [],
    updateShop: async (id, { links }) => {
      writes++;
      const ordered = links.toSorted((a, b) => Number(a.type === 'tabelog') - Number(b.type === 'tabelog'));
      current = shop(id, { links: ordered });
    },
  };
  const run = () => writePatches(api, patches, async () => ({ shops: [current], tags: [] }));
  const ok = { failed: [], mismatched: [], changedElsewhere: [] };
  assert.deepEqual(await run(), { ...ok, changed: { links: 1 } });
  assert.deepEqual(current.links, [x, review]);
  assert.deepEqual(await run(), { ...ok, changed: {} });
  assert.equal(writes, 1);
});

test('writing reports patches that failed, did not arrive, or met another edit', async () => {
  const state = new Map([A, B, C].map((id) => [id, shop(id)]));
  const shops = () => [...state.values()];
  const api = {
    listShops: async () => shops(),
    listTags: async () => [],
    updateShop: async (id, { tagIds: _, ...payload }) => {
      if (id === A) state.set(A, { ...state.get(A), ...payload });
      state.set(C, shop(C, { name: '別の編集' }));
    },
  };
  const gone = '018ff6e8-5291-7a01-9ab8-0000000000dd';
  const patches = [{ shopId: A, openedAt: '2020-01-01' }, { shopId: B, openedAt: '2020-01-01' }, { shopId: gone, name: 'x' }];
  const result = await writePatches(api, patches, async () => ({ shops: shops(), tags: [] }));
  assert.deepEqual(result.failed.map((f) => f.shopId), [gone]);
  assert.deepEqual(result.mismatched.map((m) => m.shopId), [B]);
  assert.deepEqual(result.changedElsewhere, [C]);
});

test('preview and writing both reject an incomplete production read before replacing tags or links', async () => {
  const patch = { shopId: A, openedAt: '2020-01-01', addLinks: [{ type: 'official', url: 'https://example.test/' }] };
  for (const partial of [{ tags: null }, { links: undefined }, { tags: [{}] }, { links: [{ type: 'official' }] }]) {
    const catalog = { shops: [shop(A, partial)], tags: [] };
    const [preview] = previewPatches(catalog, [patch]);
    assert.match(preview.error, /incomplete shop/i);
    let puts = 0;
    const result = await writePatches({
      listShops: async () => catalog.shops, listTags: async () => [],
      updateShop: async () => { puts++; },
    }, [patch], async () => catalog);
    assert.equal(puts, 0);
    assert.deepEqual(result.failed, [{ shopId: A, error: preview.error }]);
  }
});

test('invalid or repeated shop targets fail the whole batch before any write', async () => {
  const patch = { shopId: A, openedAt: '2020-01-01' };
  const catalog = { shops: [shop(A), shop(B)], tags: [] };
  const calls = [];
  const api = {
    listShops: async () => catalog.shops,
    listTags: async () => [],
    updateShop: async (id) => { calls.push(id); },
  };
  for (const bad of [patch, { ...patch, shopId: A.toUpperCase() }, { shopId: 'a-b-c-d-e' }, {}, null]) {
    const batch = [patch, { ...patch, shopId: B }, bad];
    assert.throws(() => previewPatches(catalog, batch), /one patch per shop|invalid shop id/i);
    await assert.rejects(writePatches(api, batch, async () => catalog), /one patch per shop|invalid shop id/i);
    assert.deepEqual(calls, []);
  }
});

test('a mixed-case shop ID resolves identically for preview, write and post-write verification', async () => {
  let current = shop(A);
  const catalog = () => ({ shops: [current], tags: [] });
  const patch = { shopId: A.toUpperCase(), openedAt: '2020-01-01' };
  assert.equal(previewPatches(catalog(), [patch])[0].error, null);
  const result = await writePatches({
    listShops: async () => [current],
    listTags: async () => [],
    updateShop: async (id, { openedAt }) => {
      assert.equal(id, A);
      current = shop(A, { openedAt });
    },
  }, [patch], async () => catalog());
  assert.deepEqual(result, { failed: [], changedElsewhere: [], mismatched: [], changed: { openedAt: 1 } });
});

test('post-write verification detects disappeared and new shops while ignoring ID casing', async () => {
  const before = { shops: [shop(A), shop(B)], tags: [] };
  const after = { shops: [shop(C), shop(B.toUpperCase())], tags: [] };
  const reads = [before, after];
  const result = await writePatches({}, [], async () => reads.shift());
  assert.deepEqual(result.changedElsewhere.sort(), [A, C]);
});

test('duplicate IDs cannot select different shops in the preview and in the actual PUT', async () => {
  const patch = { shopId: A, openedAt: '2020-01-01' };
  for (const otherId of [A, A.toUpperCase()]) {
    const catalog = { shops: [shop(A), shop(otherId, { name: 'other' })], tags: [] };
    assert.throws(() => previewPatches(catalog, [patch]), /duplicate shop id/i);
    let writes = 0;
    await assert.rejects(patchShop({
      listShops: async () => catalog.shops,
      listTags: async () => [],
      updateShop: async () => { writes++; },
    }, patch), /duplicate shop id/i);
    assert.equal(writes, 0);
  }
});

test('a preview refuses to replace a value without allowOverwrite', () => {
  const catalog = { shops: [shop(A)], tags: [] };
  assert.match(previewPatches(catalog, [{ shopId: A, name: '新' }])[0].error, /allowOverwrite/);
  assert.equal(previewPatches(catalog, [{ shopId: A, name: '新', allowOverwrite: true }])[0].changes[0].after, '新');
});

test('preview and execution report identical ordered changes from the same catalog', async () => {
  const catalog = { shops: [shop(A, { openedAt: '2021-01-01', closedAt: '2026-12-10' })], tags: [] };
  const patch = { shopId: A, nameKana: 'メンヤ', closedAt: '2026-11-11', businessHours: open('10:00', TODAY) };
  const [preview] = previewPatches(catalog, [patch]);
  const writes = [];
  const result = await patchShop({
    listShops: async () => catalog.shops,
    listTags: async () => catalog.tags,
    updateShop: async (id, payload) => writes.push({ id, payload }),
  }, patch);
  assert.equal(preview.error, null);
  assert.deepEqual(result.changes, preview.changes);
  assert.deepEqual(preview.changes.map((change) => change.field), ['nameKana', 'closedAt', 'businessHours']);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].payload.openedAt, '2021-01-01');
  assert.equal(writes[0].payload.nameKana, 'めんや');
});

test('inspecting replacements keeps overwrite permission out of a later write against fresh values', async () => {
  const patch = Object.freeze({ shopId: A, nameKana: 'めんや', openedAt: '2021-01-01' });
  const catalog = { shops: [shop(A, { nameKana: 'めん' })], tags: [] };
  const [preview] = previewPatches(catalog, [patch], { inspectReplacements: true });
  assert.equal(preview.patch, patch);
  assert.deepEqual(preview.changes.map((c) => c.field), ['nameKana', 'openedAt']);
  assert.match(previewPatches(catalog, [{ ...patch, inspectReplacements: true }])[0].error, /allowOverwrite/);
  const { patches, held } = holdReplacements({ patches: [patch], held: [] }, catalog, TODAY);
  assert.deepEqual(held.map((h) => h.field), ['name_kana']);
  assert.deepEqual(patches, [{ shopId: A, openedAt: '2021-01-01' }]);
  assert.equal('allowOverwrite' in patch, false);

  const latest = { shops: [shop(A, { openedAt: '2020-01-01' })], tags: [] };
  let puts = 0;
  const result = await writePatches({
    listShops: async () => latest.shops,
    listTags: async () => latest.tags,
    updateShop: async () => { puts++; },
  }, patches, async () => latest);
  assert.equal(puts, 0);
  assert.deepEqual(result.failed, [{ shopId: A, error: 'Refusing to overwrite existing openedAt without allowOverwrite=true' }]);
});

test('an existing closure may be replaced on its reopening day but not before or without a date', () => {
  const patch = { shopId: A, temporaryClosure: { startsOn: '2026-12-28' } };
  for (const [reopensOn, allowed] of [[null, false], [undefined, false], ['2026-12-18', false], [TODAY, true], ['2026-12-16', true]]) {
    const catalog = { shops: [shop(A, { temporaryClosure: { startsOn: '2026-12-01', reopensOn } })], tags: [] };
    const result = holdReplacements({ patches: [patch], held: [] }, catalog, TODAY);
    assert.deepEqual(result.patches, allowed ? [patch] : []);
    assert.deepEqual(result.held.map((h) => h.field), allowed ? [] : ['temporary_closure']);
  }
});

test('chunks keep the open shops that were asked for', () => {
  const shops = [shop(A), shop(B), shop(C, { closedAt: TODAY })];
  const byIds = splitShops(shops, { ids: [A, B, C], size: 1, today: TODAY });
  assert.deepEqual(byIds.map((chunk) => chunk.length), [1, 1]);
  assert.deepEqual(byIds.flat().sort(), [A, B]);
  const open = [A, B].filter((id) => batchOf(id) === batchOf(A));
  assert.deepEqual(splitShops(shops, { batches: new Set([batchOf(A)]), size: 20, today: TODAY }), [open]);
});

test('a chunk with few results is unhealthy, and its unfinished shops are listed again', () => {
  const ids = ['a', 'b', 'c', 'd', 'e'];
  const check = (shopId, outcome = 'found') => ({ kind: 'check', shopId, outcome });
  assert.deepEqual(chunkHealth(ids, [check('a'), check('b'), check('c'), check('d', 'error')]), { researched: 4, recheck: ['d', 'e'], healthy: true });
  assert.equal(chunkHealth(ids, [check('a'), check('b'), check('c')]).healthy, false);
  assert.equal(chunkHealth(ids, ids.map((id, i) => check(id, i < 3 ? 'error' : 'found'))).healthy, false);
});

test('a plan is used while it has room, and not when its limit cannot be read', () => {
  assert.equal(pickLane({ claude: 30, codex: 10 }, 60), 'codex');
  assert.equal(pickLane({ claude: 30, codex: null }, 60), 'claude');
  assert.equal(pickLane({ claude: 61, codex: null }, 60), null);
});

test('the process that reads the web gets no keys', () => {
  const env = { PATH: '/bin', BRAVE_SEARCH_API_KEY: 'k', BEARER_TOKEN: 'k', NOODLEMAP_API_TOKEN: 'k', ANTHROPIC_API_KEY: 'k' };
  assert.deepEqual(envWithoutSecrets(env), { PATH: '/bin' });
});

test('renames are grouped by what happens to the current name', () => {
  assert.equal(renameGroup('麺屋　一燈', '麺屋一燈'), 'spelling');
  assert.equal(renameGroup('ちばき屋', 'ちばき屋 葛西店'), 'longer');
  assert.equal(renameGroup('うどん 慎（しん）', 'うどん慎'), 'shorter');
  assert.equal(renameGroup('煮干らーめん 田中にぼる', '煮干しらーめん 田中にぼる'), 'other');
});

test('a shop researched twice is reported with its latest value', () => {
  const row = (field, value) => ({ shopId: A, field, value });
  assert.deepEqual(
    latestHeld([row('name', '旧'), row('tag', 'x'), row('tag', 'y'), row('name', '新')]).map((h) => h.value),
    ['新', 'x', 'y'],
  );
});

test('holdReplacements keeps only an identical value or a same-schedule business hours confirmation that advances checkedOn', () => {
  const baseHours = { kind: 'weekly', days: open('11:00', '2026-11-01').days, note: 'LO14:30', checkedOn: '2026-11-01' };
  const catalog = { shops: [shop(A, { businessHours: baseHours })], tags: [] };

  for (const sameOrNewer of [baseHours, { ...baseHours, checkedOn: TODAY }]) {
    const patch = { shopId: A, businessHours: sameOrNewer };
    assert.deepEqual(holdReplacements({ patches: [patch], held: [] }, catalog, TODAY), { patches: [patch], held: [] });
  }

  for (const candidate of [
    { ...baseHours, note: '別メモ', checkedOn: TODAY },
    { kind: 'weekly', days: baseHours.days, checkedOn: TODAY },
    { ...baseHours, checkedOn: '2026-10-31' },
    { kind: 'weekly', days: baseHours.days, note: baseHours.note },
  ]) {
    const result = holdReplacements({ patches: [{ shopId: A, businessHours: candidate }], held: [] }, catalog, TODAY);
    assert.deepEqual(result.patches, []);
    assert.deepEqual(result.held.map((h) => [h.field, h.why, h.current]), [['business_hours', 'replaces_existing_value', baseHours]]);
  }
});

test('holdReplacements throws when previewPatches reports an error', () => {
  const existing = shop(A, { businessHours: open('11:00', '2026-11-01') });
  assert.throws(
    () => holdReplacements({ patches: [{ shopId: A, addTagSlugs: ['missing-tag'] }], held: [] }, { shops: [existing], tags: [] }, TODAY),
    /Unknown tag/,
  );
  assert.throws(
    () => holdReplacements({ patches: [{ shopId: B, openedAt: '2026-01-01' }], held: [] }, { shops: [existing], tags: [] }, TODAY),
    /not in production/,
  );
});

test('planRegistration holds unknown noticeKind and unknown reviewReasons fail-closed', () => {
  const unknownNotice = plan([notice('future_notice_kind'), proposal('tag', 'shio-ramen')]);
  assert.deepEqual(unknownNotice.patches, []);
  assert.deepEqual(unknownNotice.held.map((h) => [h.field, h.why]), [
    ['tag', 'future_notice_kind'],
    ['notice', 'future_notice_kind'],
  ]);

  const unknownReason = plan([proposal('tag', 'shio-ramen', { reviewReasons: ['future_reason'] })]);
  assert.deepEqual(unknownReason.patches, []);
  assert.deepEqual(unknownReason.held.map((h) => [h.field, h.why]), [['tag', 'future_reason']]);
});

test('validateResults output feeds directly into planRegistration and holdReplacements', () => {
  const existing = shop(A, { businessHours: open('11:00', '2026-11-01') });
  const shoyuTag = { id: 'tag-shoyu', slug: 'shoyu', label: '醤油', category: 'ramen', sortOrder: 0 };
  const batch = exportBatch({ shops: [existing], tags: [shoyuTag] }, {
    runId: 'bulk-pipeline',
    fields: ['business_hours', 'tag'],
  });
  const rawResult = JSON.stringify({
    shopId: A,
    checks: { business_hours: 'found', tag: 'found' },
    proposals: [
      {
        field: 'business_hours',
        value: { kind: 'weekly', days: open('11:00', TODAY).days, note: null },
        evidence: [{ url: 'https://shop.example/hours', sourceKind: 'official_site', observedAt: TODAY, note: '公式サイト確認' }],
      },
      {
        field: 'tag',
        value: 'shoyu',
        evidence: [{ url: 'https://shop.example/menu', sourceKind: 'official_site', observedAt: TODAY, note: '醤油あり' }],
      },
    ],
    notices: [],
    tagCandidates: [],
  });
  const { accepted, rejected } = validateResults({ batch, readResult: () => rawResult, today: TODAY });
  assert.deepEqual(rejected, []);
  const planned = planRegistration(accepted, { names: new Map([[A, existing.name]]), today: TODAY });
  const applied = holdReplacements(planned, { shops: [existing], tags: [shoyuTag] }, TODAY);
  assert.deepEqual(applied.held, []);
  assert.equal(applied.patches.length, 1);
  assert.equal(applied.patches[0].businessHours.checkedOn, TODAY);
  assert.deepEqual(applied.patches[0].addTagSlugs, ['shoyu']);
});

test('stripChunkArtifacts trims valid batch.json, removes x-profiles, and handles corrupt batch.json per mode', () => {
  const dir = mkdtempSync(join(tmpdir(), 'noodlemap-strip-'));
  try {
    mkdirSync(join(dir, 'x-profiles'));
    writeFileSync(join(dir, 'x-profiles', `${A}.json`), '{}');
    writeFileSync(join(dir, 'batch.json'), JSON.stringify({ shops: [{ id: A, name: '麺屋', address: '秘密候補' }] }));
    stripChunkArtifacts(dir);
    assert.equal(existsSync(join(dir, 'x-profiles')), false);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'batch.json'), 'utf8')), { shops: [{ id: A, name: '麺屋' }] });

    writeFileSync(join(dir, 'batch.json'), '{not-json');
    assert.throws(() => stripChunkArtifacts(dir));
    assert.equal(existsSync(join(dir, 'batch.json')), true);

    stripChunkArtifacts(dir, { onCorruptBatch: 'remove' });
    assert.equal(existsSync(join(dir, 'batch.json')), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('readJsonl throws when a required file is missing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'noodlemap-jsonl-'));
  try {
    const missing = join(dir, 'accepted.jsonl');
    assert.deepEqual(readJsonl(missing), []);
    assert.throws(() => readJsonl(missing, { required: true }), /Missing/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('childEnvFor isolates per-step API keys and strips unrelated secrets', () => {
  const env = {
    PATH: '/bin',
    BRAVE_SEARCH_API_KEY: 'brave',
    BEARER_TOKEN: 'x-token',
    NOODLEMAP_API_TOKEN: 'nm_secret',
    ANTHROPIC_API_KEY: 'anthropic',
    OPENAI_API_KEY: 'openai',
    NPM_TOKEN: 'npm',
  };
  assert.deepEqual(childEnvFor('export-batch', env), { PATH: '/bin' });
  assert.deepEqual(childEnvFor('validate-results', env), { PATH: '/bin' });
  assert.deepEqual(childEnvFor('search-candidates', env), { PATH: '/bin', BRAVE_SEARCH_API_KEY: 'brave' });
  assert.deepEqual(childEnvFor('fetch-x-profiles', env), { PATH: '/bin', BEARER_TOKEN: 'x-token' });
});
