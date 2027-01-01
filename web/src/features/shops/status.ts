import type { Shop } from "@/features/shops/api/use-shops.ts";
import type { components } from "@/generated/api.ts";
import dayjs, { Dayjs } from "dayjs";

export type ShopLifecycleStatus =
  | "closed"
  | "upcoming"
  | "closingSoon"
  | "open";

export type ShopRecencyStatus = "new" | "regular";

// 臨時休業 (GLOSSARY.md), judged against today: "none" also once the shop reopens or is closed.
export type ShopClosureStatus = "planned" | "temporarilyClosed" | "none";

export type ShopEatenStatus = "eaten" | "uneaten";

// A shop counts as "new" for one year after it opens.
const NEW_SHOP_WINDOW_DAYS = 365;

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

// Parses an ISO calendar date (YYYY-MM-DD) into a local-midnight dayjs value so
// comparisons happen at day granularity. Returns null for missing/invalid input.
// Shop date strings are parsed once at fetch time (see useShops); the status
// helpers below consume the cached openedAtDate/closedAtDate values to avoid
// reparsing the same strings on every render.
export function parseShopDate(value: string | undefined | null): Dayjs | null {
  if (!value) {
    return null;
  }
  const match = ISO_DATE_RE.exec(value);
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  // The multi-argument Date constructor maps years 0–99 to 1900–1999.
  const date = new Date(0);
  date.setFullYear(year, month - 1, day);
  date.setHours(0, 0, 0, 0);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }
  return dayjs(date);
}

// Formats an ISO calendar date (YYYY-MM-DD) as a Japanese-style date for display.
export function formatShopDate(value: string | undefined): string | null {
  const parsed = parseShopDate(value);
  return parsed ? parsed.format("YYYY/M/D") : null;
}

export function shopLifecycleStatus(
  shop: Pick<Shop, "openedAtDate" | "closedAtDate">,
  now: Dayjs = dayjs(),
): ShopLifecycleStatus {
  const closedAtDate = shop.closedAtDate;
  const openedAtDate = shop.openedAtDate;
  if (closedAtDate !== null && !closedAtDate.isAfter(now, "day")) {
    return "closed";
  }
  if (openedAtDate !== null && openedAtDate.isAfter(now, "day")) {
    return "upcoming";
  }
  if (closedAtDate !== null && closedAtDate.isAfter(now, "day")) {
    return "closingSoon";
  }
  return "open";
}

export function shopClosureStatus(
  shop: Pick<Shop, "temporaryClosure" | "closedAtDate">,
  now: Dayjs = dayjs(),
): ShopClosureStatus {
  const startsOn = parseShopDate(shop.temporaryClosure?.startsOn);
  const closed =
    shop.closedAtDate !== null && !shop.closedAtDate.isAfter(now, "day");
  if (startsOn === null || closed) {
    return "none";
  }
  if (startsOn.isAfter(now, "day")) {
    return "planned";
  }
  const reopensOn = parseShopDate(shop.temporaryClosure?.reopensOn);
  return reopensOn === null || reopensOn.isAfter(now, "day")
    ? "temporarilyClosed"
    : "none";
}

// The 臨時休業 period while it is planned or current, e.g. "2025/6/10〜（6/20 再開）".
export function temporaryClosureLabel(
  shop: Pick<Shop, "temporaryClosure" | "closureStatus">,
): string | null {
  if (shop.closureStatus === "none") {
    return null;
  }
  const start = formatShopDate(shop.temporaryClosure?.startsOn);
  const reopen = parseShopDate(shop.temporaryClosure?.reopensOn);
  if (!reopen) {
    return `${start}〜 再開日未定`;
  }
  // The year only when it differs from the start's, so a year-long closure does not read as a month.
  const sameYear =
    parseShopDate(shop.temporaryClosure?.startsOn)?.year() === reopen.year();
  return `${start}〜（${reopen.format(sameYear ? "M/D" : "YYYY/M/D")} 再開）`;
}

export function shopRecencyStatus(
  shop: Pick<Shop, "openedAtDate" | "closedAtDate">,
  now: Dayjs = dayjs(),
): ShopRecencyStatus {
  if (shop.openedAtDate === null) {
    return "regular";
  }
  if (shop.openedAtDate.isAfter(now, "day")) {
    return "regular";
  }
  if (now.diff(shop.openedAtDate, "day") > NEW_SHOP_WINDOW_DAYS) {
    return "regular";
  }
  return shopLifecycleStatus(shop, now) === "closed" ? "regular" : "new";
}

export function shopEatenStatus(shop: Pick<Shop, "eaten">): ShopEatenStatus {
  return shop.eaten ? "eaten" : "uneaten";
}

export const SHOP_EATEN_STATUS_LABEL: Record<ShopEatenStatus, string> = {
  eaten: "食べた",
  uneaten: "気になる",
};

export type WishLevel = components["schemas"]["WishLevel"];

// Lowest first: the order pickers and filters list them in.
export const WISH_LEVELS: readonly WishLevel[] = ["low", "medium", "high"];

export const WISH_LEVEL_LABEL: Record<WishLevel, string> = {
  low: "ちょっと行きたい",
  medium: "行きたい",
  high: "絶対行きたい",
};

// 食べた, or for a shop not eaten yet its 気になる度 (plain 気になる when unset).
export function shopStatusLabel(
  shop: Pick<Shop, "eatenStatus" | "wishLevel">,
): string {
  if (shop.eatenStatus === "uneaten" && shop.wishLevel) {
    return WISH_LEVEL_LABEL[shop.wishLevel];
  }
  return SHOP_EATEN_STATUS_LABEL[shop.eatenStatus];
}

// System tags are auto-computed, virtual tags derived from a shop's lifecycle
// and recency status. Unlike user tags they are never stored (they would go
// stale, being date-relative) and are recomputed from dates. They share the
// `filters.tagIds` selection list with user tags (their slugs can't collide
// with user tag UUIDs), and they render in the same tag UI.
export type SystemTagSlug =
  | "system:open"
  | "system:new"
  | "system:upcoming"
  | "system:closingSoon"
  | "system:closurePlanned"
  | "system:temporarilyClosed"
  | "system:closed";

export interface SystemTagDef {
  slug: SystemTagSlug;
  label: string;
  color: string;
  // 営業店 is the unremarkable default state: it participates in filtering (so
  // ordinary shops stay visible while `閉店` defaults off and single states can
  // be spotlighted) but is not shown as a chip on shops.
  showOnShop: boolean;
}

export const SYSTEM_TAGS: SystemTagDef[] = [
  { slug: "system:new", label: "新店", color: "nm.sysNew", showOnShop: true },
  {
    slug: "system:upcoming",
    label: "開店予定",
    color: "nm.sysUpcoming",
    showOnShop: true,
  },
  {
    slug: "system:closingSoon",
    label: "閉店予定",
    color: "nm.sysClosingSoon",
    showOnShop: true,
  },
  {
    slug: "system:closurePlanned",
    label: "休業予定",
    color: "nm.sysClosurePlanned",
    showOnShop: true,
  },
  {
    slug: "system:temporarilyClosed",
    label: "臨時休業",
    color: "nm.sysTemporarilyClosed",
    showOnShop: true,
  },
  {
    slug: "system:open",
    label: "営業店",
    color: "nm.sysOpen",
    showOnShop: false,
  },
  {
    slug: "system:closed",
    label: "閉店",
    color: "nm.sysClosed",
    showOnShop: true,
  },
];

const SYSTEM_TAG_SLUGS = new Set<string>(SYSTEM_TAGS.map((tag) => tag.slug));

export function isSystemTagSlug(id: string): boolean {
  return SYSTEM_TAG_SLUGS.has(id);
}

// Selected by default: everything except 閉店, so closed shops stay hidden until
// the user opts in.
export const DEFAULT_SYSTEM_TAG_SELECTION: SystemTagSlug[] = SYSTEM_TAGS.filter(
  (tag) => tag.slug !== "system:closed",
).map((tag) => tag.slug);

// The system tag slugs a shop currently has: its single lifecycle status plus
// the orthogonal `new` flag and 臨時休業 state.
export function shopSystemTagSlugs(
  shop: Pick<Shop, "lifecycleStatus" | "recencyStatus" | "closureStatus"> & {
    readonly systemTagSlugs?: readonly SystemTagSlug[];
  },
): readonly SystemTagSlug[] {
  if (shop.systemTagSlugs) {
    return shop.systemTagSlugs;
  }
  const slugs: SystemTagSlug[] = [`system:${shop.lifecycleStatus}`];
  if (shop.recencyStatus === "new") {
    slugs.push("system:new");
  }
  if (shop.closureStatus === "planned") {
    slugs.push("system:closurePlanned");
  } else if (shop.closureStatus === "temporarilyClosed") {
    slugs.push("system:temporarilyClosed");
  }
  return slugs;
}

// System tags shown as chips on a shop (excludes the default 営業店 state).
export function shopDisplaySystemTags(
  shop: Pick<Shop, "lifecycleStatus" | "recencyStatus" | "closureStatus"> & {
    readonly displaySystemTags?: readonly SystemTagDef[];
  },
): readonly SystemTagDef[] {
  if (shop.displaySystemTags) {
    return shop.displaySystemTags;
  }
  const slugs = new Set<string>(shopSystemTagSlugs(shop));
  return SYSTEM_TAGS.filter((tag) => tag.showOnShop && slugs.has(tag.slug));
}
