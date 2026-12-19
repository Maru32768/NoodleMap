import { ModalDialog } from "@/components/modal-dialog.tsx";
import { Button } from "@/components/ui/button.tsx";
import { toaster } from "@/components/ui/toaster.tsx";
import type { GeocodeCandidate } from "@/features/map/geocode.ts";
import {
  GooglePlaceFinder,
  type PlaceSuggestion,
} from "@/features/map/google-place-finder.tsx";
import { isValidLatLng } from "@/features/map/lat-lng.ts";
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
  ShopClassificationFields,
  ShopHoursAndLinksFields,
  ShopIdentityFields,
} from "@/features/shops/shop-info-fields.tsx";
import { ShopLinkRow } from "@/features/shops/shop-links-editor.tsx";
import {
  findShopLinkProblem,
  savableShopLinks,
} from "@/features/shops/shop-links.ts";
import { tagFitsCategory } from "@/features/shops/shop-tags.ts";
import { useShopFieldErrors } from "@/features/shops/use-shop-field-errors.ts";
import { invalidRequestFieldErrors } from "@/utils/request.ts";
import {
  SHOP_ADD_FAILED_TITLE,
  shopLinkProblemMessage,
  toastApiError,
  toastError,
} from "@/utils/toast.ts";
import { Box } from "@chakra-ui/react";
import { ComponentType, useCallback, useState } from "react";

type AddDraft = Omit<AddShopCommand, "businessHours" | "links"> & {
  businessHours?: BusinessHours;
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
    onSelect: (res: PlaceSuggestion) => void;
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
  const [draft, setDraft] = useState<AddDraft>(() => ({
    name: "",
    address: "",
    lat: initialLatLng?.lat ?? 0,
    lng: initialLatLng?.lng ?? 0,
    googlePlaceId: "",
    openedAt: undefined,
    closedAt: undefined,
    businessHours: undefined,
    category: "ramen",
    tagIds: [],
    links: [],
  }));
  const { tags } = useTags();
  const { addShop } = useShops();
  const [saving, setSaving] = useState(false);

  const { formRef, errorOf, clearErrors, resetErrors, showErrors } =
    useShopFieldErrors({
      fieldsWithInput: FIELDS_WITH_INPUT,
      tagsAvailable: !!tags,
      title: SHOP_ADD_FAILED_TITLE,
    });

  const set = <K extends keyof AddDraft>(k: K, v: AddDraft[K]) => {
    setDraft((d) => ({ ...d, [k]: v }));
    clearErrors([k]);
  };

  const draftTagIds = draft.tagIds;
  const setCategory = useCallback(
    (category: AddDraft["category"]) => {
      const fitsCategory = (tagId: string) => {
        const tag = tags?.find((candidate) => candidate.id === tagId);
        return tagFitsCategory(tag, category);
      };
      // Tags that do not fit stay chosen but hidden, so switching back keeps
      // them; saving drops them, and with them their error.
      setDraft((d) => ({ ...d, category }));
      const cleared: AddShopField[] = (draftTagIds ?? []).every(fitsCategory)
        ? ["category"]
        : ["category", "tagIds"];
      clearErrors(cleared);
    },
    [tags, draftTagIds, clearErrors],
  );

  const handleSelectPlaceId = (res: PlaceSuggestion) => {
    clearErrors(["googlePlaceId"]);
    setDraft((d) => ({
      ...d,
      googlePlaceId: res.placeId,
    }));
  };

  const handleGeocodeApply = (candidate: GeocodeCandidate) => {
    clearErrors(["lat", "lng"]);
    setDraft((d) => ({
      ...d,
      lat: candidate.lat,
      lng: candidate.lng,
    }));
  };

  const handleMapClick = (latlng: { lat: number; lng: number }) => {
    clearErrors(["lat", "lng"]);
    setDraft((d) => ({
      ...d,
      lat: Number(latlng.lat.toFixed(6)),
      lng: Number(latlng.lng.toFixed(6)),
    }));
  };

  const placeId = draft.googlePlaceId?.trim();

  const handleSave = async () => {
    const problem = findShopLinkProblem(draft.links);
    if (problem) {
      toastError(shopLinkProblemMessage(problem));
      return;
    }
    const links = savableShopLinks(draft.links);
    resetErrors();
    setSaving(true);
    try {
      // A blank Place ID (Places unavailable or a shop entered by hand) is sent as "", which
      // the server stores as none; older servers still require the field.
      const result = await addShop({
        ...draft,
        googlePlaceId: draft.googlePlaceId?.trim() ?? "",
        tagIds: draft.tagIds?.filter((tagId) => {
          const tag = tags?.find((candidate) => candidate.id === tagId);
          return tagFitsCategory(tag, draft.category);
        }),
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
    draft.name.trim() !== "" && draft.lat !== 0 && draft.lng !== 0;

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
                draft={draft}
                set={set}
                errorOf={errorOf}
                mode="add"
                onGeocodeApply={handleGeocodeApply}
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
                  isValidLatLng(draft) && draft.lat !== 0 && draft.lng !== 0
                    ? { lat: draft.lat, lng: draft.lng }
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
