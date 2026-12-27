import type { Tag, UpdateShopCommand } from "@/features/shops/api/use-shops.ts";
import type { BusinessHours } from "@/features/shops/business-hours.ts";
import {
  canReplaceShopLinks,
  isHttpUrl,
  SHOP_LINKS_UNAVAILABLE,
} from "@/features/shops/shop-links.ts";
import type { components } from "@/generated/api.ts";
import type { ClosureValue, Proposal } from "./proposal-file.ts";
import { isCalendarDate } from "./proposal-file.ts";

type ApiShop = components["schemas"]["Shop"];

export const UNAVAILABLE_REASON = {
  shop_missing: "本番に店舗がありません",
  tag_missing: "本番にタグがありません",
  links_unavailable: SHOP_LINKS_UNAVAILABLE,
} as const;

/**
 * Where a proposal stands against production. Derived afresh every time, so loading the same file
 * again is safe and a run that stopped halfway continues by loading it again.
 */
export type ProposalState =
  /** Production already holds the proposed value. */
  | { readonly kind: "applied" }
  /** Production still holds the value the research saw, or the proposal only adds. */
  | { readonly kind: "ready" }
  /** Production changed since the research, or already has another link of this type: someone must compare. */
  | { readonly kind: "conflict" }
  | {
      readonly kind: "unavailable";
      readonly reason: keyof typeof UNAVAILABLE_REASON;
    };

const sameClosure = (a: ClosureValue | null, b: ClosureValue | null): boolean =>
  a?.startsOn === b?.startsOn &&
  (a?.reopensOn ?? null) === (b?.reopensOn ?? null);

// The schedule apart from its 確認日, with absent and empty optional values alike.
const scheduleKey = (hours: BusinessHours | null) =>
  hours &&
  JSON.stringify([
    hours.kind,
    hours.days.map((d) => [
      d.day,
      d.periods.map((p) => [p.opensAt, p.closesAt]),
      d.closedWeeks ?? [],
    ]),
    hours.note ?? null,
  ]);

/** What the proposal would change or sit beside in production, which is what the admin compares it with. */
export function currentValueOf(
  proposal: Proposal,
  shop: ApiShop,
): string | ClosureValue | BusinessHours | null {
  switch (proposal.field) {
    case "name":
      return shop.name;
    case "name_kana":
      return shop.nameKana ?? null;
    case "opened_at":
      return shop.openedAt ?? null;
    case "closed_at":
      return shop.closedAt ?? null;
    case "temporary_closure":
      return shop.temporaryClosure
        ? {
            startsOn: shop.temporaryClosure.startsOn,
            reopensOn: shop.temporaryClosure.reopensOn ?? null,
          }
        : null;
    case "business_hours":
      return shop.businessHours ?? null;
    case "link": {
      const urls = (shop.links ?? [])
        .filter((link) => link.type === proposal.proposedValue.type)
        .map((link) => link.url);
      return urls.length > 0 ? urls.join(" / ") : null;
    }
    case "tag":
      return null;
  }
}

export function stateOf(
  proposal: Proposal,
  shop: ApiShop | undefined,
  tags: readonly Tag[],
): ProposalState {
  if (!shop) {
    return { kind: "unavailable", reason: "shop_missing" };
  }
  switch (proposal.field) {
    case "link": {
      // Older servers omit links. Sending an array would replace even the links we never saw.
      if (!canReplaceShopLinks(shop.links)) {
        return { kind: "unavailable", reason: "links_unavailable" };
      }
      const { type, url } = proposal.proposedValue;
      const sameType = shop.links.filter((link) => link.type === type);
      if (sameType.some((link) => link.url === url.trim())) {
        return { kind: "applied" };
      }
      // A chain's page and a store's page can both be right, but only a person can tell: it may also be
      // the same account under another address, or a value the admin corrected on an earlier load.
      return sameType.length > 0 ? { kind: "conflict" } : { kind: "ready" };
    }
    case "tag":
      if (shop.tags.some((tag) => tag.slug === proposal.proposedValue)) {
        return { kind: "applied" };
      }
      return tags.some((tag) => tag.slug === proposal.proposedValue)
        ? { kind: "ready" }
        : { kind: "unavailable", reason: "tag_missing" };
    case "temporary_closure": {
      const current = currentValueOf(proposal, shop) as ClosureValue | null;
      if (sameClosure(current, proposal.proposedValue)) {
        return { kind: "applied" };
      }
      return sameClosure(current, proposal.baseValue)
        ? { kind: "ready" }
        : { kind: "conflict" };
    }
    case "business_hours": {
      const current = shop.businessHours ?? null;
      if (scheduleKey(current) === scheduleKey(proposal.proposedValue)) {
        // Same week: only a newer 確認日 is left to apply.
        return (current?.checkedOn ?? "") >= proposal.proposedValue.checkedOn
          ? { kind: "applied" }
          : { kind: "ready" };
      }
      // A 確認日 moved on since the research is a newer reading of the week, which this must not undo.
      return scheduleKey(current) === scheduleKey(proposal.baseValue) &&
        current?.checkedOn === proposal.baseValue?.checkedOn
        ? { kind: "ready" }
        : { kind: "conflict" };
    }
    case "name":
    case "name_kana":
    case "opened_at":
    case "closed_at": {
      const current = currentValueOf(proposal, shop);
      if (current === proposal.proposedValue) {
        return { kind: "applied" };
      }
      return current === proposal.baseValue
        ? { kind: "ready" }
        : { kind: "conflict" };
    }
  }
}

/**
 * Only an untroubled proposal that fills or adds may be approved without reading it. The validator
 * clears only a Tabelog link, and the file comes from outside, so that rule is checked again here.
 */
export const canBulkApprove = (
  proposal: Proposal,
  state: ProposalState,
  options?: { edited?: boolean },
) => {
  if (
    options?.edited ||
    state.kind !== "ready" ||
    proposal.reviewReasons.length > 0 ||
    proposal.field !== "link" ||
    proposal.proposedValue.type !== "tabelog"
  ) {
    return false;
  }
  try {
    return (
      new URL(proposal.proposedValue.url.trim()).hostname === "tabelog.com"
    );
  } catch {
    return false;
  }
};

/** What is wrong with an edited value, or null. Edits come from a person, the file's values were parsed. */
export function editProblem(proposal: Proposal): string | null {
  switch (proposal.field) {
    case "opened_at":
    case "closed_at":
      return isCalendarDate(proposal.proposedValue)
        ? null
        : "日付を入力してください";
    case "temporary_closure": {
      const { startsOn, reopensOn } = proposal.proposedValue;
      if (!isCalendarDate(startsOn)) {
        return "開始日を入力してください";
      }
      if (reopensOn !== null && !isCalendarDate(reopensOn)) {
        return "再開日が正しくありません";
      }
      return reopensOn !== null && reopensOn <= startsOn
        ? "再開日は開始日より後にしてください"
        : null;
    }
    case "business_hours":
      // The server checks the order and overlap of periods when the shop is saved.
      return proposal.proposedValue.days.every((d) =>
        d.periods.every((p) =>
          [p.opensAt, p.closesAt].every((t) => /^\d{2}:[0-5]\d$/.test(t)),
        ),
      )
        ? null
        : "時刻は 11:00 の形式で入力してください";
    case "link":
      return isHttpUrl(proposal.proposedValue.url.trim())
        ? null
        : "http(s) の URL を入力してください";
    case "tag":
      return null;
    case "name":
    case "name_kana":
      return proposal.proposedValue.trim() === ""
        ? "値を入力してください"
        : null;
  }
}

const UPDATE_SHOP_FIELD_POLICY = {
  name: "sent",
  nameKana: "sent",
  lat: "sent",
  lng: "sent",
  address: "sent",
  openedAt: "sent",
  closedAt: "sent",
  temporaryClosure: "sent",
  businessHours: "sent",
  googlePlaceId: "server_kept_when_omitted",
  category: "sent",
  eaten: "deprecated_ignored",
  rate: "deprecated_ignored",
  tagIds: "sent",
  wishLevel: "server_kept_when_omitted",
  publicNote: "server_kept_when_omitted",
  links: "sent",
} as const satisfies Record<
  keyof UpdateShopCommand,
  "sent" | "server_kept_when_omitted" | "deprecated_ignored"
>;
void UPDATE_SHOP_FIELD_POLICY;

/**
 * The PUT body that changes only these proposals. updateShop replaces the whole shop and clears a
 * missing openedAt or closedAt, so every other value comes from `shop`, which must be fresh.
 * Optional fields this does not change stay out: the server keeps a missing one.
 */
export function shopUpdateOf(
  shop: ApiShop,
  tags: readonly Tag[],
  proposals: readonly Proposal[],
): UpdateShopCommand {
  const command: UpdateShopCommand = {
    name: shop.name,
    lat: shop.lat,
    lng: shop.lng,
    address: shop.address,
    openedAt: shop.openedAt,
    closedAt: shop.closedAt,
    category: shop.category,
    tagIds: shop.tags.map((tag) => tag.id),
  };
  let links: NonNullable<UpdateShopCommand["links"]> | undefined;

  for (const proposal of proposals) {
    switch (proposal.field) {
      case "name":
        command.name = proposal.proposedValue.trim();
        break;
      case "name_kana":
        command.nameKana = proposal.proposedValue.trim();
        break;
      case "opened_at":
        command.openedAt = proposal.proposedValue;
        break;
      case "closed_at":
        command.closedAt = proposal.proposedValue;
        break;
      case "temporary_closure":
        command.temporaryClosure = {
          startsOn: proposal.proposedValue.startsOn,
          reopensOn: proposal.proposedValue.reopensOn ?? undefined,
        };
        break;
      case "business_hours":
        command.businessHours = proposal.proposedValue;
        break;
      case "tag": {
        const tag = tags.find((t) => t.slug === proposal.proposedValue);
        if (tag && !command.tagIds.includes(tag.id)) {
          command.tagIds.push(tag.id);
        }
        break;
      }
      case "link": {
        links ??= [...shop.links];
        const { type, url, label } = proposal.proposedValue;
        if (
          links.some((link) => link.type === type && link.url === url.trim())
        ) {
          break;
        }
        links.push({ type, url: url.trim(), label: label ?? undefined });
        break;
      }
    }
  }
  if (links) {
    command.links = links;
  }
  return command;
}
