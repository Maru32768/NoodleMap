// NFKC folds half-width kana and full-width ASCII; katakana is then mapped to
// hiragana so 「ラーメン」, 「ﾗｰﾒﾝ」 and 「らーめん」 all compare equal.
export function normalizeForSearch(s: string): string {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
}

export function tokenizeSearchQuery(
  query: string,
  normalize: (s: string) => string = normalizeForSearch,
): string[] {
  return normalize(query).split(/\s+/).filter(Boolean);
}

export function matchesSearchTokens(
  fields: readonly string[],
  tokens: readonly string[],
): boolean {
  return tokens.every((token) =>
    fields.some((field) => field.includes(token)),
  );
}

export interface SearchableShopFields {
  readonly name: string;
  readonly nameKana?: string;
  readonly address: string;
  readonly nearestStation?: { readonly name: string } | null;
  readonly tags: readonly { readonly label: string }[];
}

const searchFieldsCache = new WeakMap<
  SearchableShopFields,
  readonly string[]
>();

export function getShopSearchFields(
  shop: SearchableShopFields,
): readonly string[] {
  const cached = searchFieldsCache.get(shop);
  if (cached) {
    return cached;
  }
  const fields = buildShopSearchFields(shop);
  searchFieldsCache.set(shop, fields);
  return fields;
}

export function buildShopSearchFields(
  shop: SearchableShopFields,
): readonly string[] {
  const fields: string[] = [
    normalizeForSearch(shop.name),
    normalizeForSearch(shop.address),
  ];
  if (shop.nameKana !== undefined) {
    fields.push(normalizeForSearch(shop.nameKana));
  }
  if (shop.nearestStation) {
    // With the 駅 suffix, so 「渋谷」 and 「渋谷駅」 both match.
    fields.push(normalizeForSearch(`${shop.nearestStation.name}駅`));
  }
  for (const tag of shop.tags) {
    fields.push(normalizeForSearch(tag.label));
  }
  return fields;
}
