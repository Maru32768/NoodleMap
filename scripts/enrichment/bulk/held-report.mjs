import { realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chunksOf, readJsonl } from './run-folder.mjs';

const plain = (name) => name.normalize('NFKC').replace(/[\s・･。.~〜～\-－–—''’"()（）「」【】]/g, '').toLowerCase();
const hasBranch = (name) => name.endsWith('店');

export function renameGroup(from, to) {
  const [a, b] = [plain(from), plain(to)];
  if (a === b) return 'spelling';
  if (b.includes(a)) return 'longer';
  if (a.includes(b) || (hasBranch(from) && !hasBranch(to))) return 'shorter';
  return 'other';
}

const TITLES = {
  spelling: '表記だけの違い(空白･記号･全角半角)',
  longer: '言葉や支店名が足される',
  shorter: '今の名前から言葉や支店名が消える',
  other: 'それ以外の変更',
};

/** A shop researched again counts once, with its latest value. */
export function latestHeld(rows) {
  const keyOf = (row) => `${row.shopId} ${row.field} ${['link', 'tag', 'notice'].includes(row.field) ? JSON.stringify(row.value) : ''}`;
  return [...new Map(rows.map((row) => [keyOf(row), row])).values()];
}

// Names come from the web, so they must not be able to break out of a table cell.
const cell = (text) => String(text).replaceAll('|', '｜').replace(/\s+/g, ' ');

function textOf({ field, value, current }) {
  if (field === 'link' || field === 'tag') return field;
  if (current !== undefined) return `${field}: ${JSON.stringify(current)} -> ${JSON.stringify(value)}`;
  return `${field}=${JSON.stringify(field === 'business_hours' ? (value.note ?? value.kind) : value)}`;
}

function main() {
  const run = process.argv[2];
  if (!run) throw new Error('Usage: held-report.mjs <run folder>');
  const held = latestHeld(chunksOf(run).flatMap((chunk) => readJsonl(join(chunk, 'held.jsonl'))));
  const names = held.filter((h) => h.field === 'name');
  const readings = held.filter((h) => h.why === 'uncertain_reading');
  const others = held.filter((h) => h.why !== 'name_change' && h.field !== 'name' && h.why !== 'uncertain_reading');
  const readingOf = new Map(held.filter((h) => h.field === 'name_kana').map((h) => [h.shopId, h.value]));

  const groups = Map.groupBy(names, (h) => renameGroup(h.name, h.value));
  const sections = Object.entries(TITLES).map(([group, title]) => {
    const rows = groups.get(group) ?? [];
    const lines = rows.map((h) => `| ${cell(h.name)} | ${cell(h.value)} | ${cell(readingOf.get(h.shopId) ?? '')} | ${h.evidence[0] ?? ''} |\n`);
    return `\n## ${title}(${rows.length}件)\n\n| 今の名前 | 変更後 | 変更後の読み | 根拠 |\n|---|---|---|---|\n${lines.join('')}`;
  });
  writeFileSync(join(run, 'held-names.md'), `# 店名の変更候補\n${sections.join('')}`);
  const lines = readings.map((h) => `| ${cell(h.name)} | ${cell(h.value)} |\n`);
  writeFileSync(join(run, 'held-readings.md'), `# 読みの保留(${readings.length}件)\n\n| 店 | 推定した読み |\n|---|---|\n${lines.join('')}`);

  for (const [why, rows] of Map.groupBy(others, (h) => h.why)) {
    console.log(`## ${why}`);
    for (const [id, items] of Map.groupBy(rows, (h) => h.shopId)) {
      console.log(' ', id.slice(0, 8), items[0].name, [...new Set(items.map(textOf))].join(' '));
    }
  }
  console.log(`names=${names.length} readings=${readings.length} other_shops=${new Set(others.map((h) => h.shopId)).size}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) main();
