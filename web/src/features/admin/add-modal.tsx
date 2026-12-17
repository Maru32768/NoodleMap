import { FieldError, FormField } from "@/components/form-field.tsx";
import { ModalDialog } from "@/components/modal-dialog.tsx";
import { SegmentedPicker } from "@/components/segmented-picker.tsx";
import { Button } from "@/components/ui/button.tsx";
import { toaster } from "@/components/ui/toaster.tsx";
import { useRevealFirstError } from "@/components/use-reveal-first-error.ts";
import { CATEGORY_OPTIONS } from "@/features/categories/categories.ts";
import { AddressGeocodeControl } from "@/features/map/address-geocode-control.tsx";
import {
  fetchGeocode,
  type GeocodeCandidate,
} from "@/features/map/geocode.ts";
import {
  GooglePlaceFinder,
  type PlaceSuggestion,
} from "@/features/map/google-place-finder.tsx";
import {
  AddShopCommand,
  Shop,
  useShops,
  useTags,
} from "@/features/shops/api/use-shops.ts";
import { BusinessHoursEditor } from "@/features/shops/business-hours-editor.tsx";
import type { BusinessHours } from "@/features/shops/business-hours.ts";
import {
  AddShopField,
  clearShopFieldErrors,
  SHOP_NAME_KANA_MAX_LENGTH,
  ShopFieldErrors,
  toShopFieldErrors,
} from "@/features/shops/shop-field-errors.ts";
import {
  ShopLinkRow,
  ShopLinksEditor,
} from "@/features/shops/shop-links-editor.tsx";
import {
  findShopLinkProblem,
  savableShopLinks,
} from "@/features/shops/shop-links.ts";
import { TagSelector } from "@/features/shops/tag-chips.tsx";
import { WishLevelSelect } from "@/features/shops/wish-level-select.tsx";
import { invalidRequestFieldErrors } from "@/utils/request.ts";
import {
  SHOP_ADD_FAILED_TITLE,
  shopFieldErrorMessage,
  shopLinkProblemMessage,
  toastApiError,
  toastError,
  toastShopFieldErrors,
} from "@/utils/toast.ts";
import { Box, Input } from "@chakra-ui/react";
import { ComponentType, useCallback, useEffect, useRef, useState } from "react";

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

function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <Box
      as="label"
      display="block"
      fontFamily="mono"
      fontSize="10px"
      letterSpacing="0.15em"
      textTransform="uppercase"
      color="nm.inkMuted"
      mb="5px"
    >
      {children}
    </Box>
  );
}

function FormInput({
  value,
  onChange,
  mono,
  type,
  step,
  placeholder,
  maxLength,
}: {
  value: string | number;
  onChange: (v: string) => void;
  mono?: boolean;
  type?: string;
  step?: number;
  placeholder?: string;
  maxLength?: number;
}) {
  return (
    <Input
      value={value}
      onChange={(e) => onChange(e.target.value)}
      type={type}
      step={step}
      placeholder={placeholder}
      maxLength={maxLength}
      w="100%"
      px="12px"
      py="8px"
      h="auto"
      bg="nm.bg"
      border="1px solid"
      borderColor="nm.line"
      borderRadius="nmMd"
      fontSize="13px"
      fontFamily={mono ? "mono" : "body"}
      color="nm.ink"
      _focus={{ borderColor: "nm.shu", bg: "white", boxShadow: "none" }}
      // Field.Root marks the input invalid; the borderColor above would hide it.
      _invalid={{ borderColor: "border.error" }}
    />
  );
}

export function AddModal({
  open,
  onClose,
  onAdded,
  initialLatLng,
  PlaceFinder = GooglePlaceFinder,
}: AddModalProps) {
  const [placeSelection, setPlaceSelection] = useState<PlaceSuggestion | null>(
    null,
  );
  const [placeGeocode, setPlaceGeocode] = useState<
    | { status: "idle" }
    | { status: "loading" }
    | { status: "matched"; title: string }
    | { status: "empty" }
  >({ status: "idle" });
  const placeGeocodeSeqRef = useRef(0);
  useEffect(
    () => () => {
      placeGeocodeSeqRef.current += 1;
    },
    [],
  );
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
  const [fieldErrors, setFieldErrors] = useState<ShopFieldErrors<AddShopField>>(
    {},
  );

  const errorOf = (field: AddShopField) => {
    const type = fieldErrors[field];
    return type && shopFieldErrorMessage(field, type);
  };

  const { ref: formRef, reveal: revealFirstError } =
    useRevealFirstError<HTMLDivElement>();

  const clearErrors = (fields: readonly AddShopField[]) =>
    setFieldErrors((errors) => clearShopFieldErrors(errors, fields));

  // Editing a field clears its server-side error.
  const set = <K extends keyof AddDraft>(k: K, v: AddDraft[K]) => {
    if (k === "lat" || k === "lng") {
      placeGeocodeSeqRef.current += 1;
      setPlaceGeocode({ status: "idle" });
    }
    setDraft((d) => ({ ...d, [k]: v }));
    clearErrors([k]);
  };

  const draftTagIds = draft.tagIds;
  const setCategory = useCallback(
    (category: AddDraft["category"]) => {
      const fitsCategory = (tagId: string) => {
        const tag = tags?.find((candidate) => candidate.id === tagId);
        return !tag?.category || tag.category === category;
      };
      // Tags that do not fit stay chosen but hidden, so switching back keeps
      // them; saving drops them, and with them their error.
      setDraft((d) => ({ ...d, category }));
      const cleared: AddShopField[] = (draftTagIds ?? []).every(fitsCategory)
        ? ["category"]
        : ["category", "tagIds"];
      setFieldErrors((errors) => clearShopFieldErrors(errors, cleared));
    },
    [tags, draftTagIds],
  );

  const handleSelectPlaceId = (res: PlaceSuggestion) => {
    setPlaceSelection(res);
    clearErrors(["googlePlaceId"]);
    setDraft((d) => ({
      ...d,
      googlePlaceId: res.placeId,
    }));

    const seq = ++placeGeocodeSeqRef.current;
    const query = res.secondaryText?.trim();
    if (!query) {
      setPlaceGeocode({ status: "idle" });
      return;
    }
    setPlaceGeocode({ status: "loading" });
    void fetchGeocode(query).then((geoRes) => {
      if (seq !== placeGeocodeSeqRef.current) {
        return;
      }
      if (!geoRes.ok) {
        setPlaceGeocode({ status: "idle" });
        toastApiError(geoRes.error);
        return;
      }
      const first = geoRes.data[0];
      if (!first) {
        setPlaceGeocode({ status: "empty" });
        return;
      }
      clearErrors(["lat", "lng"]);
      setDraft((d) => ({
        ...d,
        lat: first.lat,
        lng: first.lng,
      }));
      setPlaceGeocode({ status: "matched", title: first.title });
    });
  };

  const handleGeocodeApply = (candidate: GeocodeCandidate) => {
    placeGeocodeSeqRef.current += 1;
    setPlaceGeocode({ status: "idle" });
    clearErrors(["lat", "lng"]);
    setDraft((d) => ({
      ...d,
      lat: candidate.lat,
      lng: candidate.lng,
    }));
  };

  const handleMapClick = (latlng: { lat: number; lng: number }) => {
    placeGeocodeSeqRef.current += 1;
    setPlaceGeocode({ status: "idle" });
    clearErrors(["lat", "lng"]);
    setDraft((d) => ({
      ...d,
      lat: Number(latlng.lat.toFixed(6)),
      lng: Number(latlng.lng.toFixed(6)),
    }));
  };

  const hasInput = (field: AddShopField) =>
    FIELDS_WITH_INPUT.includes(field) && (field !== "tagIds" || !!tags);

  const handleSave = async () => {
    const problem = findShopLinkProblem(draft.links);
    if (problem) {
      toastError(shopLinkProblemMessage(problem));
      return;
    }
    const links = savableShopLinks(draft.links);
    setFieldErrors({});
    setSaving(true);
    try {
      // A blank Place ID (Places unavailable or a shop entered by hand) is sent as "", which
      // the server stores as none; older servers still require the field.
      const result = await addShop({
        ...draft,
        googlePlaceId: draft.googlePlaceId?.trim() ?? "",
        // Tags hidden by the chosen カテゴリ.
        tagIds: draft.tagIds?.filter((tagId) => {
          const tag = tags?.find((candidate) => candidate.id === tagId);
          return !tag?.category || tag.category === draft.category;
        }),
        links: links.length > 0 ? links : undefined,
      });
      if (!result.ok) {
        const errors = invalidRequestFieldErrors(result.error.body);
        if (!errors) {
          toastApiError(result.error, { fallbackTitle: SHOP_ADD_FAILED_TITLE });
          return;
        }
        const shown = errors.filter((e) => hasInput(e.field));
        if (shown.length > 0) {
          setFieldErrors(toShopFieldErrors(shown));
          revealFirstError();
        }
        toastShopFieldErrors(
          SHOP_ADD_FAILED_TITLE,
          errors.filter((e) => !hasInput(e.field)),
        );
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
          <Button
            variant="plain"
            px="14px"
            py="9px"
            h="auto"
            minH="auto"
            fontSize="13px"
            fontWeight={500}
            rounded="nmMd"
            bg="nm.paper"
            color="nm.inkMuted"
            border="1px solid"
            borderColor="nm.line"
            _hover={{ borderColor: "nm.ink", color: "nm.ink" }}
            disabled={saving}
            onClick={onClose}
          >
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
            {placeSelection ? (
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
                    {placeSelection.mainText}
                  </Box>
                  <Box
                    fontSize="11px"
                    fontFamily="mono"
                    color="nm.inkMuted"
                    mt="2px"
                  >
                    Place ID:{placeSelection.placeId}
                  </Box>
                  {placeGeocode.status === "loading" && (
                    <Box fontSize="11px" color="nm.inkMuted" mt="2px">
                      候補の住所から座標を取得中...
                    </Box>
                  )}
                  {placeGeocode.status === "matched" && (
                    <Box fontSize="11px" color="nm.inkMuted" mt="2px">
                      取得:{placeGeocode.title}(出典:国土地理院)
                    </Box>
                  )}
                  {placeGeocode.status === "empty" && (
                    <Box fontSize="11px" color="nm.shuDeep" mt="2px">
                      候補の住所から座標を取得できませんでした。住所から取得するか、右の地図をクリックしてください。
                    </Box>
                  )}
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
                    Google Place IDは右の検索欄から選んで入力できます
                  </Box>
                </Box>
              </Box>
            )}

            <Box display="grid" gridTemplateColumns="1fr 1fr" gap="14px">
              <FormField
                gridColumn="span 2"
                label={<FieldLabel>カテゴリ</FieldLabel>}
                error={errorOf("category")}
              >
                <SegmentedPicker
                  label="カテゴリ"
                  options={CATEGORY_OPTIONS}
                  value={draft.category}
                  onChange={setCategory}
                />
              </FormField>

              {tags && (
                <FormField
                  gridColumn="span 2"
                  label={<FieldLabel>タグ</FieldLabel>}
                  error={errorOf("tagIds")}
                >
                  <TagSelector
                    tags={tags}
                    selectedIds={draft.tagIds ?? []}
                    category={draft.category}
                    onChange={(ids) => set("tagIds", ids)}
                  />
                </FormField>
              )}

              <FormField
                gridColumn="span 2"
                label={<FieldLabel>気になる度</FieldLabel>}
                error={errorOf("wishLevel")}
              >
                <WishLevelSelect
                  value={draft.wishLevel ?? ""}
                  onChange={(v) => set("wishLevel", v || undefined)}
                />
              </FormField>

              <FormField
                gridColumn="span 2"
                label={
                  <FieldLabel>
                    店名{" "}
                    <Box as="span" color="nm.shu">
                      *
                    </Box>
                  </FieldLabel>
                }
                error={errorOf("name")}
              >
                <FormInput
                  value={draft.name}
                  onChange={(v) => set("name", v)}
                />
              </FormField>
              <FormField
                gridColumn="span 2"
                label={<FieldLabel>読み（ひらがな）</FieldLabel>}
                error={errorOf("nameKana")}
              >
                <FormInput
                  value={draft.nameKana ?? ""}
                  onChange={(v) => set("nameKana", v)}
                  maxLength={SHOP_NAME_KANA_MAX_LENGTH}
                />
              </FormField>
              <FormField
                gridColumn="span 2"
                label={<FieldLabel>住所</FieldLabel>}
                error={errorOf("address")}
              >
                <FormInput
                  value={draft.address}
                  onChange={(v) => set("address", v)}
                />
                <AddressGeocodeControl
                  address={draft.address}
                  coordsKey={`${draft.lat},${draft.lng}`}
                  onApply={handleGeocodeApply}
                  canPickOnMap
                />
              </FormField>
              <FormField
                gridColumn="span 2"
                label={<FieldLabel>Google Place ID</FieldLabel>}
                error={errorOf("googlePlaceId")}
              >
                <FormInput
                  value={draft.googlePlaceId ?? ""}
                  onChange={(v) => set("googlePlaceId", v)}
                  mono
                  placeholder="ChIJ..."
                />
              </FormField>
              <FormField
                label={
                  <FieldLabel>
                    緯度{" "}
                    <Box as="span" color="nm.shu">
                      *
                    </Box>
                  </FieldLabel>
                }
                error={errorOf("lat")}
              >
                <FormInput
                  value={draft.lat || ""}
                  onChange={(v) => set("lat", parseFloat(v) || 0)}
                  mono
                  type="number"
                  step={0.000001}
                />
              </FormField>
              <FormField
                label={
                  <FieldLabel>
                    経度{" "}
                    <Box as="span" color="nm.shu">
                      *
                    </Box>
                  </FieldLabel>
                }
                error={errorOf("lng")}
              >
                <FormInput
                  value={draft.lng || ""}
                  onChange={(v) => set("lng", parseFloat(v) || 0)}
                  mono
                  type="number"
                  step={0.000001}
                />
              </FormField>
              <FormField
                label={<FieldLabel>開店日</FieldLabel>}
                error={errorOf("openedAt")}
              >
                <FormInput
                  value={draft.openedAt ?? ""}
                  onChange={(v) => set("openedAt", v || undefined)}
                  mono
                  type="date"
                />
              </FormField>
              <FormField
                label={<FieldLabel>閉店日</FieldLabel>}
                error={errorOf("closedAt")}
              >
                <FormInput
                  value={draft.closedAt ?? ""}
                  onChange={(v) => set("closedAt", v || undefined)}
                  mono
                  type="date"
                />
              </FormField>
              <Box gridColumn="span 2">
                <FieldLabel>営業時間</FieldLabel>
                <BusinessHoursEditor
                  value={draft.businessHours}
                  onChange={(hours) => set("businessHours", hours)}
                />
                <FieldError error={errorOf("businessHours")} />
              </Box>
              <Box gridColumn="span 2">
                <FieldLabel>リンク（公式サイト・SNS・予約）</FieldLabel>
                <ShopLinksEditor
                  links={draft.links}
                  onChange={(links) => set("links", links)}
                />
                <FieldError error={errorOf("links")} />
              </Box>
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
                  Number.isFinite(draft.lat) &&
                  Number.isFinite(draft.lng) &&
                  draft.lat >= -90 &&
                  draft.lat <= 90 &&
                  draft.lng >= -180 &&
                  draft.lng <= 180 &&
                  draft.lat !== 0 &&
                  draft.lng !== 0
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
