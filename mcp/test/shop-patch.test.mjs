import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildAddShopPayload, buildPatchShopPayload, filterShops, normalizeLinks, normalizeNameKana } from '../src/shop-patch.mjs';

const tags = [
  { id: 't-tonkotsu', slug: 'tonkotsu-ramen', label: '豚骨', category: 'ramen' },
  { id: 't-sanuki', slug: 'sanuki-udon', label: '讃岐', category: 'udon' },
  { id: 't-morning', slug: 'morning-service', label: '朝営業', category: null },
];

const baseShop = {
  id: '90475e3c-e722-06c1-83a4-39c190d05518',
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
  wishLevel: 'high',
  publicNote: '既存メモ',
  tags: [tags[0]],
  links: [{ type: 'official', url: 'https://shop.example/' }],
};

test('normalizeNameKana converts katakana to hiragana and rejects non-kana', () => {
  assert.equal(normalizeNameKana('トンコツ ソウショウ'), 'とんこつ そうしょう');
  assert.throws(() => normalizeNameKana('豚骨蒼翔'), /hiragana/);
  assert.throws(() => normalizeNameKana('あ\u200bい'), /control/);
});

test('normalizeLinks canonicalizes URLs, deduplicates SNS case-insensitively, and preserves path case on official URLs', () => {
  assert.deepEqual(
    normalizeLinks([
      { type: 'twitter', url: 'https://twitter.com/@patapataramen?s=20' },
      { type: 'twitter', url: 'https://x.com/PatapataRamen' },
      { type: 'tabelog', url: 'https://s.tabelog.com/tokyo/A1319/A131905/13000001/' },
      { type: 'official', url: 'https://shop.example/A' },
      { type: 'official', url: 'https://shop.example/a' },
    ]),
    [
      { type: 'twitter', url: 'https://x.com/patapataramen' },
      { type: 'tabelog', url: 'https://tabelog.com/tokyo/A1319/A131905/13000001/' },
      { type: 'official', url: 'https://shop.example/A' },
      { type: 'official', url: 'https://shop.example/a' },
    ],
  );
  assert.throws(() => normalizeLinks([{ type: 'twitter', url: 'https://x.com/a/status/123' }]), /Invalid URL/);
  assert.throws(() => normalizeLinks([{ type: 'official', url: 'https://tabelog.com/tokyo/A1319/A131905/13000001/' }]), /Invalid URL/);
});

test('patch_shop overwrites placeholder closedAt by default while preserving omitted fields', () => {
  const { payload, changes } = buildPatchShopPayload(
    baseShop,
    {
      nameKana: 'とんこつそうしょう',
      closedAt: '2024-06-30',
      addLinks: [{ type: 'twitter', url: 'https://twitter.com/patapataramen' }],
      addTagSlugs: ['morning-service'],
    },
    tags,
  );
  assert.equal(payload.closedAt, '2024-06-30');
  assert.equal(payload.nameKana, 'とんこつそうしょう');
  assert.equal(payload.lat, baseShop.lat);
  assert.equal(payload.lng, baseShop.lng);
  assert.equal(payload.googlePlaceId, undefined);
  assert.equal(payload.wishLevel, undefined);
  assert.equal(payload.publicNote, undefined);
  assert.deepEqual(payload.tagIds, ['t-tonkotsu', 't-morning']);
  assert.deepEqual(payload.links, [
    { type: 'official', url: 'https://shop.example/' },
    { type: 'twitter', url: 'https://x.com/patapataramen' },
  ]);
  assert.deepEqual(changes.map((c) => c.field), ['nameKana', 'closedAt', 'tags', 'links']);
});

test('patch_shop deduplicates addLinks against unnormalized existing links, supports multiline 500-char hours notes, and skips unrelated date checks', () => {
  const legacyShop = {
    ...baseShop,
    openedAt: '2026-10-01',
    closedAt: '2026-09-22',
    links: [
      { type: 'twitter', url: 'https://twitter.com/PatapataRamen' },
      { type: 'official', url: 'https://shop.example' },
    ],
  };
  const { payload, changes } = buildPatchShopPayload(
    legacyShop,
    {
      nameKana: 'とんこつそうしょう',
      businessHours: {
        kind: 'irregular',
        days: [],
        note: `1行目\n${'あ'.repeat(300)}`,
        checkedOn: '2026-12-14',
      },
      addLinks: [
        { type: 'twitter', url: 'https://x.com/patapataramen' },
        { type: 'official', url: 'https://shop.example/' },
      ],
    },
    tags,
  );
  assert.equal(payload.links, undefined);
  assert.equal(payload.businessHours.note.length, 304);
  assert.deepEqual(changes.map((c) => c.field), ['nameKana', 'businessHours']);
});

test('patch_shop refuses to overwrite populated fields or clear closedAt without allowOverwrite', () => {
  assert.throws(
    () => buildPatchShopPayload(baseShop, { name: '別名' }, tags),
    /Refusing to overwrite existing name/,
  );
  assert.throws(
    () => buildPatchShopPayload(baseShop, { publicNote: '別メモ' }, tags),
    /Refusing to overwrite existing publicNote/,
  );
  assert.throws(
    () => buildPatchShopPayload(baseShop, { closedAt: null }, tags),
    /Refusing to clear existing closedAt/,
  );
  assert.throws(
    () => buildPatchShopPayload(baseShop, { replaceLinks: [] }, tags),
    /Refusing to replace existing links/,
  );

  const cleared = buildPatchShopPayload(baseShop, { closedAt: null, allowOverwrite: true }, tags);
  assert.equal(cleared.payload.closedAt, undefined);
  assert.deepEqual(cleared.changes, [{ field: 'closedAt', before: '2026-09-22', after: null }]);
});

test('patch_shop moves a shop by address, coordinates, and place id together, and guards each of them', () => {
  const move = { address: '東京都足立区花畑1-16-11', lat: 35.7987, lng: 139.8127, googlePlaceId: 'place-2' };
  const { payload, changes } = buildPatchShopPayload(baseShop, { ...move, allowOverwrite: true }, tags);
  assert.deepEqual(
    { address: payload.address, lat: payload.lat, lng: payload.lng, googlePlaceId: payload.googlePlaceId },
    move,
  );
  assert.deepEqual(changes.map((c) => c.field), ['address', 'coordinates', 'googlePlaceId']);

  assert.equal(buildPatchShopPayload(baseShop, { googlePlaceId: null, allowOverwrite: true }, tags).payload.googlePlaceId, '');
  assert.deepEqual(buildPatchShopPayload(baseShop, { lat: baseShop.lat, lng: baseShop.lng, googlePlaceId: 'place-1' }, tags).changes, []);
  assert.throws(() => buildPatchShopPayload(baseShop, { lat: 35, lng: 139 }, tags), /overwrite existing coordinates/);
  assert.throws(() => buildPatchShopPayload(baseShop, { googlePlaceId: 'place-2' }, tags), /overwrite existing googlePlaceId/);
  assert.throws(() => buildPatchShopPayload(baseShop, { lat: 35, allowOverwrite: true }, tags), /lat and lng together/);
});

test('buildAddShopPayload validates category tags and date ordering', () => {
  assert.throws(
    () =>
      buildAddShopPayload(
        { name: 'A', lat: 35, lng: 139, address: '東京都', category: 'ramen', tagSlugs: ['sanuki-udon'] },
        tags,
      ),
    /belongs to udon/,
  );
  assert.throws(
    () =>
      buildAddShopPayload(
        { name: 'A', lat: 35, lng: 139, address: '東京都', category: 'ramen', openedAt: '2026-05-01', closedAt: '2026-04-01' },
        tags,
      ),
    /openedAt must not be after closedAt/,
  );
  const payload = buildAddShopPayload(
    {
      name: '豚骨蒼翔',
      nameKana: 'トンコツソウショウ',
      lat: 35.6975,
      lng: 139.6602,
      address: '東京都杉並区和田3-60-10',
      category: 'ramen',
      tagSlugs: ['tonkotsu-ramen'],
      links: [{ type: 'twitter', url: 'https://twitter.com/patapataramen' }],
    },
    tags,
  );
  assert.equal(payload.nameKana, 'とんこつそうしょう');
  assert.deepEqual(payload.tagIds, ['t-tonkotsu']);
  assert.deepEqual(payload.links, [{ type: 'twitter', url: 'https://x.com/patapataramen' }]);
});

test('filterShops filters by query, closedOnly, and missingField', () => {
  const openShop = { ...baseShop, id: 's-open', name: '開店中', closedAt: null, businessHours: null, links: [] };
  const result = filterShops([baseShop, openShop], { missingField: 'businessHours' });
  assert.equal(result.totalMatched, 1);
  assert.equal(result.shops[0].id, 's-open');

  const closed = filterShops([baseShop, openShop], { closedOnly: true });
  assert.equal(closed.totalMatched, 1);
  assert.equal(closed.shops[0].id, baseShop.id);
});
