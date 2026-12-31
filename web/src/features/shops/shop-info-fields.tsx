import { FieldError, FormField } from "@/components/form-field.tsx";
import { SegmentedPicker } from "@/components/segmented-picker.tsx";
import { CATEGORY_OPTIONS } from "@/features/categories/categories.ts";
import { AddressGeocodeControl } from "@/features/map/address-geocode-control.tsx";
import type { GeocodeCandidate } from "@/features/map/geocode.ts";
import { BusinessHoursEditor } from "@/features/shops/business-hours-editor.tsx";
import type { BusinessHours } from "@/features/shops/business-hours.ts";
import {
  ShopLinkRow,
  ShopLinksEditor,
} from "@/features/shops/shop-links-editor.tsx";
import { TagSelector } from "@/features/shops/tag-chips.tsx";
import { WishLevelSelect } from "@/features/shops/wish-level-select.tsx";
import { Box } from "@chakra-ui/react";
import type { AddShopCommand, Tag } from "./api/use-shops.ts";
import {
  SHOP_NAME_KANA_MAX_LENGTH,
  type AddShopField,
} from "./shop-field-errors.ts";
import { FieldLabel, FormInput } from "./shop-form-controls.tsx";
import { SHOP_LINKS_UNAVAILABLE } from "./shop-links.ts";
import type { WishLevel } from "./status.ts";

type ErrorOf = (field: AddShopField) => string | undefined;

function RequiredMark() {
  return (
    <Box as="span" color="nm.shu">
      *
    </Box>
  );
}

export function ShopClassificationFields({
  category,
  tags,
  tagIds,
  wishLevel,
  setCategory,
  onTagsChange,
  onWishLevelChange,
  errorOf,
}: {
  category: AddShopCommand["category"] | undefined;
  tags: Tag[] | undefined;
  tagIds: string[];
  wishLevel: WishLevel | "" | undefined;
  setCategory: (category: AddShopCommand["category"]) => void;
  onTagsChange: (ids: string[]) => void;
  onWishLevelChange: (level: WishLevel | "") => void;
  errorOf: ErrorOf;
}) {
  return (
    <>
      <FormField
        gridColumn="span 2"
        label={
          <FieldLabel>
            カテゴリ <RequiredMark />
          </FieldLabel>
        }
        error={errorOf("category")}
      >
        <SegmentedPicker
          label="カテゴリ"
          options={CATEGORY_OPTIONS}
          value={category}
          onChange={setCategory}
          required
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
            selectedIds={tagIds}
            category={category}
            onChange={onTagsChange}
          />
        </FormField>
      )}

      <FormField
        gridColumn="span 2"
        label={<FieldLabel>気になる度</FieldLabel>}
        error={errorOf("wishLevel")}
      >
        {wishLevel === undefined ? (
          <Box fontSize="sm" color="nm.inkMuted">
            現在の気になる度を確認できないため変更できません
          </Box>
        ) : (
          <WishLevelSelect value={wishLevel} onChange={onWishLevelChange} />
        )}
      </FormField>
    </>
  );
}

type Identity = Pick<
  AddShopCommand,
  | "name"
  | "nameKana"
  | "address"
  | "googlePlaceId"
  | "lat"
  | "lng"
  | "openedAt"
  | "closedAt"
>;

type FieldChange<Draft> = {
  [K in keyof Draft]-?: [key: K, value: Draft[K]];
}[keyof Draft];

type FieldsProps<Draft> = {
  draft: Draft;
  set: (...change: FieldChange<Draft>) => void;
  errorOf: ErrorOf;
};

export function ShopIdentityFields({
  draft,
  set,
  errorOf,
  mode,
  onGeocodeApply,
  onCoordinatesBlur,
  pinShiftNotice,
}: FieldsProps<Identity> & {
  mode: "add" | "edit";
  onGeocodeApply: (candidate: GeocodeCandidate) => void;
  onCoordinatesBlur?: (e: React.FocusEvent<HTMLInputElement>) => void;
  pinShiftNotice?: string | null;
}) {
  const coordinateValue = (value: number) =>
    Number.isFinite(value) ? value : "";
  return (
    <>
      <FormField
        gridColumn="span 2"
        label={
          <FieldLabel forInput>
            店名 <RequiredMark />
          </FieldLabel>
        }
        error={errorOf("name")}
      >
        <FormInput value={draft.name} onChange={(v) => set("name", v)} />
      </FormField>
      <FormField
        gridColumn="span 2"
        label={<FieldLabel forInput>読み（ひらがな）</FieldLabel>}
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
        label={<FieldLabel forInput>住所</FieldLabel>}
        error={errorOf("address")}
      >
        <FormInput value={draft.address} onChange={(v) => set("address", v)} />
        <AddressGeocodeControl
          address={draft.address}
          coordsKey={`${draft.lat},${draft.lng}`}
          onApply={onGeocodeApply}
          canPickOnMap={mode === "add"}
        />
      </FormField>
      <FormField
        gridColumn="span 2"
        label={<FieldLabel forInput>Google Place ID</FieldLabel>}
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
          <FieldLabel forInput>
            緯度 <RequiredMark />
          </FieldLabel>
        }
        error={errorOf("lat")}
      >
        <FormInput
          value={coordinateValue(draft.lat)}
          onChange={(v) => set("lat", parseFloat(v))}
          onBlur={onCoordinatesBlur}
          coordInput
          mono
          type="number"
          step={0.000001}
        />
      </FormField>
      <FormField
        label={
          <FieldLabel forInput>
            経度 <RequiredMark />
          </FieldLabel>
        }
        error={errorOf("lng")}
      >
        <FormInput
          value={coordinateValue(draft.lng)}
          onChange={(v) => set("lng", parseFloat(v))}
          onBlur={onCoordinatesBlur}
          coordInput
          mono
          type="number"
          step={0.000001}
        />
      </FormField>
      {pinShiftNotice && (
        <Box
          gridColumn="span 2"
          role="status"
          px="10px"
          py="8px"
          fontSize="12px"
          color="nm.ink"
          bg="rgba(184, 137, 71, 0.12)"
          border="1px solid"
          borderColor="nm.kincha"
          borderRadius="nmMd"
        >
          {pinShiftNotice}
        </Box>
      )}
      <FormField
        label={<FieldLabel forInput>開店日</FieldLabel>}
        error={errorOf("openedAt")}
      >
        <FormInput
          ariaLabel="開店日"
          value={draft.openedAt ?? ""}
          onChange={(v) => set("openedAt", v || undefined)}
          mono
          type="date"
        />
      </FormField>
      <FormField
        label={<FieldLabel forInput>閉店日</FieldLabel>}
        error={errorOf("closedAt")}
      >
        <FormInput
          ariaLabel="閉店日"
          value={draft.closedAt ?? ""}
          onChange={(v) => set("closedAt", v || undefined)}
          mono
          type="date"
        />
      </FormField>
    </>
  );
}

export function ShopHoursAndLinksFields({
  draft,
  set,
  errorOf,
  linksUnavailable = false,
}: FieldsProps<{
  businessHours?: BusinessHours;
  links: ShopLinkRow[];
}> & { linksUnavailable?: boolean }) {
  return (
    <>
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
        {linksUnavailable ? (
          <Box fontSize="sm" color="nm.inkMuted">
            {SHOP_LINKS_UNAVAILABLE}
          </Box>
        ) : (
          <ShopLinksEditor
            links={draft.links}
            onChange={(links) => set("links", links)}
          />
        )}
        <FieldError error={errorOf("links")} />
      </Box>
    </>
  );
}
