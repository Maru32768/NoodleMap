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
import {
  type FocusEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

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
  initialPinShiftNotice = null,
  tags,
  shops,
  excludeShopId,
  skipSeparationWhen,
  fieldsWithInput,
  errorTitle,
}: {
  initialDraft: D;
  initialPinShiftNotice?: string | null;
  tags: readonly Tag[] | undefined;
  shops?: readonly PinNeighbor[];
  excludeShopId?: string;
  skipSeparationWhen?: (coords: { lat: number; lng: number }) => boolean;
  fieldsWithInput: readonly F[];
  errorTitle: string;
}) {
  const [draft, setDraft] = useState<D>(initialDraft);
  const [pinShiftNotice, setPinShiftNotice] = useState<string | null>(
    initialPinShiftNotice,
  );
  const blurTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelPendingBlur = useCallback(() => {
    if (blurTimerRef.current !== null) {
      clearTimeout(blurTimerRef.current);
      blurTimerRef.current = null;
    }
  }, []);
  useEffect(() => cancelPendingBlur, [cancelPendingBlur]);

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
      cancelPendingBlur();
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

  const applySeparatedCoordinates = useCallback(
    (coords: { lat: number; lng: number }) => {
      cancelPendingBlur();
      clearErrors(["lat", "lng"] as F[]);
      if (!shops || !isValidLatLng(coords) || skipSeparationWhen?.(coords)) {
        setPinShiftNotice(null);
        setDraft((d) => ({ ...d, lat: coords.lat, lng: coords.lng }));
        return coords;
      }
      const separated = separateShopPin(coords, shops, { excludeShopId });
      setPinShiftNotice(
        separated.shifted ? formatPinShiftNotice(separated) : null,
      );
      setDraft((d) => ({ ...d, lat: separated.lat, lng: separated.lng }));
      return { lat: separated.lat, lng: separated.lng };
    },
    [shops, excludeShopId, skipSeparationWhen, clearErrors, cancelPendingBlur],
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
      if (!shops || !isValidLatLng(draft) || skipSeparationWhen?.(draft)) {
        return;
      }
      const snapshot = { lat: draft.lat, lng: draft.lng };
      cancelPendingBlur();
      // Defer past the mousedown/mouseup cycle so inserting the shift notice never moves a control mid-click.
      blurTimerRef.current = setTimeout(() => {
        blurTimerRef.current = null;
        const separated = separateShopPin(snapshot, shops, { excludeShopId });
        if (separated.shifted) {
          clearErrors(["lat", "lng"] as F[]);
          setPinShiftNotice(formatPinShiftNotice(separated));
          setDraft((d) =>
            d.lat === snapshot.lat && d.lng === snapshot.lng
              ? { ...d, lat: separated.lat, lng: separated.lng }
              : d,
          );
        }
      }, 0);
    },
    [shops, draft, excludeShopId, skipSeparationWhen, clearErrors, cancelPendingBlur],
  );

  const ensureSeparatedBeforeSave = useCallback(() => {
    cancelPendingBlur();
    if (!shops || !isValidLatLng(draft) || skipSeparationWhen?.(draft)) {
      return { lat: draft.lat, lng: draft.lng };
    }
    const separated = separateShopPin(draft, shops, { excludeShopId });
    if (separated.shifted) {
      setPinShiftNotice(formatPinShiftNotice(separated));
      setDraft((d) => ({ ...d, lat: separated.lat, lng: separated.lng }));
    }
    return { lat: separated.lat, lng: separated.lng };
  }, [shops, draft, excludeShopId, skipSeparationWhen, cancelPendingBlur]);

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
