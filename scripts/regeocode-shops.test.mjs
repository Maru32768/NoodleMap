import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildQueryCandidates,
  geocodeViaGsi,
  haversineMeters,
  parseCsv,
  serializeCsv,
  summarizeReport,
} from './regeocode-shops.mjs';

test('buildQueryCandidates mirrors server fallback rules', () => {
  assert.deepEqual(buildQueryCandidates('日本、〒160-0022 東京都新宿区新宿3-1-1 テストビル 2F'), [
    '東京都新宿区新宿3-1-1 テストビル 2F',
    '東京都新宿区新宿3-1-1',
    '東京都新宿区新宿3-1',
  ]);
  assert.deepEqual(buildQueryCandidates('京都府京都市下京区高辻通堺町西入泉正寺町463'), [
    '京都府京都市下京区高辻通堺町西入泉正寺町463',
    '京都府京都市下京区泉正寺町463',
  ]);
  assert.deepEqual(buildQueryCandidates('   '), []);
});

test('parseCsv and serializeCsv round-trip quoted commas and Japanese text', () => {
  const input = 'ID,NAME,ADDRESS,LAT,LNG\n1,"らーめん, 太郎",東京都渋谷区1-1-1,35.65,139.70\n';
  const parsed = parseCsv(input);
  assert.deepEqual(parsed.headers, ['ID', 'NAME', 'ADDRESS', 'LAT', 'LNG']);
  assert.equal(parsed.rows[0].NAME, 'らーめん, 太郎');
  assert.equal(serializeCsv(parsed.headers, parsed.rows), input);
});

test('geocodeViaGsi falls back on empty results and converts GeoJSON [lng, lat]', async () => {
  const seen = [];
  const res = await geocodeViaGsi('京都府京都市下京区高辻通堺町西入泉正寺町463 1F', {
    delayMs: 0,
    fetchImpl: async (url) => {
      const q = new URL(url).searchParams.get('q');
      seen.push(q);
      if (q === '京都府京都市下京区泉正寺町463') {
        return Response.json([
          { geometry: { coordinates: [135.7621, 35.0012] }, properties: { title: '京都府京都市下京区泉正寺町463番地' } },
        ]);
      }
      return Response.json([]);
    },
  });
  assert.deepEqual(seen, [
    '京都府京都市下京区高辻通堺町西入泉正寺町463 1F',
    '京都府京都市下京区高辻通堺町西入泉正寺町463',
    '京都府京都市下京区泉正寺町463',
  ]);
  assert.deepEqual(res, {
    queryUsed: '京都府京都市下京区泉正寺町463',
    candidate: { title: '京都府京都市下京区泉正寺町463番地', lat: 35.0012, lng: 135.7621 },
    candidateCount: 1,
  });
});

test('summarizeReport computes percentiles, buckets, misses, and large drifts', () => {
  const report = summarizeReport(
    [
      { id: '1', name: 'A', address: 'addr1', driftMeters: 10, result: { queryUsed: 'q1', candidate: { title: 't1', lat: 0, lng: 0 } } },
      { id: '2', name: 'B', address: 'addr2', driftMeters: 250, result: { queryUsed: 'q2', candidate: { title: 't2', lat: 0, lng: 0 } } },
      { id: '3', name: 'C', address: 'addr3', driftMeters: null, result: null },
    ],
    { driftWarningMeters: 200 },
  );
  assert.equal(report.total, 3);
  assert.equal(report.hits, 2);
  assert.equal(report.misses, 1);
  assert.equal(report.buckets.lte30m, 1);
  assert.equal(report.buckets.lte300m, 2);
  assert.equal(report.largeDriftItems.length, 1);
  assert.equal(report.largeDriftItems[0].name, 'B');
  assert.ok(haversineMeters(35.6812, 139.7671, 35.6812, 139.7671) === 0);
});
