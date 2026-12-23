import { createApiClient } from '../../../mcp/src/client.mjs';
import { patchShop } from '../../../mcp/src/shop-patch.mjs';
import { planShopPatch } from '../../../mcp/src/shop-patch-plan.mjs';
import { fetchCatalog } from '../export-batch.mjs';
import { PRODUCTION_ORIGIN } from './run-folder.mjs';

export function apiFromEnv() {
  return createApiClient({ origin: PRODUCTION_ORIGIN, token: process.env.NOODLEMAP_API_TOKEN });
}

/** What each patch would change in the given catalog, without writing. */
export function previewPatches({ shops, tags }, patches, options) {
  const byId = new Map(shops.map((shop) => [shop.id, shop]));
  return patches.map((patch) => {
    const shop = byId.get(patch.shopId);
    if (!shop) return { patch, name: null, changes: [], error: 'the shop is not in production any more' };
    try {
      return { patch, name: shop.name, changes: planShopPatch(shop, patch, tags, options).changes, error: null };
    } catch (error) {
      return { patch, name: shop.name, changes: [], error: error.message };
    }
  });
}

/**
 * Writes the patches one by one, then reads production again: a patch that would still change something did not
 * arrive, and a shop without a patch should be as it was.
 */
export async function writePatches(api, patches, readCatalog = () => fetchCatalog(PRODUCTION_ORIGIN)) {
  const before = new Map((await readCatalog()).shops.map((shop) => [shop.id, JSON.stringify(shop)]));
  const failed = [];
  const changed = {};
  for (const patch of patches) {
    try {
      for (const { field } of (await patchShop(api, patch)).changes) changed[field] = (changed[field] ?? 0) + 1;
    } catch (error) {
      failed.push({ shopId: patch.shopId, error: error.message });
    }
  }
  const after = await readCatalog();
  const failedIds = new Set(failed.map((f) => f.shopId));
  const patchedIds = new Set(patches.map((patch) => patch.shopId));
  return {
    changed,
    failed,
    mismatched: previewPatches(after, patches)
      .filter((p) => !failedIds.has(p.patch.shopId) && (p.error || p.changes.length))
      .map(({ patch, changes, error }) => ({ shopId: patch.shopId, error, changes })),
    changedElsewhere: after.shops.filter((s) => !patchedIds.has(s.id) && before.get(s.id) !== JSON.stringify(s)).map((s) => s.id),
  };
}

export function reportWrite(result, patches) {
  console.log(
    `patches=${patches.length} failed=${result.failed.length} mismatched=${result.mismatched.length} changed_elsewhere=${result.changedElsewhere.length} changes=${JSON.stringify(result.changed)}`,
  );
  for (const row of [...result.failed, ...result.mismatched]) console.log('PROBLEM', JSON.stringify(row).slice(0, 400));
  if (result.changedElsewhere.length) console.log('changed by someone else meanwhile:', result.changedElsewhere.join(' '));
  return result.failed.length + result.mismatched.length === 0;
}
