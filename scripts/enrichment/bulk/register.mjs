import { existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { todayInJapan } from '../../../.claude/skills/shop-research/scripts/validate-results.mjs';
import { apiFromEnv, reportWrite, writePatches } from './apply.mjs';
import { namesOf, readJsonl } from './run-folder.mjs';

const HOLD_SHOP_NOTICES = new Set(['address_differs', 'multiple_candidates', 'suspected_injection', 'possibly_closed', 'closed_without_date']);
const UNSURE_NOTE = /要確認|読める|読み取れ|可能性|はっきりしない|不確か|食い違|矛盾|差異|異なる|と記載|との記載|休業を告知|休業中|詳細は不明/;
const SAYS_IRREGULAR = /不定|告知|案内|お知らせ|カレンダー|営業日|予定/;

/**
 * Splits validated rows into patches to write and items for the user to decide.
 * hold lists what a person decided to hold in review, as id prefixes ({shops, kana, hours}) and link URLs ({urls}).
 */
export function planRegistration(rows, { hold = {}, names = new Map(), today }) {
  const proposals = rows.filter((row) => row.kind === 'proposal');
  const notices = Map.groupBy(rows.filter((row) => row.kind === 'notice'), (row) => row.shopId);
  const listed = (list, shopId) => (list ?? []).some((prefix) => prefix && shopId.startsWith(prefix));
  const announcesMove = (shopId) => (notices.get(shopId) ?? []).some((n) => n.noticeKind === 'possibly_relocated');

  const shopReason = (shopId) => {
    const notice = (notices.get(shopId) ?? []).find((n) => HOLD_SHOP_NOTICES.has(n.noticeKind));
    if (notice) return notice.noticeKind;
    // The researcher proposes a closure only for a move the shop itself announced.
    if (announcesMove(shopId) && !proposals.some((p) => p.shopId === shopId && p.field === 'temporary_closure')) return 'possibly_relocated';
    return listed(hold.shops, shopId) ? 'operator_hold' : null;
  };

  const valueReason = ({ shopId, field, proposedValue: value, reviewReasons, evidence }) => {
    if (field === 'name') return 'name_change';
    if (field === 'closed_at') return 'closed_at';
    for (const reason of ['replaces_existing_value', 'suspected_injection']) if (reviewReasons.includes(reason)) return reason;
    if (field === 'business_hours') {
      const unsupported = value.kind === 'irregular' && !SAYS_IRREGULAR.test([value.note, ...evidence.map((e) => e.note)].join(' '));
      if (UNSURE_NOTE.test(value.note ?? '') || unsupported || listed(hold.hours, shopId)) return 'uncertain_hours';
    }
    if (field === 'temporary_closure' && value.reopensOn === null && !announcesMove(shopId)) return 'open_ended_closure';
    if (field === 'name_kana' && listed(hold.kana, shopId)) return 'uncertain_reading';
    if (field === 'link' && (hold.urls ?? []).includes(value.url)) return 'operator_hold';
    return null;
  };

  const patches = new Map();
  const held = [];
  const holdItem = (shopId, field, value, why, evidence) => held.push({ shopId, name: names.get(shopId) ?? null, field, value, why, evidence });
  const patchOf = (shopId) => {
    if (!patches.has(shopId)) patches.set(shopId, { shopId });
    return patches.get(shopId);
  };

  for (const proposal of proposals) {
    const { shopId, field, proposedValue: value } = proposal;
    const why = shopReason(shopId) ?? valueReason(proposal);
    if (why) {
      holdItem(shopId, field, value, why, proposal.evidence.map((e) => e.url));
      continue;
    }
    if (field === 'temporary_closure') {
      // A chunk can wait for a token for days, and a closure that has ended says nothing any more.
      if (value.reopensOn && value.reopensOn <= today) continue;
      patchOf(shopId).temporaryClosure = value.reopensOn === null ? { startsOn: value.startsOn } : value;
    } else if (field === 'business_hours') patchOf(shopId).businessHours = value;
    else if (field === 'opened_at') patchOf(shopId).openedAt = value;
    else if (field === 'name_kana') patchOf(shopId).nameKana = value;
    else if (field === 'tag') (patchOf(shopId).addTagSlugs ??= []).push(value);
    else if (field === 'link') (patchOf(shopId).addLinks ??= []).push({ type: value.type, url: value.url, ...(value.label ? { label: value.label } : {}) });
    else throw new Error(`Unhandled field: ${field}`);
  }

  for (const notice of [...notices.values()].flat().filter((n) => n.noticeKind === 'possibly_relocated')) {
    const patch = patches.get(notice.shopId);
    if (patch?.temporaryClosure) patch.publicNote = `${notice.note}(${today}時点)${notice.url ? `。告知: ${notice.url}` : ''}`;
    else holdItem(notice.shopId, 'notice', notice.note, shopReason(notice.shopId) ?? 'possibly_relocated', [notice.url].filter(Boolean));
  }
  return { patches: [...patches.values()], held };
}

async function main() {
  const { values, positionals: chunks } = parseArgs({ allowPositionals: true, options: { write: { type: 'boolean', default: false } } });
  if (!chunks.length) throw new Error('Usage: register.mjs <chunk folder>... [--write]');
  for (const chunk of chunks) {
    if (existsSync(join(chunk, 'REGISTERED'))) continue;
    const holdFile = join(chunk, 'hold.json');
    if (!existsSync(holdFile)) throw new Error(`${holdFile} is missing: read what review.mjs prints first, then write {} or what to hold`);
    const { patches, held } = planRegistration(readJsonl(join(chunk, 'validated', 'accepted.jsonl')), {
      hold: JSON.parse(readFileSync(holdFile, 'utf8')),
      names: namesOf(chunk),
      today: todayInJapan(),
    });
    console.log(`${chunk}: patches=${patches.length} held=${held.length}`);
    if (!values.write) {
      for (const patch of patches) console.log(JSON.stringify(patch));
      continue;
    }
    writeFileSync(join(chunk, 'held.jsonl'), held.map((h) => `${JSON.stringify(h)}\n`).join(''));
    // Writing again is safe, so a chunk with a problem can be rerun once the shop is fixed or listed in hold.json.
    if (!reportWrite(await writePatches(apiFromEnv(), patches), patches)) {
      process.exitCode = 1;
      return;
    }
    writeFileSync(join(chunk, 'REGISTERED'), '');
    rmSync(join(chunk, 'batch.json'));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) await main();
