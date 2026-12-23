import { existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { scheduleOf, todayInJapan } from '../../../.claude/skills/shop-research/scripts/validate-results.mjs';
import { fetchCatalog } from '../export-batch.mjs';
import { apiFromEnv, previewPatches, reportWrite, writePatches } from './apply.mjs';
import { renameGroup } from './held-report.mjs';
import { namesOf, PRODUCTION_ORIGIN, readJsonl } from './run-folder.mjs';

const AUTO_REGISTER_NOTICE_KINDS = new Set(['possibly_relocated']);
const AUTO_REGISTER_REVIEW_REASONS = new Set([
  'high_impact_field',
  'link_needs_review',
  'source_unconfirmed',
  'estimated_reading',
  'estimated_date',
  'identity_uncertain',
]);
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

  const getsAnotherName = new Set(
    proposals.filter((p) => p.field === 'name' && renameGroup(names.get(p.shopId) ?? '', p.proposedValue) !== 'spelling').map((p) => p.shopId),
  );

  const shopReason = (shopId) => {
    const notice = (notices.get(shopId) ?? []).find((n) => !AUTO_REGISTER_NOTICE_KINDS.has(n.noticeKind));
    if (notice) return notice.noticeKind || 'unknown_notice_kind';
    // The researcher proposes a closure only for a move the shop itself announced.
    if (announcesMove(shopId) && !proposals.some((p) => p.shopId === shopId && p.field === 'temporary_closure')) return 'possibly_relocated';
    return listed(hold.shops, shopId) ? 'operator_hold' : null;
  };

  const valueReason = ({ shopId, field, proposedValue: value, reviewReasons, evidence }) => {
    if (field === 'name') return 'name_change';
    if (field === 'closed_at') return 'closed_at';
    for (const reason of reviewReasons) {
      if (!AUTO_REGISTER_REVIEW_REASONS.has(reason)) {
        return reason || 'unknown_review_reason';
      }
    }
    if (field === 'business_hours') {
      const unsupported = value.kind === 'irregular' && !SAYS_IRREGULAR.test([value.note, ...evidence.map((e) => e.note)].join(' '));
      if (UNSURE_NOTE.test(value.note ?? '') || unsupported || listed(hold.hours, shopId)) return 'uncertain_hours';
    }
    if (field === 'temporary_closure' && value.reopensOn === null && !announcesMove(shopId)) return 'open_ended_closure';
    if (field === 'name_kana' && listed(hold.kana, shopId)) return 'uncertain_reading';
    // The reading belongs to the proposed name, which the user may turn down.
    if (field === 'name_kana' && getsAnotherName.has(shopId)) return 'name_change';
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

  for (const notice of [...notices.values()].flat()) {
    // A shop can have a notice and no proposal, so the notice itself goes to the user.
    if (notice.noticeKind !== 'possibly_relocated') {
      holdItem(notice.shopId, 'notice', notice.note, notice.noticeKind, [notice.url].filter(Boolean));
      continue;
    }
    const patch = patches.get(notice.shopId);
    if (patch?.temporaryClosure) patch.publicNote = `${notice.note}(${today}時点)${notice.url ? `。告知: ${notice.url}` : ''}`;
    else holdItem(notice.shopId, 'notice', notice.note, shopReason(notice.shopId) ?? 'possibly_relocated', [notice.url].filter(Boolean));
  }
  return { patches: [...patches.values()], held };
}

const FIELD_OF_CHANGE = {
  nameKana: 'name_kana',
  openedAt: 'opened_at',
  businessHours: 'business_hours',
  temporaryClosure: 'temporary_closure',
  publicNote: 'notice',
};
/**
 * Moves every value that would replace one in production from the patches to the held items. patch_shop itself
 * replaces hours and closures without asking. Hours that only confirm the same schedule with a newer 確認日,
 * and a closure that has ended, are no loss.
 */
export function holdReplacements({ patches, held }, catalog, today) {
  const kept = [];
  const heldNow = [...held];
  for (const { patch, name, changes, error } of previewPatches(catalog, patches, { inspectReplacements: true })) {
    if (error) {
      throw new Error(`Cannot preview patch for ${patch.shopId}: ${error}`);
    }
    const { allowOverwrite: _, ...rest } = patch;
    for (const { field, before, after } of changes) {
      if (!(field in FIELD_OF_CHANGE) || before === null) continue;
      if (
        field === 'businessHours' &&
        scheduleOf(before) === scheduleOf(after) &&
        after.checkedOn &&
        (!before.checkedOn || after.checkedOn > before.checkedOn)
      ) {
        continue;
      }
      if (field === 'temporaryClosure' && before.reopensOn && before.reopensOn <= today) continue;
      delete rest[field];
      // The date in a note that an earlier, interrupted registration wrote.
      if (field === 'publicNote' && before.split('(20')[0] === after.split('(20')[0]) continue;
      heldNow.push({ shopId: patch.shopId, name, field: FIELD_OF_CHANGE[field], value: after, why: 'replaces_existing_value', current: before, evidence: [] });
    }
    if (Object.keys(rest).length > 1) kept.push(rest);
  }
  return { patches: kept, held: heldNow };
}

async function main() {
  const { values, positionals: chunks } = parseArgs({ allowPositionals: true, options: { write: { type: 'boolean', default: false } } });
  if (!chunks.length) throw new Error('Usage: register.mjs <chunk folder>... [--write]');
  for (const chunk of chunks) {
    if (existsSync(join(chunk, 'REGISTERED'))) {
      console.log(`${chunk}: already registered`);
      continue;
    }
    if (!existsSync(join(chunk, 'DONE'))) throw new Error(`${chunk} is not researched yet`);
    const holdFile = join(chunk, 'hold.json');
    if (!existsSync(holdFile)) throw new Error(`${holdFile} is missing: read what review.mjs prints first, then write {} or what to hold`);
    const today = todayInJapan();
    const plan = planRegistration(readJsonl(join(chunk, 'validated', 'accepted.jsonl'), { required: true }), {
      hold: JSON.parse(readFileSync(holdFile, 'utf8')),
      names: namesOf(chunk),
      today,
    });
    const { patches, held } = holdReplacements(plan, await fetchCatalog(PRODUCTION_ORIGIN), today);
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
