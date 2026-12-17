import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  buildQueryCandidates,
  evaluateUpdate,
  geocodeViaGsi,
  hasLotLevelMatch,
  haversineMeters,
  parseCsv,
  serializeCsv,
  summarizeReport,
} from './regeocode-shops.mjs';

const SHARED_FIXTURE = JSON.parse(
  readFileSync(new URL('../server/src/test/resources/geocode-query-cases.json', import.meta.url), 'utf8'),
);

test('buildQueryCandidates and hasLotLevelMatch match the shared fixture', () => {
  for (const { input, expected } of SHARED_FIXTURE.queryCandidates) {
    assert.deepEqual(buildQueryCandidates(input), expected);
  }
  for (const { title, expected } of SHARED_FIXTURE.lotLevelTitles) {
    assert.equal(hasLotLevelMatch(title), expected);
  }
});

test('parseCsv round-trips valid CSV and rejects unclosed quotes or column mismatches', () => {
  const input = 'ID,NAME,ADDRESS,LAT,LNG\n1,"らーめん, 太郎",東京都渋谷区1-1-1,35.65,139.70\n';
  const parsed = parseCsv(input);
  assert.deepEqual(parsed.headers, ['ID', 'NAME', 'ADDRESS', 'LAT', 'LNG']);
  assert.equal(parsed.rows[0].NAME, 'らーめん, 太郎');
  assert.equal(serializeCsv(parsed.headers, parsed.rows), input);

  assert.throws(() => parseCsv('ID,NAME\n1,"unclosed\n2,next\n'), /unclosed double quote/);
  assert.throws(() => parseCsv('ID,NAME\n1,a,extra\n'), /expected 2 columns, got 3/);
});

test('geocodeViaGsi prefers lot-level fallback matches over coarse hits and throws on non-array responses', async () => {
  const seen = [];
  const res = await geocodeViaGsi('東京都新宿区新宿3-1-1 テストビル', {
    delayMs: 0,
    fetchImpl: async (url) => {
      const q = new URL(url).searchParams.get('q');
      seen.push(q);
      if (q === '東京都新宿区新宿3-1-1') {
        return Response.json([
          { geometry: { coordinates: [139.705, 35.691] }, properties: { title: '東京都新宿区新宿三丁目1番1号' } },
        ]);
      }
      return Response.json([
        { geometry: { coordinates: [139.69, 35.69] }, properties: { title: '東京都新宿区新宿三丁目' } },
      ]);
    },
  });
  assert.deepEqual(seen, ['東京都新宿区新宿3-1-1 テストビル', '東京都新宿区新宿3-1-1']);
  assert.equal(res.candidate.title, '東京都新宿区新宿三丁目1番1号');

  await assert.rejects(
    geocodeViaGsi('東京都新宿区新宿3-1-1', {
      delayMs: 0,
      fetchImpl: async () => Response.json({ error: 'upstream error' }),
    }),
    /Unexpected GSI response shape/,
  );
});

test('evaluateUpdate and summarizeReport hold coarse matches, misses, and large drifts by default', () => {
  assert.equal(hasLotLevelMatch('東京都新宿区新宿三丁目1番1号'), true);
  assert.equal(hasLotLevelMatch('東京都'), false);
  assert.equal(hasLotLevelMatch('山梨県北杜市'), false);

  const entries = [
    {
      id: '1',
      name: 'Exact',
      address: '東京都新宿区新宿3-1-1',
      driftMeters: 12,
      result: { queryUsed: 'q1', candidate: { title: '東京都新宿区新宿三丁目1番1号', lat: 35.69, lng: 139.70 } },
    },
    {
      id: '2',
      name: 'Coarse',
      address: '東京都代田区神田小川町1-7',
      driftMeters: 6703,
      result: { queryUsed: 'q2', candidate: { title: '東京都', lat: 35.68, lng: 139.69 } },
    },
    {
      id: '3',
      name: 'LargeDrift',
      address: '香川県観音寺市柞田町甲46-3',
      driftMeters: 1298,
      result: { queryUsed: 'q3', candidate: { title: '香川県観音寺市柞田町甲1237番地', lat: 34.1, lng: 133.6 } },
    },
    { id: '4', name: 'Miss', address: '不明', driftMeters: null, result: null },
  ];

  assert.deepEqual(evaluateUpdate(entries[0]), { apply: true, reason: null });
  assert.deepEqual(evaluateUpdate(entries[1]), { apply: false, reason: 'coarse_match' });
  assert.deepEqual(evaluateUpdate(entries[2]), { apply: false, reason: 'drift_exceeded' });
  assert.deepEqual(evaluateUpdate(entries[3]), { apply: false, reason: 'miss' });

  const report = summarizeReport(entries);
  assert.equal(report.total, 4);
  assert.equal(report.applicable, 1);
  assert.equal(report.heldCount, 3);
  assert.equal(report.heldItems[0].name, 'Miss');
  assert.ok(haversineMeters(35.6812, 139.7671, 35.6812, 139.7671) === 0);
});
