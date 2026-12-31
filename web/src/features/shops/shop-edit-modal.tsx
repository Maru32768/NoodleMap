import { FormField } from "@/components/form-field.tsx";
import { LoadableButton } from "@/components/loadable-button.tsx";
import { ModalDialog } from "@/components/modal-dialog.tsx";
import { Button } from "@/components/ui/button.tsx";
import { toaster } from "@/components/ui/toaster.tsx";
import { useRefuseFileDrop } from "@/components/use-refuse-file-drop.ts";
import { CategorySlug } from "@/features/categories/categories.ts";
import { CategoryIcon } from "@/features/map/category-icon.tsx";
import { MealRecordEditor } from "@/features/meal-records/meal-record-editor.tsx";
import { mealRecordInputProps } from "@/features/meal-records/meal-record-input-props.ts";
import {
  Shop,
  UpdateShopCommand,
  useShops,
  useTags,
} from "@/features/shops/api/use-shops.ts";
import type { BusinessHours } from "@/features/shops/business-hours.ts";
import { RateInput } from "@/features/shops/rate-input.tsx";
import {
  FieldErrorType,
  SHOP_PUBLIC_NOTE_MAX_LENGTH,
  UpdateShopField,
} from "@/features/shops/shop-field-errors.ts";
import {
  FieldLabel,
  FormInput,
  quietButtonProps,
} from "@/features/shops/shop-form-controls.tsx";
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
import {
  newLinkRow,
  ShopLinkRow,
} from "@/features/shops/shop-links-editor.tsx";
import {
  canReplaceShopLinks,
  savableShopLinks,
  SHOP_LINKS_UNAVAILABLE,
  ShopLinkInput,
} from "@/features/shops/shop-links.ts";
import type { WishLevel } from "@/features/shops/status.ts";
import { useLongPressCopy } from "@/features/shops/use-long-press-copy.ts";
import { invalidRequestFieldErrors, isApiNotFound } from "@/utils/request.ts";
import { exceedsTextLimit } from "@/utils/text-limit.ts";
import {
  mealRecordFieldErrorMessage,
  SHOP_ALREADY_DELETED_TITLE,
  SHOP_UPDATE_FAILED_TITLE,
  toastApiError,
  toastError,
} from "@/utils/toast.ts";
import { Box, Field, Textarea } from "@chakra-ui/react";
import { isEqual } from "es-toolkit";
import { useCallback, useRef, useState } from "react";

interface ShopEditDraft {
  id: string;
  name: string;
  nameKana?: string;
  address: string;
  lat: number;
  lng: number;
  googlePlaceId: string;
  category: CategorySlug;
  openedAt?: string;
  closedAt?: string;
  // 臨時休業; no start means none.
  closureStartsOn?: string;
  closureReopensOn?: string;
  // Undefined is 営業時間不明.
  businessHours?: BusinessHours;
  // "" is 未設定.
  wishLevel: WishLevel | "";
  // "" is no 公開メモ.
  publicNote: string;
  tagIds: string[];
  // Omit untouched links, including those missing from an older server's response.
  links?: ShopLinkInput[];
}

const linkButtonProps = {
  variant: "plain",
  px: "8px",
  py: "6px",
  h: "auto",
  minH: "auto",
  minW: "auto",
  fontSize: "12px",
  color: "nm.inkMuted",
  border: "1px solid",
  borderColor: "nm.line",
  rounded: "nmMd",
  _hover: { borderColor: "nm.ink", color: "nm.ink" },
} as const;

type ShopEditState = Omit<ShopEditDraft, "links"> & {
  links: ShopLinkRow[];
};

type Tab = "info" | "mealRecord";

const TAB_LABELS: Record<Tab, string> = {
  info: "店舗情報",
  mealRecord: "食べた記録",
};

// Fields with an input, all on 店舗情報; an error on any other field (including
// a field added on the server after this client was built) is toasted.
const FIELDS_WITH_INPUT: readonly UpdateShopField[] = [
  "name",
  "nameKana",
  "lat",
  "lng",
  "address",
  "openedAt",
  "closedAt",
  "temporaryClosure",
  "businessHours",
  "googlePlaceId",
  "category",
  "tagIds",
  "links",
  "wishLevel",
  "publicNote",
];

// A blank お気に入り度 clears it.
const parseRate = (text: string) =>
  text.trim() === "" ? undefined : Number(text);

// `badInput`: the browser could not read the number, so its value reads as "".
function rateProblem(
  text: string,
  badInput: boolean | undefined,
): FieldErrorType | undefined {
  if (badInput) {
    return "invalid_format";
  }
  const rate = parseRate(text);
  if (rate === undefined) {
    return undefined;
  }
  if (!Number.isFinite(rate)) {
    return "invalid_format";
  }
  return rate < 0 || rate > 100 ? "out_of_range" : undefined;
}

// Compared as saved, so e.g. adding and removing a blank link row is no change.
const shopDraftAsSaved = ({ links, ...rest }: ShopEditState) => ({
  ...rest,
  links: savableShopLinks(links),
});

function toUpdateCommand(
  draft: ShopEditDraft,
  initial: ShopEditState,
): UpdateShopCommand {
  return {
    name: draft.name,
    // Omitting untouched fields preserves concurrent edits. openedAt and
    // closedAt are exceptions because omitting either clears the date.
    nameKana:
      draft.nameKana === initial.nameKana ? undefined : (draft.nameKana ?? ""),
    lat: draft.lat,
    lng: draft.lng,
    address: draft.address,
    openedAt: draft.openedAt,
    closedAt: draft.closedAt,
    // An object without startsOn clears the stored 臨時休業.
    temporaryClosure:
      draft.closureStartsOn === initial.closureStartsOn &&
      draft.closureReopensOn === initial.closureReopensOn
        ? undefined
        : {
            startsOn: draft.closureStartsOn,
            reopensOn: draft.closureReopensOn,
          },
    // Omitted when untouched, so hours this build could not read are kept; without kind it clears them.
    businessHours:
      draft.businessHours === initial.businessHours
        ? undefined
        : (draft.businessHours ?? {}),
    // Blank clears the stored Place ID.
    googlePlaceId:
      draft.googlePlaceId === initial.googlePlaceId
        ? undefined
        : draft.googlePlaceId.trim(),
    category: draft.category,
    // Omitted when unchanged so the stored value is kept; "" clears it.
    wishLevel:
      draft.wishLevel === initial.wishLevel ? undefined : draft.wishLevel,
    // Blank clears the stored 公開メモ.
    publicNote:
      draft.publicNote === initial.publicNote
        ? undefined
        : draft.publicNote.trim(),
    tagIds: draft.tagIds,
    links: draft.links,
  };
}

interface ShopEditModalProps {
  shop: Shop;
  open: boolean;
  initialTab?: Tab;
  onClose: () => void;
  onDeleted: (id: string) => void;
}

export function ShopEditModal({
  shop,
  open,
  initialTab = "info",
  onClose,
  onDeleted,
}: ShopEditModalProps) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [wishLevelUnavailable] = useState(shop.unknownWishLevel);
  const [linksUnavailable] = useState(() => !canReplaceShopLinks(shop.links));
  const [initialDraft, setInitialDraft] = useState<ShopEditState>(() => ({
    id: shop.id,
    name: shop.name,
    nameKana: shop.nameKana ?? "",
    address: shop.address,
    lat: shop.lat,
    lng: shop.lng,
    googlePlaceId: shop.googlePlaceId ?? "",
    category: shop.category,
    openedAt: shop.openedAt,
    closedAt: shop.closedAt,
    closureStartsOn: shop.temporaryClosure?.startsOn,
    closureReopensOn: shop.temporaryClosure?.reopensOn,
    businessHours: shop.businessHours,
    wishLevel: shop.wishLevel ?? "",
    publicNote: shop.publicNote ?? "",
    tagIds: shop.tags.map((tag) => tag.id),
    // Older servers can omit `links`; newer ones can include types we cannot send back.
    links: linksUnavailable ? [] : shop.links.map(newLinkRow),
  }));
  const [saving, setSaving] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  // Locks closing and saving while the DELETE is in flight.
  const [deleting, setDeleting] = useState(false);
  // Undefined until touched: a record saved meanwhile can change the shop's rate.
  const [rateDraft, setRateDraft] = useState<string>();
  const [rateError, setRateError] = useState<FieldErrorType>();
  const rateRef = useRef<HTMLInputElement>(null);
  // An open meal record form replaces the tabs and the footer with its own actions.
  const [mealRecordFormOpen, setMealRecordFormOpen] = useState(false);
  const [mealRecordDraftDirty, setMealRecordDraftDirty] = useState(false);
  // A meal record save or delete in flight locks closing like the shop save does.
  const [mealRecordBusy, setMealRecordBusy] = useState(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const { tags: loadedTags, fromSavedCopy: tagsFromSavedCopy } = useTags();
  // Saving drops tag IDs missing from `tags`, and the saved copy can lack tags added elsewhere.
  const tags = tagsFromSavedCopy ? undefined : loadedTags;
  const {
    shops,
    updateShop,
    deleteShop,
    setShopRate,
    mutate: mutateShops,
  } = useShops();
  const savedRate = (shops?.find((s) => s.id === shop.id) ?? shop).rate;
  const rateText = rateDraft ?? savedRate?.toString() ?? "";
  const rateToSave = parseRate(rateText);
  const rateChanged = rateDraft !== undefined && rateToSave !== savedRate;

  const isInitialCoords = useCallback(
    (coords: { lat: number; lng: number }) =>
      coords.lat === initialDraft.lat && coords.lng === initialDraft.lng,
    [initialDraft.lat, initialDraft.lng],
  );

  const {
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
    handleGeocodeApply,
    handleCoordinatesBlur,
    ensureSeparatedBeforeSave,
  } = useShopFormDraft<ShopEditState, UpdateShopField>({
    initialDraft,
    tags,
    shops,
    excludeShopId: shop.id,
    skipSeparationWhen: isInitialCoords,
    fieldsWithInput: FIELDS_WITH_INPUT,
    errorTitle: SHOP_UPDATE_FAILED_TITLE,
  });
  useRefuseFileDrop(open);

  const setClosure = (
    k: "closureStartsOn" | "closureReopensOn",
    v: string | undefined,
  ) => {
    setDraft((d) => ({ ...d, [k]: v }));
    clearErrors(["temporaryClosure"]);
  };

  const handleSave = async () => {
    if (!draft.name.trim()) {
      showErrors([{ field: "name", type: "required" }]);
      return;
    }
    const invalidRate = rateProblem(
      rateText,
      rateRef.current?.validity.badInput,
    );
    if (invalidRate) {
      setRateError(invalidRate);
      revealFirstError();
      return;
    }
    if (
      draft.publicNote !== initialDraft.publicNote &&
      exceedsTextLimit(draft.publicNote, SHOP_PUBLIC_NOTE_MAX_LENGTH)
    ) {
      showErrors([{ field: "publicNote", type: "too_long" }]);
      return;
    }
    if (draft.wishLevel !== initialDraft.wishLevel && shop.unknownWishLevel) {
      toastError({
        title: "気になる度が更新されたため、店舗を開き直してください",
      });
      return;
    }
    const links = validateShopLinksOrToast(draft.links);
    if (!links) {
      return;
    }
    const linksChanged = !isEqual(links, savableShopLinks(initialDraft.links));
    if (linksChanged && !canReplaceShopLinks(shop.links)) {
      toastError({ title: SHOP_LINKS_UNAVAILABLE });
      return;
    }
    const coords = ensureSeparatedBeforeSave();
    const withLinks: ShopEditDraft = {
      ...draft,
      lat: coords.lat,
      lng: coords.lng,
      // Sending [] for a shop cached without links would delete its links.
      links: linksChanged ? links : undefined,
    };
    const sanitizedTagIds = sanitizeShopTagIds(
      draft.tagIds,
      draft.category,
      tags,
    );
    const sanitizedDraft = tags
      ? {
          ...withLinks,
          tagIds: sanitizedTagIds,
        }
      : withLinks;

    resetErrors();
    setRateError(undefined);
    setSaving(true);
    try {
      const result = await updateShop(
        shop.id,
        toUpdateCommand(sanitizedDraft, initialDraft),
      );
      if (!result.ok) {
        if (isApiNotFound(result.error)) {
          toastApiError(result.error, {
            fallbackTitle: SHOP_ALREADY_DELETED_TITLE,
          });
          onDeleted(shop.id);
          onClose();
          return;
        }
        const errors = invalidRequestFieldErrors(result.error.body);
        if (errors) {
          showErrors(errors);
          return;
        }
        toastApiError(result.error, {
          fallbackTitle: SHOP_UPDATE_FAILED_TITLE,
        });
        return;
      }
      // Advance the baseline to what PUT saved so a rate-only retry does not resend
      // wishLevel/businessHours, while preserving edits typed while PUT was in flight.
      const savedDraft = {
        ...draft,
        lat: coords.lat,
        lng: coords.lng,
        tagIds: sanitizedDraft.tagIds,
      };
      setInitialDraft(savedDraft);
      if (!isEqual(draft.tagIds, sanitizedDraft.tagIds)) {
        setDraft((current) =>
          isEqual(current.tagIds, draft.tagIds)
            ? { ...current, tagIds: sanitizedDraft.tagIds }
            : current,
        );
      }
      if (rateChanged) {
        const rateResult = await setShopRate(shop.id, rateToSave);
        // Stays open: saving again converges.
        if (!rateResult.ok) {
          toastApiError(rateResult.error, {
            fallbackTitle: "店舗のお気に入り度を保存できませんでした",
          });
          return;
        }
      }

      onClose();
      toaster.success({ description: "保存しました" });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    try {
      const result = await deleteShop(shop.id);
      if (!result.ok) {
        toastApiError(result.error, {
          fallbackTitle: "店舗を削除できませんでした",
        });
        return;
      }

      setConfirmDeleteOpen(false);
      onDeleted(shop.id);
      onClose();
      toaster.success({ description: "店舗を削除しました" });
    } finally {
      setDeleting(false);
    }
  };

  const shopDraftDirty =
    rateChanged ||
    !isEqual(shopDraftAsSaved(draft), shopDraftAsSaved(initialDraft));

  // Asks before closing would drop an unsaved meal record or shop info draft.
  const requestClose = () => {
    if (mealRecordDraftDirty || shopDraftDirty) {
      setConfirmDiscardOpen(true);
    } else {
      onClose();
    }
  };

  // Adding a meal record found the shop deleted elsewhere.
  const handleShopGone = () => {
    toastError({ title: SHOP_ALREADY_DELETED_TITLE });
    void mutateShops();
    onDeleted(shop.id);
    onClose();
  };

  const locked = saving || deleting || mealRecordBusy;

  const displayName = shop.name || "(名称未設定)";
  const copyNameProps = useLongPressCopy(shop.name);
  const hasMealRecords = shop.mealRecordCount > 0;

  return (
    <>
      <ModalDialog
        open={open}
        // Closing while a save or delete is in flight would drop its errors.
        onOpenChange={(o) => !o && !locked && requestClose()}
        width="100%"
        maxWidth="1040px"
        height="90vh"
        title={
          <Box as="span" {...copyNameProps}>
            {displayName}
          </Box>
        }
        subtitle={`EDIT · ${shop.id}`}
        icon={
          <CategoryIcon
            category={shop.category}
            size={18}
            strokeWidth={1.4}
            color="white"
          />
        }
        iconBg={shop.category === "udon" ? "nm.kincha" : "nm.shu"}
        bodyProps={{
          p: 0,
          overflow: "visible",
          display: "flex",
          flexDirection: "column",
        }}
        contentProps={{
          animation: "adm-modal-in 0.16s cubic-bezier(0.2, 0.8, 0.2, 1)",
          // dvh: iOS toolbars must not push the footer off screen. 90vh stays
          // for browsers without it.
          css: {
            "@supports (height: 100dvh)": {
              height: "min(90vh, calc(100dvh - 2rem))",
            },
          },
        }}
      >
        <>
          {/* Tabs */}
          {!mealRecordFormOpen && (
            <Box
              display="flex"
              borderBottom="1px solid"
              borderBottomColor="nm.lineFaint"
              px="22px"
            >
              {(["info", "mealRecord"] as Tab[]).map((t) => (
                <Button
                  key={t}
                  variant="plain"
                  px="14px"
                  py="11px"
                  h="auto"
                  minH="auto"
                  fontSize="13px"
                  fontWeight={tab === t ? 600 : 400}
                  color={tab === t ? "nm.ink" : "nm.inkMuted"}
                  borderBottom="2px solid"
                  borderBottomColor={tab === t ? "nm.shu" : "transparent"}
                  borderRadius="0"
                  display="flex"
                  alignItems="center"
                  gap="6px"
                  _hover={{ color: "nm.ink" }}
                  onClick={() => setTab(t)}
                >
                  {TAB_LABELS[t]}
                </Button>
              ))}
            </Box>
          )}

          {/* Content */}
          <Box
            ref={formRef}
            px="22px"
            pt="20px"
            // Sticky elements stop at the padding: the form's action row is the footer.
            pb={mealRecordFormOpen ? "0" : "20px"}
            flex="1"
            minH="0"
            overflowY="auto"
          >
            {tab === "info" && (
              <Box display="grid" gridTemplateColumns="1fr 1fr" gap="16px">
                <ShopClassificationFields
                  category={draft.category}
                  tags={tags}
                  tagIds={draft.tagIds}
                  wishLevel={wishLevelUnavailable ? undefined : draft.wishLevel}
                  setCategory={setCategory}
                  onTagsChange={(ids) => set("tagIds", ids)}
                  onWishLevelChange={(v) => set("wishLevel", v)}
                  errorOf={errorOf}
                />
                <FormField
                  gridColumn="span 2"
                  label={
                    <FieldLabel forInput>
                      店舗のお気に入り度（0〜100、空欄で未設定）
                    </FieldLabel>
                  }
                  error={
                    rateError && mealRecordFieldErrorMessage("rate", rateError)
                  }
                >
                  <RateInput
                    label="店舗のお気に入り度"
                    value={rateText}
                    inputRef={rateRef}
                    onChange={(next) => {
                      setRateDraft(next);
                      setRateError(undefined);
                    }}
                  />
                </FormField>
                <FormField
                  gridColumn="span 2"
                  label={<FieldLabel forInput>公開メモ</FieldLabel>}
                  error={errorOf("publicNote")}
                >
                  <Textarea
                    {...mealRecordInputProps}
                    aria-label="公開メモ"
                    rows={3}
                    value={draft.publicNote}
                    onChange={(e) => set("publicNote", e.target.value)}
                  />
                  <Field.HelperText
                    mt="4px"
                    fontSize="11px"
                    color="nm.inkMuted"
                  >
                    誰でも読めます。おすすめのメニューなど
                  </Field.HelperText>
                </FormField>
                <ShopIdentityFields
                  draft={draft}
                  set={set}
                  errorOf={errorOf}
                  mode="edit"
                  onGeocodeApply={handleGeocodeApply}
                  onCoordinatesBlur={handleCoordinatesBlur}
                  pinShiftNotice={pinShiftNotice}
                />
                <FormField
                  label={<FieldLabel forInput>臨時休業 開始日</FieldLabel>}
                  error={errorOf("temporaryClosure")}
                >
                  <FormInput
                    value={draft.closureStartsOn ?? ""}
                    onChange={(v) =>
                      setClosure("closureStartsOn", v || undefined)
                    }
                    mono
                    type="date"
                  />
                </FormField>
                <FormField
                  label={<FieldLabel forInput>再開日（未定なら空）</FieldLabel>}
                >
                  <Box display="flex" gap="8px" alignItems="center">
                    <FormInput
                      value={draft.closureReopensOn ?? ""}
                      onChange={(v) =>
                        setClosure("closureReopensOn", v || undefined)
                      }
                      mono
                      type="date"
                    />
                    {(draft.closureStartsOn || draft.closureReopensOn) && (
                      <Button
                        {...linkButtonProps}
                        flexShrink={0}
                        onClick={() => {
                          setClosure("closureStartsOn", undefined);
                          setClosure("closureReopensOn", undefined);
                        }}
                      >
                        休業をクリア
                      </Button>
                    )}
                  </Box>
                </FormField>
                <ShopHoursAndLinksFields
                  linksUnavailable={linksUnavailable}
                  draft={draft}
                  set={set}
                  errorOf={errorOf}
                />
              </Box>
            )}

            {tab === "mealRecord" && (
              <MealRecordEditor
                shopId={shop.id}
                onDirtyChange={setMealRecordDraftDirty}
                onBusyChange={setMealRecordBusy}
                onFormOpenChange={setMealRecordFormOpen}
                onShopGone={handleShopGone}
              />
            )}
          </Box>

          {/* Footer */}
          {!mealRecordFormOpen && (
            <Box
              display="flex"
              alignItems="center"
              gap="8px"
              px="22px"
              py="14px"
              borderTop="1px solid"
              borderTopColor="nm.lineFaint"
              bg="nm.bg"
            >
              {tab === "info" ? (
                <>
                  <Button
                    variant="plain"
                    px="14px"
                    py="9px"
                    h="auto"
                    minH="auto"
                    fontSize="13px"
                    fontWeight={600}
                    rounded="nmMd"
                    bg="transparent"
                    color="nm.shu"
                    border="1px solid"
                    borderColor="nm.shu"
                    _hover={{ bg: "nm.shu", color: "white" }}
                    // The server refuses (409) to delete a shop with meal records.
                    disabled={locked || hasMealRecords}
                    onClick={() => setConfirmDeleteOpen(true)}
                  >
                    削除
                  </Button>
                  {hasMealRecords && (
                    <Box fontSize="11px" color="nm.inkMuted">
                      食べた記録がある店舗は削除できません
                    </Box>
                  )}
                  <Box flex="1" />
                  <Button
                    {...quietButtonProps}
                    disabled={locked}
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
                    bg="nm.ink"
                    color="nm.paper"
                    opacity={locked ? 0.6 : 1}
                    _hover={{ bg: "nm.inkSoft" }}
                    disabled={locked}
                    onClick={handleSave}
                  >
                    保存{" "}
                  </Button>
                </>
              ) : (
                <>
                  <Box flex="1" />
                  <Button
                    {...quietButtonProps}
                    disabled={locked}
                    onClick={requestClose}
                  >
                    閉じる
                  </Button>
                </>
              )}
            </Box>
          )}
        </>
      </ModalDialog>
      <ModalDialog
        open={confirmDiscardOpen}
        onOpenChange={(o) => !o && setConfirmDiscardOpen(false)}
        width="100%"
        maxWidth="420px"
        title="入力の破棄"
      >
        <Box fontSize="13px" color="nm.ink">
          保存していない入力があります。破棄しますか？
        </Box>
        <Box display="flex" justifyContent="flex-end" gap="8px" mt="20px">
          <Button
            {...quietButtonProps}
            onClick={() => {
              setConfirmDiscardOpen(false);
              if (!mealRecordDraftDirty) {
                setTab("info");
              }
            }}
          >
            入力に戻る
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
            _hover={{ opacity: 0.9 }}
            onClick={() => {
              setConfirmDiscardOpen(false);
              onClose();
            }}
          >
            破棄する
          </Button>
        </Box>
      </ModalDialog>
      <ModalDialog
        open={confirmDeleteOpen}
        onOpenChange={(o) => !deleting && setConfirmDeleteOpen(o)}
        width="100%"
        maxWidth="420px"
        title="店舗を削除"
      >
        <Box fontSize="13px" color="nm.ink">
          「{displayName}」を削除しますか？この操作は取り消せません。
        </Box>
        <Box display="flex" justifyContent="flex-end" gap="8px" mt="20px">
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
            disabled={deleting}
            onClick={() => setConfirmDeleteOpen(false)}
          >
            キャンセル
          </Button>
          <LoadableButton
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
            _hover={{ opacity: 0.9 }}
            onClick={handleDelete}
          >
            削除
          </LoadableButton>
        </Box>
      </ModalDialog>
    </>
  );
}
