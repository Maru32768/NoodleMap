import { toaster } from "@/components/ui/toaster.tsx";
import type { CategorySlug } from "@/features/categories/categories.ts";
import type { GeocodeCandidate } from "@/features/map/geocode.ts";
import { isValidLatLng } from "@/features/map/lat-lng.ts";
import {
  formatPinShiftNotice,
  type PinNeighbor,
  separateShopPin,
} from "@/features/map/pin-separation.ts";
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
import {
  SHOP_PIN_TOO_CLOSE_ERROR,
  shopLinkProblemMessage,
  toastError,
} from "@/utils/toast.ts";
import { type FocusEvent, useCallback, useState } from "react";

export interface ShopBaseDraft {
  name: string;
  nameKana?: string;
  address: string;
  lat: number;
  lng: number;
  googlePlaceId: string;
  category?: CategorySlug;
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
  const problem = findShopLinkProblem(links);
  if (problem) {
    toastError(shopLinkProblemMessage(problem));
    return null;
  }
  return savableShopLinks(links);
}

export function useShopFormDraft<
  D extends ShopBaseDraft,
  F extends UpdateShopField,
>({
  initialDraft,
  tags,
  shops,
  excludeShopId,
  skipSeparationWhen,
  fieldsWithInput,
  errorTitle,
}: {
  initialDraft: D;
  tags: readonly Tag[] | undefined;
  shops?: readonly PinNeighbor[];
  excludeShopId?: string;
  skipSeparationWhen?: (coords: { lat: number; lng: number }) => boolean;
  fieldsWithInput: readonly F[];
  errorTitle: string;
}) {
  const [draft, setDraft] = useState<D>(initialDraft);
  const [pinShiftNotice, setPinShiftNotice] = useState<string | null>(null);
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
    if (k === "lat" || k === "lng") {
      setPinShiftNotice(null);
      if (
        errorOf("lat" as F) === SHOP_PIN_TOO_CLOSE_ERROR ||
        errorOf("lng" as F) === SHOP_PIN_TOO_CLOSE_ERROR
      ) {
        clearErrors(["lat", "lng"] as F[]);
        return;
      }
    }
    if ((fieldsWithInput as readonly string[]).includes(String(k))) {
      clearErrors([k as unknown as F]);
    }
  };

  const draftTagIds = draft.tagIds;
  const setCategory = useCallback(
    (category: CategorySlug) => {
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

  /** The shift a pin at `coords` needs, or null when it can stay or cannot be judged yet. */
  const shiftFor = useCallback(
    (coords: { lat: number; lng: number }) => {
      if (!shops || !isValidLatLng(coords) || skipSeparationWhen?.(coords)) {
        return null;
      }
      const separated = separateShopPin(coords, shops, { excludeShopId });
      return separated.shifted ? separated : null;
    },
    [shops, excludeShopId, skipSeparationWhen],
  );

  const applySeparatedCoordinates = useCallback(
    (coords: { lat: number; lng: number }) => {
      clearErrors(["lat", "lng"] as F[]);
      const shift = shiftFor(coords);
      const next = shift ? { lat: shift.lat, lng: shift.lng } : coords;
      setPinShiftNotice(shift ? formatPinShiftNotice(shift) : null);
      setDraft((d) => ({ ...d, ...next }));
      return next;
    },
    [shiftFor, clearErrors],
  );

  const handleGeocodeApply = useCallback(
    (candidate: GeocodeCandidate) => {
      applySeparatedCoordinates({ lat: candidate.lat, lng: candidate.lng });
    },
    [applySeparatedCoordinates],
  );

  const handleCoordinatesBlur = useCallback(
    (e: FocusEvent<HTMLInputElement>) => {
      // Wait until focus leaves both coordinate inputs so editing lat does not shift before lng is typed.
      if (
        e.relatedTarget instanceof HTMLElement &&
        e.relatedTarget.dataset.coordInput === "true"
      ) {
        return;
      }
      const shift = shiftFor(draft);
      if (shift) {
        clearErrors(["lat", "lng"] as F[]);
        setPinShiftNotice(formatPinShiftNotice(shift));
        setDraft((d) => ({ ...d, lat: shift.lat, lng: shift.lng }));
      }
    },
    [shiftFor, draft, clearErrors],
  );

  const ensureSeparatedBeforeSave = useCallback(() => {
    const shift = shiftFor(draft);
    if (!shift) {
      return { lat: draft.lat, lng: draft.lng };
    }
    const notice = formatPinShiftNotice(shift);
    setPinShiftNotice(notice);
    // A save that succeeds closes the form, and the notice in it would go unread.
    toaster.create({ type: "info", title: notice });
    setDraft((d) => ({ ...d, lat: shift.lat, lng: shift.lng }));
    return { lat: shift.lat, lng: shift.lng };
  }, [shiftFor, draft]);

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
    pinShiftNotice,
    applySeparatedCoordinates,
    handleGeocodeApply,
    handleCoordinatesBlur,
    ensureSeparatedBeforeSave,
  };
}
