import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { fetchProfilesForBatch, formatProfile, handleFromXUrl, handlesForShop, xUsersLookup } from './fetch-x-profiles.mjs';

test('handleFromXUrl extracts canonical handles and rejects posts or reserved paths', () => {
  assert.equal(handleFromXUrl('https://x.com/patapataramen'), 'patapataramen');
  assert.equal(handleFromXUrl('https://twitter.com/@Sinasoba_Kaduya?lang=ja'), 'Sinasoba_Kaduya');
  assert.equal(handleFromXUrl('https://x.com/someone/status/123'), null);
  assert.equal(handleFromXUrl('https://x.com/home'), null);
  assert.equal(handleFromXUrl('https://instagram.com/ramen/'), null);
});

test('handlesForShop prefers existing twitter links, appends candidates, and deduplicates case-insensitively', () => {
  const handles = handlesForShop({
    links: [
      { type: 'official', url: 'https://example.com/' },
      { type: 'twitter', url: 'https://twitter.com/PatapataRamen' },
    ],
    candidates: {
      twitter: ['https://x.com/patapataramen', 'https://x.com/other_shop', 'https://x.com/home'],
    },
  });
  assert.deepEqual(handles, ['PatapataRamen', 'other_shop']);
});

test('formatProfile expands website/bio URLs, skips media URLs, and prefers note_post text', () => {
  const pinned = {
    id: '999',
    created_at: '2026-12-01T01:02:03.000Z',
    text: 'truncated...',
    note_post: { text: '営業時間11:00〜15:00、定休日火曜' },
    entities: {
      urls: [
        { url: 'https://t.co/img', expanded_url: 'https://x.com/a/status/999/photo/1', media_key: '3_1' },
        { url: 'https://t.co/menu', expanded_url: 'https://shop.example/menu', unwound_url: 'https://shop.example/menu/' },
      ],
    },
  };
  const profile = formatProfile(
    {
      username: 'patapataramen',
      name: '豚骨蒼翔',
      location: '東京 杉並区和田3丁目60-10',
      description: '営業時間11:00〜15:00 https://t.co/ig',
      created_at: '2020-02-14T01:57:14.000Z',
      pinned_post_id: '999',
      entities: {
        url: { urls: [{ url: 'https://t.co/site', expanded_url: 'https://shop.example/' }] },
        description: {
          urls: [
            { url: 'https://t.co/ig', expanded_url: 'https://www.instagram.com/patapataramen/' },
            { url: 'https://t.co/ig2', expanded_url: 'https://www.instagram.com/patapataramen/' },
          ],
        },
      },
    },
    new Map([['999', pinned]]),
  );
  assert.deepEqual(profile, {
    handle: 'patapataramen',
    url: 'https://x.com/patapataramen',
    name: '豚骨蒼翔',
    location: '東京 杉並区和田3丁目60-10',
    description: '営業時間11:00〜15:00 https://t.co/ig',
    websiteUrls: ['https://shop.example/'],
    descriptionUrls: ['https://www.instagram.com/patapataramen/'],
    createdAt: '2020-02-14',
    pinnedTweet: {
      id: '999',
      url: 'https://x.com/patapataramen/status/999',
      createdAt: '2026-12-01',
      text: '営業時間11:00〜15:00、定休日火曜',
      urls: ['https://shop.example/menu/'],
    },
  });
});

test('xUsersLookup sends the bearer token only in headers, parses pinned posts and partial errors, and hides token on errors', async () => {
  const calls = [];
  const responses = [
    Response.json({
      data: [{ username: 'AlphaShop', name: 'Alpha', description: 'hi', pinned_post_id: 'p1' }],
      includes: {
        posts: [{ id: 'p1', created_at: '2026-12-01T00:00:00.000Z', text: 'pinned', note_post: { text: 'full pinned' } }],
      },
      errors: [
        {
          type: 'https://api.x.com/2/problems/resource-not-found',
          parameter: 'usernames',
          value: 'missing_shop',
          title: 'Not Found Error',
        },
        {
          type: 'https://api.x.com/2/problems/internal-error',
          parameter: 'usernames',
          value: 'flaky_shop',
          title: 'Internal Error',
        },
      ],
    }),
    new Response('', { status: 429 }),
  ];
  const lookup = xUsersLookup('secret-bearer-token', async (url, init) => {
    calls.push({ url: new URL(url), auth: init.headers.Authorization });
    return responses.shift();
  });

  const { profiles, retryableFailed } = await lookup(['alphashop', 'missing_shop', 'flaky_shop']);
  assert.equal(profiles.size, 1);
  assert.equal(profiles.get('alphashop').handle, 'AlphaShop');
  assert.equal(profiles.get('alphashop').pinnedTweet.text, 'full pinned');
  assert.deepEqual([...retryableFailed], ['flaky_shop']);
  assert.equal(calls[0].auth, 'Bearer secret-bearer-token');
  assert.equal(calls[0].url.searchParams.get('usernames'), 'alphashop,missing_shop,flaky_shop');
  assert.equal(calls[0].url.searchParams.get('expansions'), 'pinned_post_id');
  assert.equal(calls[0].url.searchParams.get('post.fields'), 'created_at,entities,text,note_post');

  await assert.rejects(
    lookup(['x']),
    (error) => /answered 429/.test(error.message) && !error.message.includes('secret-bearer-token'),
  );
  assert.ok(calls.every((call) => !call.url.href.includes('secret-bearer-token')));
  await assert.rejects(
    lookup(Array.from({ length: 101 }, (_, i) => `u${i}`)),
    /At most 100 handles/,
  );
});

test('an incomplete X response leaves only unaccounted shops for the next run', async () => {
  const batch = { shops: ['alpha', 'beta', 'gone'].map((id) => ({
    id, links: [], candidates: { twitter: [`https://x.com/${id}`] },
  })) };
  const files = new Map();
  const options = {
    hasShopFile: (id) => files.has(id),
    writeShopFile: (id, data) => files.set(id, data.profiles),
    pause: async () => {},
  };
  const missing = { parameter: 'usernames', type: 'https://api.x.com/2/problems/resource-not-found', value: 'GONE' };
  const lookup = (body) => xUsersLookup('test-token', async () => Response.json(body));
  for (const body of [{}, { data: [] }, { data: [null, { username: 'other' }] }, { errors: [{ ...missing, parameter: 'posts' }] }]) {
    await assert.rejects(fetchProfilesForBatch(batch, lookup(body), options), /retryable errors for 3/);
    assert.equal(files.size, 0);
  }

  await assert.rejects(fetchProfilesForBatch(batch, lookup({
    data: [{ username: 'Alpha', name: 'A' }], errors: [missing],
  }), options), /retryable errors for 1/);
  assert.deepEqual([...files.keys()], ['alpha', 'gone']);
  assert.deepEqual(files.get('gone'), []);
  const retried = await fetchProfilesForBatch(batch, lookup({ data: [{ username: 'BETA', name: 'B' }] }), options);
  assert.equal(retried.shopsSkipped, 2);
  assert.equal(retried.handlesQueried, 1);
  assert.equal(files.get('beta')[0].handle, 'BETA');
});

test('X only returns requested and unambiguous profiles', async () => {
  const result = await xUsersLookup('test-token', async () => Response.json({
    data: [
      { username: 'a', name: 'one' }, { username: 'A', name: 'two' },
      { username: 'B', name: 'ok' },
      { username: 'other', name: 'not requested' },
      { username: 'C', description: 'missing name' },
      { username: 'D', name: 'D', description: {} },
    ],
  }))(['A', 'B', 'C', 'D']);
  assert.deepEqual([...result.profiles.keys()], ['b']);
  assert.deepEqual([...result.retryableFailed].sort(), ['a', 'c', 'd']);
});

test('failed X reads never expose provider credentials or accept a partial HTTP response', async () => {
  for (const reply of [
    () => { throw new Error('secret-bearer-token'); },
    () => new Response('secret-bearer-token'),
    () => Response.json({ data: 'secret-bearer-token' }),
    () => Response.json({ includes: { posts: [null] } }),
    () => Response.json({ data: [{ username: 'alpha' }] }, { status: 206 }),
  ]) {
    await assert.rejects(xUsersLookup('secret-bearer-token', reply)(['alpha']),
      (error) => /X API/.test(error.message) && !error.message.includes('secret-bearer-token'));
  }
});

test('fetchProfilesForBatch deduplicates across shops, skips existing files, chunks at 100, and preserves progress on failure', async () => {
  const batch = {
    shops: [
      { id: 's-skip', links: [], candidates: { twitter: ['https://x.com/already_done'] } },
      { id: 's-empty', links: [], candidates: { twitter: [] } },
      { id: 's-1', links: [], candidates: { twitter: ['https://x.com/shared_chain', 'https://x.com/gone_account'] } },
      { id: 's-2', links: [], candidates: { twitter: ['https://x.com/Shared_Chain'] } },
    ],
  };
  const chunks = [];
  const written = new Map();
  const summary = await fetchProfilesForBatch(
    batch,
    async (handles) => {
      chunks.push(handles);
      return new Map([['shared_chain', { handle: 'Shared_Chain', url: 'https://x.com/Shared_Chain', name: 'Chain' }]]);
    },
    {
      hasShopFile: (id) => id === 's-skip',
      writeShopFile: (id, data) => written.set(id, data),
      today: '2026-12-14',
      pause: async () => {},
    },
  );
  assert.deepEqual(chunks, [['shared_chain', 'gone_account']]);
  assert.deepEqual(summary, {
    shopsTotal: 4,
    shopsSkipped: 1,
    shopsWritten: 2,
    handlesQueried: 2,
    profilesFound: 2,
  });
  assert.equal(written.has('s-skip'), false);
  assert.equal(written.has('s-empty'), false);
  assert.deepEqual(written.get('s-1'), {
    shopId: 's-1',
    fetchedAt: '2026-12-14',
    profiles: [{ handle: 'Shared_Chain', url: 'https://x.com/Shared_Chain', name: 'Chain' }],
  });
  assert.equal(written.get('s-2').profiles.length, 1);

  // Over 100 handles: writes shops completed in chunk 1 even when chunk 2 fails.
  const largeBatch = {
    shops: Array.from({ length: 105 }, (_, i) => ({
      id: `shop-${i}`,
      links: [],
      candidates: { twitter: [`https://x.com/user_${i}`] },
    })),
  };
  const savedBeforeError = new Set();
  await assert.rejects(
    fetchProfilesForBatch(
      largeBatch,
      async (handles) => {
        if (handles.includes('user_100')) throw new Error('X API answered 429 for 5 handles');
        return new Map(handles.map((h) => [h, { handle: h }]));
      },
      {
        hasShopFile: () => false,
        writeShopFile: (id) => savedBeforeError.add(id),
        today: '2026-12-14',
        pause: async () => {},
      },
    ),
    /429/,
  );
  assert.equal(savedBeforeError.size, 100);
  assert.equal(savedBeforeError.has('shop-99'), true);
  assert.equal(savedBeforeError.has('shop-100'), false);
});

test('fetchProfilesForBatch leaves shops with retryable partial errors unwritten so a rerun retries them', async () => {
  const batch = {
    shops: [
      { id: 's-ok', links: [], candidates: { twitter: ['https://x.com/ok_shop'] } },
      { id: 's-retry', links: [], candidates: { twitter: ['https://x.com/flaky_shop'] } },
    ],
  };
  const written = new Map();
  await assert.rejects(
    fetchProfilesForBatch(
      batch,
      async () => ({
        profiles: new Map([['ok_shop', { handle: 'ok_shop' }]]),
        retryableFailed: new Set(['flaky_shop']),
      }),
      {
        hasShopFile: () => false,
        writeShopFile: (id, data) => written.set(id, data),
        today: '2026-12-14',
        pause: async () => {},
      },
    ),
    /retryable errors for 1 handles/,
  );
  assert.equal(written.has('s-ok'), true);
  assert.equal(written.has('s-retry'), false);
});

test('the command fails without BEARER_TOKEN and writes nothing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fetch-x-profiles-'));
  try {
    const batchPath = join(dir, 'batch.json');
    const outDir = join(dir, 'x-profiles');
    writeFileSync(batchPath, JSON.stringify({ schemaVersion: 1, runId: 'r', fields: [], shops: [], tags: [] }));
    const { BEARER_TOKEN: _token, ...env } = process.env;
    const script = fileURLToPath(new URL('./fetch-x-profiles.mjs', import.meta.url));
    const run = spawnSync(process.execPath, [script, '--batch', batchPath, '--out', outDir], { encoding: 'utf8', env });
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /BEARER_TOKEN is not set/);
    assert.equal(existsSync(outDir), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
