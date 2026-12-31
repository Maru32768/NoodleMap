import { ModalDialog } from "@/components/modal-dialog.tsx";
import { Button } from "@/components/ui/button.tsx";
import { toaster } from "@/components/ui/toaster.tsx";
import { GooglePlaceFinder } from "@/features/map/google-place-finder.tsx";
import { isValidLatLng } from "@/features/map/lat-lng.ts";
import {
  formatPinShiftNotice,
  roundCoordinate,
  separateShopPin,
} from "@/features/map/pin-separation.ts";
import {
  AddShopCommand,
  Shop,
  useShops,
  useTags,
} from "@/features/shops/api/use-shops.ts";
import type { BusinessHours } from "@/features/shops/business-hours.ts";
import { AddShopField } from "@/features/shops/shop-field-errors.ts";
import { quietButtonProps } from "@/features/shops/shop-form-controls.tsx";
import {
  sanitizeShopTagIds,
  useShopFormDraft,
  validateShopLinksOrToast,
} from "@/features/shops/shop-form-draft.ts";
import {
  ShopClassificationFields,
  ShopHoursAndLinksFields,
  ShopIdentityFields,
} from "@/features/shops/shop-info-fields.tsx";
import { ShopLinkRow } from "@/features/shops/shop-links-editor.tsx";
import { invalidRequestFieldErrors } from "@/utils/request.ts";
import { SHOP_ADD_FAILED_TITLE, toastApiError } from "@/utils/toast.ts";
import { Box } from "@chakra-ui/react";
import { ComponentType, useState } from "react";

type AddDraft = Omit<
  AddShopCommand,
  "businessHours" | "category" | "links" | "tagIds" | "googlePlaceId"
> & {
  // No default: one left unnoticed would save an うどん shop as ラーメン.
  category?: AddShopCommand["category"];
  googlePlaceId: string;
  businessHours?: BusinessHours;
  tagIds: string[];
  links: ShopLinkRow[];
};

// Fields this form has an input for; an error on any other field is toasted.
const FIELDS_WITH_INPUT: readonly AddShopField[] = [
  "category",
  "tagIds",
  "name",
  "nameKana",
  "address",
  "googlePlaceId",
  "lat",
  "lng",
  "openedAt",
  "closedAt",
  "businessHours",
  "links",
  "wishLevel",
];

interface AddModalProps {
  open: boolean;
  onClose: () => void;
  /** Called with the saved shop, just before onClose. */
  onAdded?: (shop: Shop) => void;
  /** Prefills coordinates, and the Google Place ID search starts there. */
  initialLatLng?: { lat: number; lng: number };
  // Replaceable because its WebGL map cannot render in jsdom tests.
  PlaceFinder?: ComponentType<{
    onSelect: (placeId: string) => void;
    pin?: { lat: number; lng: number } | null;
    onMapClick?: (latlng: { lat: number; lng: number }) => void;
    near?: { lat: number; lng: number };
  }>;
}

export function AddModal({
  open,
  onClose,
  onAdded,
  initialLatLng,
  PlaceFinder = GooglePlaceFinder,
}: AddModalProps) {
  const { tags } = useTags();
  const { shops, addShop } = useShops();
  const [saving, setSaving] = useState(false);
  const [coordsTouched, setCoordsTouched] = useState(false);

  const initialSeparation =
    !coordsTouched && initialLatLng && shops
      ? separateShopPin(initialLatLng, shops)
      : null;

  const {
    draft,
    setDraft,
    formRef,
    errorOf,
    clearErrors,
    resetErrors,
    showErrors,
    set: setDraftField,
    setCategory,
    pinShiftNotice: draftPinShiftNotice,
    applySeparatedCoordinates,
    handleGeocodeApply: applyGeocode,
    handleCoordinatesBlur,
    ensureSeparatedBeforeSave,
  } = useShopFormDraft<AddDraft, AddShopField>({
    initialDraft: {
      name: "",
      address: "",
      lat: initialLatLng?.lat ?? Number.NaN,
      lng: initialLatLng?.lng ?? Number.NaN,
      googlePlaceId: "",
      openedAt: undefined,
      closedAt: undefined,
      businessHours: undefined,
      category: undefined,
      tagIds: [],
      links: [],
    },
    tags,
    shops,
    fieldsWithInput: FIELDS_WITH_INPUT,
    errorTitle: SHOP_ADD_FAILED_TITLE,
  });

  const effectiveDraft = initialSeparation?.shifted
    ? { ...draft, lat: initialSeparation.lat, lng: initialSeparation.lng }
    : draft;
  const pinShiftNotice = initialSeparation?.shifted
    ? formatPinShiftNotice(initialSeparation)
    : draftPinShiftNotice;

  const set: typeof setDraftField = (k, v) => {
    if (k === "lat" || k === "lng") {
      setCoordsTouched(true);
      if (initialSeparation?.shifted) {
        setDraft((d) => ({
          ...d,
          lat: initialSeparation.lat,
          lng: initialSeparation.lng,
          [k]: v,
        }));
        clearErrors(["lat", "lng"]);
        return;
      }
    }
    setDraftField(k, v);
  };

  const handleGeocodeApply: typeof applyGeocode = (candidate) => {
    setCoordsTouched(true);
    applyGeocode(candidate);
  };

  const handleSelectPlaceId = (placeId: string) => {
    clearErrors(["googlePlaceId"]);
    setDraft((d) => ({
      ...d,
      googlePlaceId: placeId,
    }));
  };

  const handleMapClick = (latlng: { lat: number; lng: number }) => {
    setCoordsTouched(true);
    applySeparatedCoordinates({
      lat: roundCoordinate(latlng.lat),
      lng: roundCoordinate(latlng.lng),
    });
  };

  const placeId = effectiveDraft.googlePlaceId.trim();

  const handleSave = async () => {
    const { category } = effectiveDraft;
    if (!category) {
      return;
    }
    const links = validateShopLinksOrToast(effectiveDraft.links);
    if (!links) {
      return;
    }
    const coords = coordsTouched
      ? ensureSeparatedBeforeSave()
      : { lat: effectiveDraft.lat, lng: effectiveDraft.lng };
    resetErrors();
    setSaving(true);
    try {
      // A blank Place ID (Places unavailable or a shop entered by hand) is sent as "", which
      // the server stores as none; older servers still require the field.
      const result = await addShop({
        ...effectiveDraft,
        lat: coords.lat,
        lng: coords.lng,
        category,
        googlePlaceId: effectiveDraft.googlePlaceId.trim(),
        tagIds: sanitizeShopTagIds(effectiveDraft.tagIds, category, tags),
        links: links.length > 0 ? links : undefined,
      });
      if (!result.ok) {
        const errors = invalidRequestFieldErrors(result.error.body);
        if (!errors) {
          toastApiError(result.error, { fallbackTitle: SHOP_ADD_FAILED_TITLE });
          return;
        }
        showErrors(errors);
        return;
      }

      onAdded?.(result.data);
      onClose();
      toaster.success({ description: "店舗を追加しました" });
    } finally {
      setSaving(false);
    }
  };

  const canSave =
    effectiveDraft.category !== undefined &&
    effectiveDraft.name.trim() !== "" &&
    Number.isFinite(effectiveDraft.lat) &&
    Number.isFinite(effectiveDraft.lng);

  return (
    <ModalDialog
      open={open}
      // Closing while a save is in flight would drop its errors.
      onOpenChange={(o) => !o && !saving && onClose()}
      width="100%"
      maxWidth="1040px"
      height={{ md: "90vh" }}
      // Google Place ID predictions must not show near a non-Google map, such as the admin page's map behind.
      backdropProps={{ bg: "nm.bg", backdropFilter: "none" }}
      title="新しい店舗を追加"
      subtitle="ADD NEW SHOP"
      icon={
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2.5}
          strokeLinecap="round"
          width={18}
          height={18}
        >
          <line x1="12" y1="5" x2="12" y2="19" />
          <line x1="5" y1="12" x2="19" y2="12" />
        </svg>
      }
      footer={
        <>
          <Button {...quietButtonProps} disabled={saving} onClick={onClose}>
            キャンセル
          </Button>
          <Button
            variant="plain"
            px="18px"
            py="9px"
            h="auto"
            minH="auto"
            fontSize="13px"
            fontWeight={600}
            rounded="nmMd"
            bg="nm.shu"
            color="white"
            opacity={!canSave || saving ? 0.6 : 1}
            _hover={{ bg: "nm.shuDeep" }}
            disabled={!canSave || saving}
            onClick={handleSave}
          >
            追加
          </Button>
        </>
      }
      bodyProps={{
        p: 0,
        overflow: { base: "auto", md: "hidden" },
        display: "flex",
        flexDirection: "column",
      }}
      contentProps={{
        animation: "adm-modal-in 0.16s cubic-bezier(0.2, 0.8, 0.2, 1)",
        // dvh: iOS toolbars must not push the footer off screen on mobile either.
        css: {
          "@supports (height: 100dvh)": {
            maxHeight: "calc(100dvh - 2rem)",
          },
          "@media (min-width: 48em)": {
            "@supports (height: 100dvh)": {
              height: "min(90vh, calc(100dvh - 2rem))",
            },
          },
        },
      }}
    >
      <>
        {/* Body: split layout */}
        <Box
          display={{ base: "flex", md: "grid" }}
          flexDirection="column"
          gridTemplateColumns={{ md: "1fr 1fr" }}
          flex={{ md: "1" }}
          minH={{ md: "0" }}
        >
          {/* Form pane */}
          <Box
            ref={formRef}
            px="22px"
            py="18px"
            borderRight={{ md: "1px solid" }}
            borderRightColor={{ md: "nm.lineFaint" }}
            overflowY={{ md: "auto" }}
            minH={{ md: "0" }}
          >
            {/* Place banner */}
            {placeId ? (
              <Box
                display="flex"
                alignItems="flex-start"
                gap="10px"
                p="12px"
                bg="rgba(107, 122, 60, 0.08)"
                border="1px solid"
                borderColor="nm.matcha"
                borderRadius="nmMd"
                mb="16px"
              >
                <Box
                  w="24px"
                  h="24px"
                  rounded="full"
                  bg="nm.matcha"
                  color="white"
                  display="grid"
                  placeItems="center"
                  flexShrink={0}
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={2.5}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    width={12}
                    height={12}
                  >
                    <path d="M5 12l5 5L20 7" />
                  </svg>
                </Box>
                <Box>
                  <Box fontSize="13px" fontWeight={600} color="nm.ink">
                    Google Place IDを設定しました
                  </Box>
                  <Box
                    fontSize="11px"
                    fontFamily="mono"
                    color="nm.inkMuted"
                    mt="2px"
                  >
                    Place ID:{placeId}
                  </Box>
                </Box>
              </Box>
            ) : (
              <Box
                display="flex"
                alignItems="flex-start"
                gap="10px"
                p="12px"
                bg="nm.bg"
                border="1px solid"
                borderColor="nm.line"
                borderRadius="nmMd"
                mb="16px"
              >
                <Box
                  w="24px"
                  h="24px"
                  rounded="full"
                  bg="nm.inkFaint"
                  color="white"
                  display="grid"
                  placeItems="center"
                  flexShrink={0}
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    width={12}
                    height={12}
                  >
                    <circle cx="11" cy="11" r="8" />
                    <line x1="21" y1="21" x2="16.65" y2="16.65" />
                  </svg>
                </Box>
                <Box>
                  <Box fontSize="13px" fontWeight={500} color="nm.inkMuted">
                    住所から座標を取得、または右の地図をクリック
                  </Box>
                  <Box fontSize="11px" color="nm.inkFaint" mt="2px">
                    Google Place IDは右の｢Google Place
                    ID検索｣から選んで入力できます
                  </Box>
                </Box>
              </Box>
            )}

            <Box display="grid" gridTemplateColumns="1fr 1fr" gap="14px">
              <ShopClassificationFields
                category={draft.category}
                tags={tags}
                tagIds={draft.tagIds ?? []}
                wishLevel={draft.wishLevel ?? ""}
                setCategory={setCategory}
                onTagsChange={(ids) => set("tagIds", ids)}
                onWishLevelChange={(v) => set("wishLevel", v || undefined)}
                errorOf={errorOf}
              />
              <ShopIdentityFields
                draft={effectiveDraft}
                set={set}
                errorOf={errorOf}
                mode="add"
                onGeocodeApply={handleGeocodeApply}
                onCoordinatesBlur={handleCoordinatesBlur}
                pinShiftNotice={pinShiftNotice}
              />
              <ShopHoursAndLinksFields
                draft={draft}
                set={set}
                errorOf={errorOf}
              />
            </Box>
          </Box>

          {/* Map pane */}
          <Box
            display="flex"
            flexDirection="column"
            h={{ base: "300px", md: "100%" }}
            minH={{ base: "240px", md: "0" }}
            flexShrink={0}
          >
            <Box
              px="16px"
              py="10px"
              borderBottom="1px solid"
              borderBottomColor="nm.lineFaint"
              fontFamily="mono"
              fontSize="10px"
              letterSpacing="0.15em"
              color="nm.inkMuted"
              textTransform="uppercase"
            >
              Google Place ID検索･地図で位置指定
            </Box>
            <Box flex="1" overflow="hidden">
              <PlaceFinder
                onSelect={handleSelectPlaceId}
                pin={
                  isValidLatLng(effectiveDraft)
                    ? { lat: effectiveDraft.lat, lng: effectiveDraft.lng }
                    : null
                }
                onMapClick={handleMapClick}
                near={initialLatLng}
              />
            </Box>
          </Box>
        </Box>
      </>
    </ModalDialog>
  );
}
