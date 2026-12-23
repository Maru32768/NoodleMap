import type { CategorySlug } from "@/features/categories/categories.ts";
import type { GeocodeCandidate } from "@/features/map/geocode.ts";
import type { Tag } from "@/features/shops/api/use-shops.ts";
import type { BusinessHours } from "@/features/shops/business-hours.ts";
import type { UpdateShopField } from "@/features/shops/shop-field-errors.ts";
import type { ShopLinkRow } from "@/features/shops/shop-links-editor.tsx";
import {
  findShopLinkProblem,
  savableShopLinks,
  type ShopLinkInput,
} from "@/features/shops/shop-links.ts";
import { tagFitsCategory } from "@/features/shops/shop-tags.ts";
import { useShopFieldErrors } from "@/features/shops/use-shop-field-errors.ts";
import { shopLinkProblemMessage, toastError } from "@/utils/toast.ts";
import { useCallback, useState } from "react";

export interface ShopBaseDraft {
  name: string;
  nameKana?: string;
  address: string;
  lat: number;
  lng: number;
  googlePlaceId: string;
  category: CategorySlug;
  openedAt?: string;
  closedAt?: string;
  businessHours?: BusinessHours;
  tagIds: string[];
  links: ShopLinkRow[];
}

export function sanitizeShopTagIds(
  tagIds: readonly string[],
  category: CategorySlug,
  tags: readonly Tag[] | undefined,
): string[] {
  const unique = Array.from(new Set(tagIds));
  if (!tags) {
    return unique;
  }
  return unique.filter((tagId) => {
    const tag = tags.find((candidate) => candidate.id === tagId);
    return !!tag && tagFitsCategory(tag, category);
  });
}

export function validateShopLinksOrToast(
  links: readonly ShopLinkRow[],
): ShopLinkInput[] | null {
  const problem = findShopLinkProblem([...links]);
  if (problem) {
    toastError(shopLinkProblemMessage(problem));
    return null;
  }
  return savableShopLinks([...links]);
}

export function useShopFormDraft<
  D extends ShopBaseDraft,
  F extends UpdateShopField,
>({
  initialDraft,
  tags,
  fieldsWithInput,
  errorTitle,
}: {
  initialDraft: D;
  tags: readonly Tag[] | undefined;
  fieldsWithInput: readonly F[];
  errorTitle: string;
}) {
  const [draft, setDraft] = useState<D>(initialDraft);
  const {
    formRef,
    errorOf,
    clearErrors,
    resetErrors,
    showErrors,
    revealFirstError,
  } = useShopFieldErrors({
    fieldsWithInput,
    tagsAvailable: !!tags,
    title: errorTitle,
  });

  const set = <K extends keyof D>(k: K, v: D[K]) => {
    setDraft((d) => ({ ...d, [k]: v }));
    if ((fieldsWithInput as readonly string[]).includes(String(k))) {
      clearErrors([k as unknown as F]);
    }
  };

  const draftTagIds = draft.tagIds;
  const setCategory = useCallback(
    (category: D["category"]) => {
      const fitsCategory = (tagId: string) => {
        const tag = tags?.find((candidate) => candidate.id === tagId);
        return tagFitsCategory(tag, category);
      };
      // Tags that do not fit stay chosen but hidden, so switching back keeps
      // them; saving drops them, and with them their error.
      setDraft((current) => ({ ...current, category }));
      const cleared = (
        draftTagIds.every(fitsCategory) ? ["category"] : ["category", "tagIds"]
      ) as F[];
      clearErrors(cleared);
    },
    [tags, draftTagIds, clearErrors],
  );

  const handleGeocodeApply = (candidate: GeocodeCandidate) => {
    clearErrors(["lat", "lng"] as F[]);
    setDraft((d) => ({
      ...d,
      lat: candidate.lat,
      lng: candidate.lng,
    }));
  };

  return {
    draft,
    setDraft,
    formRef,
    errorOf,
    clearErrors,
    resetErrors,
    showErrors,
    revealFirstError,
    set,
    setCategory,
    handleGeocodeApply,
  };
}
