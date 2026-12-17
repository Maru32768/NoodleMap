import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { namesOf, readJsonl } from './run-folder.mjs';

// Prints what a person has to look at before a chunk is registered.
const chunks = process.argv.slice(2);
if (!chunks.length) throw new Error('Usage: review.mjs <chunk folder>...');

const weekOf = (hours) =>
  hours.days
    .map((d) => `${d.day}:${d.periods.map((p) => `${p.opensAt}-${p.closesAt}`).join('/') || 'x'}${d.closedWeeks ? `!${d.closedWeeks}` : ''}`)
    .join(' ');
const unusual = (hours) =>
  hours.kind !== 'weekly' ||
  /祝|月|週|休|X|プロフィール|不明|記載/.test(hours.note ?? '') ||
  hours.days.some((d) => d.periods.some((p) => p.closesAt > '26:00' || p.opensAt < '06:00'));

for (const chunk of chunks) {
  if (!existsSync(join(chunk, 'DONE'))) throw new Error(`${chunk} is not researched yet`);
  const names = namesOf(chunk);
  const show = (row, label, ...rest) => console.log(label, row.shopId.slice(0, 8), names.get(row.shopId), '|', ...rest);
  console.log(`== ${chunk}`);
  for (const row of readJsonl(join(chunk, 'validated', 'rejected.jsonl'))) show(row, 'REJECTED', row.where, row.reason);
  for (const row of readJsonl(join(chunk, 'validated', 'accepted.jsonl'))) {
    if (row.kind === 'notice') show(row, 'NOTICE', row.noticeKind, row.note, row.url ?? '');
    if (row.kind !== 'proposal') continue;
    const value = row.proposedValue;
    const evidence = row.evidence.map((e) => `${e.url} (${e.note ?? ''})`).join(' ');
    if (row.field === 'link') {
      if (['official', 'other', 'reservation'].includes(value.type)) show(row, 'link', value.type, value.url, value.label ?? '');
    } else if (row.field === 'business_hours') {
      if (unusual(value)) show(row, 'hours', value.kind, weekOf(value), '|', value.note ?? '', '|', evidence);
    } else if (row.field === 'name_kana') show(row, 'kana', value);
    else if (!['tag', 'name'].includes(row.field)) show(row, row.field, JSON.stringify(value), evidence);
  }
}
