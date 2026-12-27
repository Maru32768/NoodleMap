import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { buildAddShopPayload, buildPatchShopPayload, filterShops, normalizeLinks, normalizeNameKana, patchShop } from '../src/shop-patch.mjs';

test('refuses a link that grows past the storage limit during canonicalization', () => {
  const url = 'https://shop.example/menu?utm_source=test&flavor=' + '~'.repeat(800);
  assert.throws(() => normalizeLinks([{ type: 'official', url }]), /Invalid URL/);
});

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

test('patch_shop compares links in display order while preserving order within a type', () => {
  const first = { type: 'official', url: 'https://shop.example/z', label: '本店' };
  const second = { type: 'official', url: 'https://shop.example/a' };
  const x = { type: 'twitter', url: 'https://x.com/noodles' };
  const review = { type: 'tabelog', url: 'https://tabelog.com/tokyo/A1319/A131905/13000001/' };
  const current = { ...baseShop, links: [first, second, x, review] };
  for (const replaceLinks of [[review, x, first, second], [first, review, second, x], current.links]) {
    const result = buildPatchShopPayload(current, { replaceLinks }, tags);
    assert.deepEqual(result.changes, []);
    assert.equal(result.payload.links, undefined);
  }
  const reverse = { replaceLinks: [second, x, review, first] };
  assert.throws(() => buildPatchShopPayload(current, reverse, tags), /allowOverwrite/);
  const changed = buildPatchShopPayload(current, { ...reverse, allowOverwrite: true }, tags);
  assert.deepEqual(changed.payload.links, [second, first, x, review]);
  const added = buildPatchShopPayload({ ...baseShop, links: [first, review] }, { addLinks: [x, second] }, tags);
  assert.deepEqual(added.changes, [{ field: 'links', before: [first, review], after: current.links }]);
  assert.deepEqual(added.payload.links, current.links);
});

test('patch_shop distinguishes an existing non-default port from the default shop URL', () => {
  for (const [scheme, port] of [['https', 443], ['http', 80]]) {
    const link = { type: 'official', url: `${scheme}://shop.example/menu` };
    const other = { ...link, url: `${scheme}://SHOP.example:8443/menu` };
    const standard = { ...link, url: `${scheme}://SHOP.example:${port}/menu` };
    const patch = { addLinks: [link] };
    const { payload, changes } = buildPatchShopPayload({ ...baseShop, links: [other] }, patch, tags);
    assert.deepEqual(payload.links, [other, link]);
    assert.deepEqual(changes, [{ field: 'links', before: [other], after: [other, link] }]);
    assert.deepEqual(buildPatchShopPayload({ ...baseShop, links: [standard] }, patch, tags).changes, []);
  }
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

test('an incomplete shop never becomes a full PUT, even with overwrite permission', async () => {
  const partials = [
    { tags: undefined }, { tags: null }, { tags: [{}] }, { tags: [null] }, { tags: [{ slug: 'missing-id' }] },
    { links: undefined }, { links: null }, { links: [null] }, { links: [{ type: 'official' }] },
    { category: null }, { lat: NaN }, { lng: 181 }, { name: undefined }, { address: 42 },
  ];
  const writes = [];
  for (const partial of partials) {
    const api = {
      listShops: async () => [{ ...baseShop, ...partial }],
      listTags: async () => tags,
      updateShop: async (...args) => writes.push(args),
    };
    for (const patch of [
      { closedAt: '2026-10-01' }, { addLinks: [{ type: 'official', url: 'https://example.test/' }] },
      { replaceLinks: [], replaceTagSlugs: [], allowOverwrite: true },
    ]) {
      await assert.rejects(patchShop(api, { shopId: baseShop.id, ...patch }), /incomplete shop/i);
    }
  }
  assert.deepEqual(writes, []);
});

test('omitted, null and equivalent fields do not send unchanged optional values or trigger a PUT', async () => {
  const shop = {
    ...baseShop, openedAt: '2020-02-01', nameKana: 'そら', temporaryClosure: { startsOn: '2026-01-10' },
    businessHours: { kind: 'irregular', days: [] },
  };
  let puts = 0;
  const api = {
    listShops: async () => [shop],
    listTags: async () => tags,
    updateShop: async () => { puts++; },
  };
  for (const patch of [
    {},
    { nameKana: 'ソラ', googlePlaceId: ' place-1 ', publicNote: ' 既存メモ ', openedAt: shop.openedAt, closedAt: shop.closedAt },
    { businessHours: { kind: 'irregular' }, temporaryClosure: shop.temporaryClosure, replaceLinks: shop.links },
    { addTagSlugs: [tags[0].slug], addLinks: shop.links, lat: shop.lat, lng: shop.lng },
  ]) {
    const { payload, changes } = buildPatchShopPayload(shop, patch, tags);
    assert.deepEqual(changes, []);
    assert.deepEqual(payload, {
      name: shop.name, address: shop.address, category: shop.category, lat: shop.lat, lng: shop.lng,
      tagIds: [tags[0].id], openedAt: shop.openedAt, closedAt: shop.closedAt,
    });
    const result = await patchShop(api, { shopId: shop.id, ...patch });
    assert.deepEqual(result, { shopId: shop.id, updated: false, changes: [] });
  }
  assert.equal(puts, 0);
  const empty = { nameKana: null, temporaryClosure: null, businessHours: null, openedAt: null };
  assert.deepEqual(buildPatchShopPayload(baseShop, empty, tags), buildPatchShopPayload(baseShop, {}, tags));
});

test('clears require permission and use each PUT field’s clearing representation in a mixed patch', () => {
  const shop = {
    ...baseShop, openedAt: '2020-02-01', nameKana: 'そら', temporaryClosure: { startsOn: '2026-01-10' },
    businessHours: { kind: 'irregular', days: [] },
  };
  const clears = { nameKana: null, googlePlaceId: null, openedAt: null, closedAt: null, temporaryClosure: null, businessHours: null, publicNote: null };
  for (const field of Object.keys(clears)) {
    assert.throws(() => buildPatchShopPayload(shop, { [field]: null }, tags), {
      message: `Refusing to clear existing ${field} without allowOverwrite=true`,
    });
  }
  const patch = { ...clears, replaceTagSlugs: [], replaceLinks: [], allowOverwrite: true };
  const { payload, changes } = buildPatchShopPayload(shop, patch, tags);
  assert.deepEqual(changes.map(({ field, after }) => [field, after]), [
    ...Object.keys(clears).map((field) => [field, null]), ['tags', []], ['links', []],
  ]);
  assert.deepEqual(payload, {
    name: shop.name, address: shop.address, category: shop.category, lat: shop.lat, lng: shop.lng,
    nameKana: '', googlePlaceId: '', publicNote: '', temporaryClosure: {}, businessHours: {}, tagIds: [], links: [],
  });
});

test('only closedAt, temporaryClosure and businessHours can replace existing scalar or structured values by default', () => {
  const shop = { ...baseShop, temporaryClosure: { startsOn: '2026-01-10' }, businessHours: { kind: 'irregular', days: [] } };
  const replacements = {
    closedAt: '2026-09-01', temporaryClosure: { startsOn: '2026-02-01' },
    businessHours: { kind: 'irregular', days: [], note: '不定休' },
  };
  const { changes, payload } = buildPatchShopPayload(shop, replacements, tags);
  assert.deepEqual(changes, Object.entries(replacements).map(([field, after]) => ({ field, before: shop[field], after })));
  for (const [field, value] of Object.entries(replacements)) assert.deepEqual(payload[field], value);
  assert.throws(() => buildPatchShopPayload(shop, { name: '新店', nameKana: 'invalid', lat: 35 }, tags), {
    message: 'Refusing to overwrite existing name without allowOverwrite=true',
  });
});

test('case variants of the same tag resolve only once when appending or replacing tags', () => {
  const tag = { ...tags[0], id: 'aa11bb22-1111-4222-8333-444455556666' };
  const current = { ...baseShop, tags: [{ ...tag, id: tag.id.toUpperCase() }] };
  const added = buildAddShopPayload({
    name: '麺', lat: 35, lng: 139, address: '東京都', category: 'ramen',
    tagIds: [tag.id.toUpperCase(), tag.id], tagSlugs: [tag.slug],
  }, [tag]);
  assert.deepEqual(added.tagIds, [tag.id]);
  for (const patch of [{ addTagSlugs: [tag.slug] }, { replaceTagSlugs: [tag.slug] }]) {
    const { changes, payload } = buildPatchShopPayload(current, patch, [tag]);
    assert.deepEqual(changes, []);
    assert.deepEqual(payload.tagIds, [tag.id]);
  }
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

test('replaceTagSlugs compares tags as a set, and duplicate closedWeeks are rejected', () => {
  const shopWithTwoTags = { ...baseShop, tags: [tags[0], tags[2]] };
  const reversed = buildPatchShopPayload(
    shopWithTwoTags,
    { replaceTagSlugs: [tags[2].slug, tags[0].slug] },
    tags,
  );
  assert.deepEqual(reversed.changes, []);

  assert.throws(
    () =>
      buildPatchShopPayload(
        baseShop,
        {
          businessHours: {
            kind: 'weekly',
            days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((day) => ({
              day,
              periods: [{ opensAt: '11:00', closesAt: '15:00' }],
              ...(day === 'mon' ? { closedWeeks: [2, 2] } : {}),
            })),
          },
        },
        tags,
      ),
    /Invalid closedWeeks/,
  );
});

test('shop-fields enforces every boundary from server/src/test/resources/shop-limits.json', () => {
  const limits = JSON.parse(
    readFileSync(new URL('../../server/src/test/resources/shop-limits.json', import.meta.url), 'utf8'),
  );
  const okUrl = 'https://a.example/';
  const week = (note, mondayPeriods = 1) => ({
    kind: 'weekly',
    days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((day) => ({
      day,
      periods:
        day === 'mon'
          ? Array.from({ length: mondayPeriods }, (_, i) => ({
              opensAt: `${String(i * 2).padStart(2, '0')}:00`,
              closesAt: `${String(i * 2 + 1).padStart(2, '0')}:00`,
            }))
          : [],
    })),
    ...(note ? { note } : {}),
  });

  assert.equal(normalizeNameKana('あ'.repeat(limits.nameKanaMaxLength)).length, limits.nameKanaMaxLength);
  assert.throws(() => normalizeNameKana('あ'.repeat(limits.nameKanaMaxLength + 1)), /exceeds/);

  const publicNote = '🍜'.repeat(limits.publicNoteMaxLength);
  assert.equal(buildPatchShopPayload(baseShop, { publicNote, allowOverwrite: true }, tags).payload.publicNote, publicNote);
  assert.throws(
    () => buildPatchShopPayload(baseShop, { publicNote: publicNote + '麺', allowOverwrite: true }, tags),
    /exceeds/,
  );
  buildPatchShopPayload(baseShop, { publicNote: 'あ'.repeat(limits.publicNoteMaxLength), allowOverwrite: true }, tags);
  assert.throws(
    () => buildPatchShopPayload(baseShop, { publicNote: 'あ'.repeat(limits.publicNoteMaxLength + 1), allowOverwrite: true }, tags),
    /exceeds/,
  );

  buildPatchShopPayload(baseShop, { businessHours: week('あ'.repeat(limits.businessHoursNoteMaxLength)) }, tags);
  assert.throws(
    () => buildPatchShopPayload(baseShop, { businessHours: week('あ'.repeat(limits.businessHoursNoteMaxLength + 1)) }, tags),
    /exceeds/,
  );

  buildPatchShopPayload(baseShop, { businessHours: week(undefined, limits.businessHoursPeriodsMax) }, tags);
  assert.throws(
    () => buildPatchShopPayload(baseShop, { businessHours: week(undefined, limits.businessHoursPeriodsMax + 1) }, tags),
    /Invalid periods/,
  );

  const manyLinks = (count) => Array.from({ length: count }, (_, i) => ({ type: 'official', url: `${okUrl}${i}` }));
  assert.equal(normalizeLinks(manyLinks(limits.linksMax)).length, limits.linksMax);
  assert.throws(() => normalizeLinks(manyLinks(limits.linksMax + 1)), /At most/);

  const label = '🍜'.repeat(limits.linkLabelMaxLength);
  assert.equal(normalizeLinks([{ type: 'official', url: okUrl, label }])[0].label, label);
  assert.throws(() => normalizeLinks([{ type: 'official', url: okUrl, label: label + '麺' }]), /exceeds/);
  const maxUrl = okUrl + 'a'.repeat(limits.linkUrlMaxLength - okUrl.length);
  assert.equal(normalizeLinks([{ type: 'official', url: maxUrl }])[0].url.length, limits.linkUrlMaxLength);
  assert.throws(() => normalizeLinks([{ type: 'official', url: `${maxUrl}a` }]), /Invalid URL/);

  assert.equal(
    normalizeLinks([{ type: 'official', url: okUrl, label: 'あ'.repeat(limits.linkLabelMaxLength) }])[0].label.length,
    limits.linkLabelMaxLength,
  );
  assert.throws(
    () => normalizeLinks([{ type: 'official', url: okUrl, label: 'あ'.repeat(limits.linkLabelMaxLength + 1) }]),
    /exceeds/,
  );
});
