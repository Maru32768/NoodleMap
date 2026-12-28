import { ApiErrorCode } from "@/components/api-error-code.tsx";
import { FormField } from "@/components/form-field.tsx";
import { LoadableButton } from "@/components/loadable-button.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Checkbox } from "@/components/ui/checkbox.tsx";
import { useRevealFirstError } from "@/components/use-reveal-first-error.ts";
import { useStartEditorTask } from "@/features/auth/use-current-user.ts";
import {
  type MealRecordDraft as ApiMealRecordDraft,
  type MealRecordDraftInput,
  type PublishMealRecordDraftErrorBody,
  type SaveMealRecordDraftErrorBody,
  useMealRecordDraftImageMutations,
} from "@/features/meal-records/api/use-meal-record-drafts.ts";
import {
  MealRecord,
  MealRecordField,
  MealRecordInput,
  mealRecordInputOf,
  SaveMealRecordErrorBody,
} from "@/features/meal-records/api/use-meal-records.ts";
import { useVenues } from "@/features/meal-records/api/use-venues.ts";
import { japanDate } from "@/features/meal-records/eaten-date.ts";
import {
  captionTooLong,
  useMealRecordImageDraft,
} from "@/features/meal-records/meal-record-image-draft.ts";
import { MealRecordImageEditor } from "@/features/meal-records/meal-record-image-editor.tsx";
import { mealRecordInputProps as inputProps } from "@/features/meal-records/meal-record-input-props.ts";
import {
  MenuItemErrors,
  MenuItemRow,
  MenuItemsEditor,
  newMenuItemRow,
  toMenuItemInputs,
  validateMenuItems,
} from "@/features/meal-records/menu-items-editor.tsx";
import {
  buildMenuSuggestions,
  buildPreferredVenueNames,
  useShopRecordsForSuggestions,
} from "@/features/meal-records/menu-suggestions.ts";
import { VenueInput } from "@/features/meal-records/venue-input.tsx";
import {
  matchesSearchTokens,
  normalizeForSearch,
  tokenizeSearchQuery,
} from "@/features/search/normalize.ts";
import { Shop, useShops } from "@/features/shops/api/use-shops.ts";
import { RateInput } from "@/features/shops/rate-input.tsx";
import {
  clearShopFieldErrors,
  ShopFieldErrors,
  toShopFieldErrors,
} from "@/features/shops/shop-field-errors.ts";
import {
  ApiError,
  ApiMutationResult,
  invalidRequestFieldErrors,
} from "@/utils/request.ts";
import { exceedsMealTextLimit, trimMealText } from "@/utils/text-limit.ts";
import {
  MEAL_RECORD_IMAGES_PARTLY_SAVED_TITLE,
  MEAL_RECORD_INPUT_INVALID_DESCRIPTION,
  MEAL_RECORD_SAVE_FAILED_TITLE,
  MEAL_RECORD_TEXT_MAX_LENGTH,
  mealRecordFieldErrorMessage,
  menuItemsServerErrorMessage,
  toastApiError,
  toastError,
} from "@/utils/toast.ts";
import { Box, chakra, IconButton, Input, Textarea } from "@chakra-ui/react";
import { isEqual } from "es-toolkit";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LuX } from "react-icons/lu";
import Select from "react-select";

interface ShopOption {
  readonly value: string;
  readonly label: string;
  readonly searchFields: readonly string[];
}

// Strip Latin combining marks only (U+0300-U+036F) and recompose with NFC so
// Japanese dakuten/handakuten (U+3099/U+309A) stay distinct when matching.
function normalizeShopSearchText(text: string): string {
  return normalizeForSearch(text)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .normalize("NFC");
}

type ShopOptionSource = Pick<Shop, "id" | "name" | "nameKana">;

function buildShopOptions(
  ...groups: readonly (readonly ShopOptionSource[] | undefined)[]
): ShopOption[] {
  const byId = new Map<string, ShopOption>();
  for (const group of groups) {
    for (const shop of group ?? []) {
      const searchFields = [normalizeShopSearchText(shop.name)];
      if (shop.nameKana !== undefined) {
        searchFields.push(normalizeShopSearchText(shop.nameKana));
      }
      byId.set(shop.id, { value: shop.id, label: shop.name, searchFields });
    }
  }
  return [...byId.values()];
}

function matchesShopOption(
  option: { readonly data: ShopOption },
  rawInput: string,
): boolean {
  const tokens = tokenizeSearchQuery(rawInput, normalizeShopSearchText);
  return matchesSearchTokens(option.data.searchFields, tokens);
}

// Strings as typed, so a cleared number input stays blank instead of becoming 0.
interface MealRecordDraft {
  shopIds: string[];
  eatenOn: string;
  menuItems: MenuItemRow[];
  rate: string;
  // Shops whose own お気に入り度 takes this rate; undefined until ticked by hand (see defaultRateShopIds).
  rateShopIds?: string[];
  venueName: string;
  publicNote: string;
  privateNote: string;
}

// Inputs whose browser-parsed value can read as "" while they hold something.
// (Each menu item's price input is one too; see `priceInputs` in the form.)
type ParsedField = "eatenOn" | "rate";
const PARSED_FIELDS: readonly ParsedField[] = ["eatenOn", "rate"];

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const MEAL_RECORD_FIELDS: readonly MealRecordField[] = [
  "shopIds",
  "eatenOn",
  "menuItems",
  "rate",
  "venueName",
  "publicNote",
  "privateNote",
];

// Also false for a field added on the server after this client was built.
function isMealRecordField(field: string): field is MealRecordField {
  return (MEAL_RECORD_FIELDS as readonly string[]).includes(field);
}

/**
 * Where the admin adds and edits 食べた記録: a shop's edit modal, a 催事・出店先's
 * page, whose new records start with that venue and no shop, or the page of
 * every record, whose new records start with neither.
 */
export type RecordScope =
  | { kind: "shop"; shopId: string }
  | { kind: "venue"; venueId: string; venueName: string }
  | { kind: "all" };

export interface MealRecordFormPrefill {
  readonly files?: File[];
  readonly eatenOn?: string;
  readonly shopIds?: string[];
}

function toDraft(
  mealRecord: MealRecord | undefined,
  draftRecord: ApiMealRecordDraft | undefined,
  scope: RecordScope,
  initialPrefill?: MealRecordFormPrefill,
): MealRecordDraft {
  if (draftRecord) {
    return {
      shopIds: draftRecord.shops.map((shop) => shop.id),
      eatenOn: draftRecord.eatenOn ?? "",
      menuItems: draftRecord.menuItems.length
        ? draftRecord.menuItems.map(newMenuItemRow)
        : [newMenuItemRow()],
      rate: draftRecord.rate?.toString() ?? "",
      // A shop-less draft has no shop ticks yet; leaving rateShopIds undefined lets adding a shop auto-tick it.
      rateShopIds:
        draftRecord.rate === undefined || draftRecord.shops.length === 0
          ? undefined
          : draftRecord.rateShopIds,
      venueName: draftRecord.venueName ?? "",
      publicNote: draftRecord.publicNote ?? "",
      privateNote: draftRecord.privateNote ?? "",
    };
  }
  if (!mealRecord) {
    return {
      shopIds: initialPrefill?.shopIds?.length
        ? [...initialPrefill.shopIds]
        : scope.kind === "shop"
          ? [scope.shopId]
          : [],
      // Today in Japan, the default 食べた日 of a new mealRecord.
      eatenOn: initialPrefill?.eatenOn ?? japanDate(new Date()),
      menuItems: [newMenuItemRow()],
      rate: "",
      venueName: scope.kind === "venue" ? scope.venueName : "",
      publicNote: "",
      privateNote: "",
    };
  }
  return draftOf(mealRecordInputOf(mealRecord));
}

function draftOf(input: MealRecordInput): MealRecordDraft {
  return {
    shopIds: input.shopIds,
    eatenOn: input.eatenOn ?? "",
    // An empty row to type into when the meal record has no menu yet.
    menuItems: input.menuItems?.length
      ? input.menuItems.map(newMenuItemRow)
      : [newMenuItemRow()],
    rate: input.rate?.toString() ?? "",
    venueName: input.venueName ?? "",
    publicNote: input.publicNote ?? "",
    privateNote: input.privateNote ?? "",
  };
}

/**
 * Errors the server would reject (or could not even parse), caught before
 * saving. `unparsable` holds the inputs the browser could not read (a partial
 * date, "1e"): their value is "", which must not be saved as 未設定.
 */
function validate(
  draft: MealRecordDraft,
  unparsable: ReadonlySet<ParsedField>,
  requireShopOrVenue: boolean,
): ShopFieldErrors<MealRecordField> {
  const errors: ShopFieldErrors<MealRecordField> = {};
  for (const field of ["venueName", "publicNote", "privateNote"] as const) {
    if (
      exceedsMealTextLimit(draft[field], MEAL_RECORD_TEXT_MAX_LENGTH[field])
    ) {
      errors[field] = "too_long";
    }
  }
  // A published record without shops is reachable only from its venue; drafts may omit both.
  if (
    requireShopOrVenue &&
    draft.shopIds.length === 0 &&
    trimMealText(draft.venueName) === ""
  ) {
    errors.venueName = "required";
  }
  if (
    unparsable.has("eatenOn") ||
    (draft.eatenOn !== "" && !ISO_DATE.test(draft.eatenOn))
  ) {
    errors.eatenOn = "invalid_format";
  }
  const rate = draft.rate.trim();
  if (unparsable.has("rate")) {
    errors.rate = "invalid_format";
  } else if (rate !== "") {
    const n = Number(rate);
    if (!Number.isFinite(n)) {
      errors.rate = "invalid_format";
    } else if (n < 0 || n > 100) {
      errors.rate = "out_of_range";
    }
  }
  return errors;
}

// Only a truly empty field means not set; the server replaces every field, so
// blanks are omitted. Run after `validate` found nothing.
function toInput(draft: MealRecordDraft): MealRecordInput {
  const text = (value: string) => trimMealText(value) || undefined;
  const number = (value: string) =>
    value.trim() === "" ? undefined : Number(value);
  const menuItems = toMenuItemInputs(draft.menuItems);
  return {
    shopIds: draft.shopIds,
    eatenOn: draft.eatenOn || undefined,
    menuItems: menuItems.length > 0 ? menuItems : undefined,
    rate: number(draft.rate),
    venueName: text(draft.venueName),
    publicNote: text(draft.publicNote),
    privateNote: text(draft.privateNote),
  };
}

/**
 * Shops ticked to take the rate until the admin ticks by hand. A new record of one shop
 * without a 限定 item rates that shop; a collaboration or 限定 often differs from the shop's
 * usual bowl. An edited record keeps rating the shops whose お気に入り度 it set.
 */
export function defaultRateShopIds(
  draft: Pick<MealRecordDraft, "shopIds" | "menuItems">,
  mealRecord: Pick<MealRecord, "rate"> | undefined,
  shops: readonly Pick<Shop, "id" | "rate">[] | undefined,
): string[] {
  if (mealRecord) {
    return mealRecord.rate === undefined
      ? []
      : draft.shopIds.filter(
          (id) =>
            shops?.find((shop) => shop.id === id)?.rate === mealRecord.rate,
        );
  }
  const limited = draft.menuItems.some((row) => row.isLimited);
  return draft.shopIds.length === 1 && !limited ? draft.shopIds : [];
}

function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <Box
      as="label"
      display="block"
      fontSize="11px"
      color="nm.inkMuted"
      mb="5px"
    >
      {children}
    </Box>
  );
}

/**
 * Adds or edits one 食べた記録 and its 記録の画像. `onSave` saves the fields and
 * resolves to the API result; field errors appear under their inputs, anything
 * else is toasted. The images follow, then `onSaved`. When some images fail the
 * form stays open, and saving again passes `onSave` the record that now exists
 * as `savedId` so it is not added twice.
 */
export function MealRecordForm({
  scope,
  mealRecord,
  draftRecord,
  initialPrefill,
  importDraft,
  onSave,
  onSaveDraft,
  onPublishDraft,
  onSaved,
  onCancel,
  onDirtyChange,
  onBusyChange,
}: (
  | {
      scope: RecordScope;
      importDraft?: undefined;
      onSaved: (mode: "draft" | "publish") => void;
    }
  | {
      scope?: undefined;
      // Its images come from the photos; its `onSave` resolves to null.
      onSaved?: undefined;
      /**
       * A meal record the photo import will make: its day and its first shop (or, with no shop,
       * its venue) come from the photos, so none of them is edited.
       */
      importDraft: MealRecordInput;
    }
) & {
  mealRecord?: MealRecord;
  draftRecord?: ApiMealRecordDraft;
  initialPrefill?: MealRecordFormPrefill;
  // Resolves to the API result, or null when the caller handled it.
  onSave?: (
    input: MealRecordInput,
    savedId: string | undefined,
  ) => Promise<ApiMutationResult<MealRecord, SaveMealRecordErrorBody> | null>;
  onSaveDraft?: (
    input: MealRecordDraftInput,
    savedDraftId: string | undefined,
  ) => Promise<
    ApiMutationResult<ApiMealRecordDraft, SaveMealRecordDraftErrorBody>
  >;
  onPublishDraft?: (
    draftId: string,
  ) => Promise<ApiMutationResult<MealRecord, PublishMealRecordDraftErrorBody>>;
  onCancel: () => void;
  // Whether the draft differs from what the form started with.
  onDirtyChange?: (dirty: boolean) => void;
  // Whether the whole save, images included, is running.
  onBusyChange?: (busy: boolean) => void;
}) {
  const {
    shops,
    error: shopsError,
    isValidating: shopsLoading,
    mutate: retryShops,
  } = useShops();
  const venues = useVenues();
  const draftImageMutations = useMealRecordDraftImageMutations();
  const [initialDraft, setInitialDraft] = useState<MealRecordDraft>(() =>
    importDraft
      ? {
          ...draftOf(importDraft),
          // Details saved with a rate hold its ticks; none left means every box was unticked.
          rateShopIds:
            importDraft.rate === undefined
              ? undefined
              : (importDraft.rateShopIds ?? []),
        }
      : toDraft(mealRecord, draftRecord, scope, initialPrefill),
  );
  const [draft, setDraft] = useState<MealRecordDraft>(initialDraft);
  const shopRecords = useShopRecordsForSuggestions(draft.shopIds, shops);
  const menuSuggestions = useMemo(
    () => buildMenuSuggestions(shopRecords, mealRecord?.id),
    [shopRecords, mealRecord?.id],
  );
  const preferredVenueNames = useMemo(
    () => buildPreferredVenueNames(shopRecords, mealRecord?.id),
    [shopRecords, mealRecord?.id],
  );
  const imageDraft = useMealRecordImageDraft(
    draftRecord?.images ?? mealRecord?.images ?? [],
  );
  const prefillFilesAdded = useRef(false);
  useEffect(() => {
    if (prefillFilesAdded.current || !initialPrefill?.files?.length) {
      return;
    }
    prefillFilesAdded.current = true;
    imageDraft.add(initialPrefill.files);
  }, [initialPrefill, imageDraft]);
  const [saving, setSaving] = useState(false);
  const startSave = useStartEditorTask();
  const [interrupted, setInterrupted] = useState(false);
  // The record or draft a save left behind when some of its images failed.
  const [savedId, setSavedId] = useState<string>();
  const [savedDraftId, setSavedDraftId] = useState<string | undefined>(
    draftRecord?.id,
  );
  const effectiveRateShopIds = (d: MealRecordDraft) => {
    if (d.rate.trim() === "") {
      return [];
    }
    const selected = new Set(
      d.rateShopIds ?? defaultRateShopIds(d, mealRecord, shops),
    );
    return d.shopIds.filter((id) => selected.has(id));
  };
  const rateShopIds = effectiveRateShopIds(draft);
  // Compared as saved, so e.g. adding and removing a blank menu row is no change.
  const dirty =
    !isEqual(toInput(draft), toInput(initialDraft)) ||
    !isEqual(rateShopIds, effectiveRateShopIds(initialDraft)) ||
    imageDraft.changed;
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  // A closed form has nothing left to lose.
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
  useEffect(() => {
    onBusyChange?.(saving);
  }, [saving, onBusyChange]);
  useEffect(() => () => onBusyChange?.(false), [onBusyChange]);
  const [fieldErrors, setFieldErrors] = useState<
    ShopFieldErrors<MealRecordField>
  >({});
  const [menuItemErrors, setMenuItemErrors] = useState<
    Record<number, MenuItemErrors>
  >({});
  // A server error on the menu items, shown under the list.
  const [menuItemsError, setMenuItemsError] = useState<string>();
  const { ref, reveal } = useRevealFirstError<HTMLDivElement>();
  const eatenOnRef = useRef<HTMLInputElement>(null);
  const rateRef = useRef<HTMLInputElement>(null);
  // The menu items' price inputs, each with its row id in `data-price-row`.
  const priceInputs = useRef(new Set<HTMLInputElement>());
  const priceRef = useCallback((input: HTMLInputElement | null) => {
    if (!input) {
      return;
    }
    priceInputs.current.add(input);
    return () => {
      priceInputs.current.delete(input);
    };
  }, []);

  const set = <K extends Exclude<keyof MealRecordDraft, "menuItems">>(
    k: K,
    v: MealRecordDraft[K],
  ) => {
    setDraft((d) => ({ ...d, [k]: v }));
    setFieldErrors((errors) => clearShopFieldErrors(errors, [k]));
  };

  const setMenuItems = useCallback(
    (
      menuItems: MenuItemRow[],
      edited?: { rowId: number; field: keyof MenuItemErrors },
    ) => {
      setDraft((d) => ({ ...d, menuItems }));
      setMenuItemsError(undefined);
      if (edited) {
        setMenuItemErrors((errors) => {
          if (!errors[edited.rowId]?.[edited.field]) {
            return errors;
          }
          return {
            ...errors,
            [edited.rowId]: {
              ...errors[edited.rowId],
              [edited.field]: undefined,
            },
          };
        });
      }
    },
    [],
  );

  const errorOf = (field: MealRecordField) => {
    const type = fieldErrors[field];
    return type && mealRecordFieldErrorMessage(field, type);
  };

  const handleSave = async (mode: "draft" | "publish" = "publish") => {
    if (saving) {
      return;
    }
    const inputs = { eatenOn: eatenOnRef, rate: rateRef };
    const unparsable = new Set(
      PARSED_FIELDS.filter((k) => inputs[k].current?.validity.badInput),
    );
    const invalid = validate(draft, unparsable, mode === "publish");
    const unparsablePrices = new Set(
      [...priceInputs.current]
        .filter((input) => input.validity.badInput)
        .map((input) => Number(input.dataset.priceRow)),
    );
    const invalidItems = validateMenuItems(draft.menuItems, unparsablePrices);
    setFieldErrors(invalid);
    setMenuItemErrors(invalidItems);
    setMenuItemsError(undefined);
    if (
      Object.keys(invalid).length > 0 ||
      Object.keys(invalidItems).length > 0 ||
      imageDraft.items.some(captionTooLong)
    ) {
      reveal();
      return;
    }
    setSaving(true);
    try {
      await save(mode);
    } finally {
      setSaving(false);
    }
  };

  const save = async (mode: "draft" | "publish") => {
    const { signal } = startSave();
    setInterrupted(false);
    const baseInput = toInput(draft);
    const inputWithRates: MealRecordInput =
      baseInput.rate === undefined || rateShopIds.length === 0
        ? baseInput
        : { ...baseInput, rateShopIds };

    const keepSavedFields = () => {
      // A retry sends the same 店舗のお気に入り度 ticks even though the shops' rates have moved.
      const savedDraft =
        baseInput.rate === undefined ? draft : { ...draft, rateShopIds };
      setInitialDraft(savedDraft);
      if (baseInput.rate !== undefined) {
        setDraft((current) =>
          current.rateShopIds === draft.rateShopIds
            ? { ...current, rateShopIds }
            : current,
        );
      }
      if (signal.aborted) {
        setInterrupted(true);
      } else {
        toastError({ title: MEAL_RECORD_IMAGES_PARTLY_SAVED_TITLE });
      }
      reveal();
    };

    if (mode === "draft" || (savedDraftId && onSaveDraft && onPublishDraft)) {
      if (!onSaveDraft) {
        return;
      }
      const draftResult = await onSaveDraft(inputWithRates, savedDraftId);
      if (!draftResult.ok) {
        showSaveError(draftResult.error);
        return;
      }
      // Commit draft image edits (especially deletions) before publish so a failed image delete never exposes removed photos.
      if (
        !(await imageDraft.commit(draftResult.data, signal, draftImageMutations)) ||
        (mode === "publish" && signal.aborted)
      ) {
        setSavedDraftId(draftResult.data.id);
        keepSavedFields();
        return;
      }
      if (mode === "publish") {
        if (!onPublishDraft) {
          return;
        }
        const published = await onPublishDraft(draftResult.data.id);
        if (!published.ok) {
          setSavedDraftId(draftResult.data.id);
          showSaveError(published.error);
          return;
        }
      }
      onSaved?.(mode);
      return;
    }

    if (!onSave) {
      return;
    }
    const result = await onSave(inputWithRates, savedId);
    if (!result) {
      return;
    }
    if (!result.ok) {
      showSaveError(result.error);
      return;
    }
    if (!(await imageDraft.commit(result.data, signal))) {
      setSavedId(result.data.id);
      keepSavedFields();
      return;
    }
    onSaved?.("publish");
  };

  const showSaveError = (
    error: ApiError<
      | SaveMealRecordErrorBody
      | SaveMealRecordDraftErrorBody
      | PublishMealRecordDraftErrorBody
      | undefined
    >,
  ) => {
    const errors = invalidRequestFieldErrors(error.body);
    if (!errors) {
      toastApiError(error, {
        fallbackTitle: MEAL_RECORD_SAVE_FAILED_TITLE,
      });
      return;
    }
    const shown = errors.filter((e) => isMealRecordField(e.field));
    if (shown.length > 0) {
      setFieldErrors(
        toShopFieldErrors(shown.filter((e) => e.field !== "menuItems")),
      );
      const menuItemsErrors = shown.filter((e) => e.field === "menuItems");
      setMenuItemsError(
        menuItemsErrors.length > 0
          ? [...new Set(menuItemsErrors.map(menuItemsServerErrorMessage))].join(
              "、",
            )
          : undefined,
      );
      reveal();
    }
    if (shown.length < errors.length) {
      toastError({
        title: MEAL_RECORD_SAVE_FAILED_TITLE,
        description: MEAL_RECORD_INPUT_INVALID_DESCRIPTION,
      });
    }
  };

  const rate = draft.rate.trim() === "" ? undefined : Number(draft.rate);
  const options = useMemo(
    () => buildShopOptions(draftRecord?.shops, mealRecord?.shops, shops),
    [draftRecord?.shops, mealRecord?.shops, shops],
  );

  return (
    <Box
      ref={ref}
      role="group"
      aria-label={
        importDraft
          ? "取り込む食べた記録の内容"
          : draftRecord
            ? "下書きを編集"
            : mealRecord
              ? "食べた記録を編集"
              : "食べた記録を追加"
      }
      bg="nm.bg"
      borderRadius="nmMd"
    >
      {/* Disabled as one while saving: everything here is being sent. */}
      <chakra.fieldset
        disabled={saving}
        minW="0"
        p="16px"
        display="grid"
        gridTemplateColumns={{ base: "1fr", md: "1fr 1fr" }}
        gap="14px"
      >
        <Box gridColumn={{ md: "span 2" }}>
          <FormField
            label={
              <FieldLabel>
                {importDraft?.shopIds.length
                  ? "提供した店舗（複数選択可、写真の店舗は外せません）"
                  : "提供した店舗（複数選択可、催事・出店先があれば空欄可）"}
              </FieldLabel>
            }
            error={errorOf("shopIds")}
          >
            <Select
              aria-label="提供した店舗"
              isMulti
              isClearable={false}
              isLoading={!shops && shopsLoading}
              // An imported meal record without a shop stays without one: its venue keys it.
              isDisabled={!shops || importDraft?.shopIds.length === 0 || saving}
              options={options}
              filterOption={matchesShopOption}
              // In the order picked, so an import's own shop stays first.
              value={draft.shopIds.flatMap((id) =>
                options.filter((option) => option.value === id),
              )}
              placeholder="店名･読みで検索"
              noOptionsMessage={() => "該当する店舗がありません"}
              onChange={(selected) => {
                const ids = selected.map((option) => option.value);
                // The photos' shop keys the imported meal record, so it stays.
                if (!importDraft || ids.includes(importDraft.shopIds[0])) {
                  set("shopIds", ids);
                }
              }}
            />
          </FormField>
          {!!shopsError && (
            <Box role="alert" fontSize="12px">
              店舗一覧を読み込めませんでした。選択済みの店舗は保持しています。
              <ApiErrorCode error={shopsError} />
              <LoadableButton size="xs" onClick={() => retryShops()}>
                再試行
              </LoadableButton>
            </Box>
          )}
        </Box>
        {!importDraft && (
          <FormField
            label={<FieldLabel>食べた日（空欄で日付不明）</FieldLabel>}
            error={errorOf("eatenOn")}
          >
            <Box display="flex" alignItems="center" gap="4px">
              <Input
                {...inputProps}
                type="date"
                fontFamily="mono"
                aria-label="食べた日"
                ref={eatenOnRef}
                value={draft.eatenOn}
                onChange={(e) => set("eatenOn", e.target.value)}
              />
              {draft.eatenOn && (
                <IconButton
                  type="button"
                  variant="ghost"
                  size="xs"
                  flexShrink={0}
                  color="nm.inkMuted"
                  aria-label="食べた日をクリア"
                  disabled={saving}
                  onClick={() => set("eatenOn", "")}
                >
                  <LuX size={14} aria-hidden="true" />
                </IconButton>
              )}
            </Box>
          </FormField>
        )}
        <Box>
          <FormField
            label={
              <FieldLabel>お気に入り度（0〜100、空欄で未設定）</FieldLabel>
            }
            error={errorOf("rate")}
          >
            <RateInput
              label="お気に入り度"
              value={draft.rate}
              inputRef={rateRef}
              disabled={saving}
              onChange={(next) => set("rate", next)}
            />
          </FormField>
          {/* Outside the FormField, whose field context would hand the rate input's id to these inputs. */}
          {rate !== undefined && (
            <Box
              role="group"
              aria-label="店舗のお気に入り度への反映"
              mt="6px"
              display="grid"
              gap="4px"
            >
              {draft.shopIds.map((id) => (
                <Checkbox
                  key={id}
                  size="sm"
                  checked={rateShopIds.includes(id)}
                  onCheckedChange={(e) =>
                    set(
                      "rateShopIds",
                      e.checked === true
                        ? [...rateShopIds, id]
                        : rateShopIds.filter((other) => other !== id),
                    )
                  }
                >
                  <Box as="span" fontSize="12px">
                    {draft.shopIds.length === 1
                      ? "店舗のお気に入り度にも反映"
                      : `${options.find((o) => o.value === id)?.label ?? "店舗"}のお気に入り度にも反映`}
                  </Box>
                </Checkbox>
              ))}
            </Box>
          )}
        </Box>
        <Box
          gridColumn={{ md: "span 2" }}
          role="group"
          aria-label="食べたメニュー"
        >
          <FieldLabel>食べたメニュー（価格は任意、円）</FieldLabel>
          <MenuItemsEditor
            rows={draft.menuItems}
            errors={menuItemErrors}
            listError={menuItemsError}
            suggestions={menuSuggestions}
            onChange={setMenuItems}
            priceRef={priceRef}
          />
        </Box>
        <Box gridColumn={{ md: "span 2" }}>
          <FormField
            label={<FieldLabel>催事・出店先</FieldLabel>}
            error={errorOf("venueName")}
          >
            <VenueInput
              value={draft.venueName}
              onChange={(value) => set("venueName", value)}
              venues={venues.data}
              preferredVenueNames={preferredVenueNames}
              // The photos' venue keys an imported meal record without a shop.
              readOnly={importDraft?.shopIds.length === 0}
              disabled={saving}
            />
            {!!venues.error && (
              <Box role="alert" fontSize="12px">
                出店先の候補を読み込めませんでした。名前の入力と保存はできます。
                <ApiErrorCode error={venues.error} />
                <LoadableButton size="xs" onClick={() => venues.mutate()}>
                  再試行
                </LoadableButton>
              </Box>
            )}
          </FormField>
        </Box>
        <Box gridColumn={{ md: "span 2" }}>
          <FormField
            label={<FieldLabel>メモ（公開）</FieldLabel>}
            error={errorOf("publicNote")}
          >
            <Textarea
              {...inputProps}
              aria-label="メモ（公開）"
              rows={3}
              value={draft.publicNote}
              onChange={(e) => set("publicNote", e.target.value)}
            />
          </FormField>
        </Box>
        <Box gridColumn={{ md: "span 2" }}>
          <FormField
            label={<FieldLabel>メモ（自分用）</FieldLabel>}
            error={errorOf("privateNote")}
          >
            <Textarea
              {...inputProps}
              aria-label="メモ（自分用）"
              rows={3}
              value={draft.privateNote}
              onChange={(e) => set("privateNote", e.target.value)}
            />
          </FormField>
        </Box>
        {!importDraft && (
          <Box
            gridColumn={{ md: "span 2" }}
            pt="10px"
            borderTop="1px dashed"
            borderTopColor="nm.lineFaint"
          >
            <FieldLabel>記録の画像</FieldLabel>
            <MealRecordImageEditor
              draft={imageDraft}
              eatenOn={draft.eatenOn || undefined}
              disabled={saving}
            />
          </Box>
        )}
      </chakra.fieldset>
      {/* Outside the grid: a grid item sticks only within its own row. */}
      <Box
        position="sticky"
        // The venue page shows the form above the phone's fixed footer; the
        // others are in dialogs, which cover it.
        bottom={scope?.kind === "venue" ? "var(--nm-footer-h)" : 0}
        bg="nm.bg"
        borderTop="1px solid"
        borderTopColor="nm.lineFaint"
        borderBottomRadius="nmMd"
        px="16px"
        py="12px"
        display="flex"
        alignItems="center"
        justifyContent="flex-end"
        flexWrap="wrap"
        gap="8px"
      >
        {interrupted && (
          <Box role="alert" flexBasis="100%" fontSize="13px" color="nm.shuDeep">
            ログイン状態の確認中に処理を中断しました。保存済みの内容を確認して、もう一度操作してください。
          </Box>
        )}
        <Button
          variant="plain"
          px="14px"
          py="8px"
          h="auto"
          minH="auto"
          fontSize="13px"
          rounded="nmMd"
          bg="nm.paper"
          color="nm.inkMuted"
          border="1px solid"
          borderColor="nm.line"
          _hover={{ borderColor: "nm.ink", color: "nm.ink" }}
          disabled={saving}
          onClick={onCancel}
        >
          キャンセル
        </Button>
        {!importDraft && Boolean(onSaveDraft) && !savedId && (
          <LoadableButton
            disabled={
              saving ||
              (!mealRecord && !draftRecord && !shops) ||
              imageDraft.preparing
            }
            variant="plain"
            px="14px"
            py="8px"
            h="auto"
            minH="auto"
            fontSize="13px"
            fontWeight={600}
            rounded="nmMd"
            bg="nm.paper"
            color="nm.ink"
            border="1px solid"
            borderColor="nm.lineStrong"
            _hover={{ borderColor: "nm.ink" }}
            onClick={() => handleSave("draft")}
          >
            下書き保存
          </LoadableButton>
        )}
        <LoadableButton
          disabled={
            saving ||
            (!mealRecord && !draftRecord && !importDraft && !shops) ||
            imageDraft.preparing
          }
          variant="plain"
          px="18px"
          py="8px"
          h="auto"
          minH="auto"
          fontSize="13px"
          fontWeight={600}
          rounded="nmMd"
          bg="nm.ink"
          color="nm.paper"
          _hover={{ bg: "nm.inkSoft" }}
          onClick={() => handleSave("publish")}
        >
          {importDraft
            ? "この内容にする"
            : draftRecord
              ? "公開する"
              : "食べた記録を保存"}
        </LoadableButton>
      </Box>
    </Box>
  );
}
