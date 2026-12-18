import { Button } from "@/components/ui/button.tsx";
import { mealRecordInputProps } from "@/features/meal-records/meal-record-input-props.ts";
import { filterSuggestionsByQuery } from "@/features/meal-records/menu-suggestions.ts";
import type { components } from "@/generated/api.ts";
import { Box, Input } from "@chakra-ui/react";
import {
  ComponentProps,
  FocusEvent,
  KeyboardEvent,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";

type Venue = components["schemas"]["Venue"];

const INITIAL_VISIBLE_VENUES = 8;

const accessoryButtonProps = {
  variant: "plain",
  type: "button",
  px: "10px",
  py: "6px",
  h: "auto",
  minH: "34px",
  minW: "auto",
  fontSize: "12px",
  color: "nm.inkMuted",
  bg: "nm.paper",
  border: "1px solid",
  borderColor: "nm.line",
  rounded: "nmMd",
  flexShrink: 0,
  _hover: { borderColor: "nm.ink", color: "nm.ink" },
} as const;

/**
 * Mobile-friendly 催事・出店先 input with inline tap-to-pick suggestions.
 * Uses an in-flow chip tray instead of `<datalist>` or a floating popover so
 * candidates stay visible and tappable above smartphone keyboards and inside
 * scrollable modals.
 */
export function VenueInput({
  value,
  onChange,
  venues,
  preferredVenueNames,
  readOnly,
  disabled,
  autoFocus,
  placeholder,
  inputStyleProps,
}: {
  value: string;
  onChange: (value: string) => void;
  venues: readonly Venue[] | undefined;
  /** Venue names from the currently selected shop's past records, surfaced first. */
  preferredVenueNames?: readonly string[];
  readOnly?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  placeholder?: string;
  inputStyleProps?: Omit<
    ComponentProps<typeof Input>,
    | "value"
    | "onChange"
    | "readOnly"
    | "disabled"
    | "autoFocus"
    | "placeholder"
    | "aria-label"
  >;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listboxId = useId();
  const [open, setOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [highlightedVenueId, setHighlightedVenueId] = useState<string | null>(
    null,
  );

  const preferredSet = useMemo(
    () => new Set(preferredVenueNames ?? []),
    [preferredVenueNames],
  );

  // Selected shop's past venues come first, followed by the server's recency order.
  const orderedVenues = useMemo(() => {
    const list = venues ?? [];
    if (preferredSet.size === 0) {
      return list;
    }
    const preferredRank = new Map(
      (preferredVenueNames ?? []).map((name, i) => [name, i]),
    );
    return [...list].sort((a, b) => {
      const aRank = preferredRank.get(a.name);
      const bRank = preferredRank.get(b.name);
      if (aRank !== undefined && bRank !== undefined) {
        return aRank - bRank;
      }
      if (aRank !== undefined) {
        return -1;
      }
      if (bRank !== undefined) {
        return 1;
      }
      return 0;
    });
  }, [venues, preferredSet, preferredVenueNames]);

  const query = value.trim();
  const filtered = useMemo(
    () => filterSuggestionsByQuery(orderedVenues, (v) => v.name, query),
    [orderedVenues, query],
  );
  const capped = query === "" && !showAll;
  const visible = capped ? filtered.slice(0, INITIAL_VISIBLE_VENUES) : filtered;
  const hiddenCount = filtered.length - visible.length;

  const canOpen = !readOnly && !disabled && orderedVenues.length > 0;
  const panelOpen = open && canOpen;
  const highlightedIndex =
    highlightedVenueId !== null
      ? visible.findIndex((venue) => venue.id === highlightedVenueId)
      : -1;

  // Close on outside pointerdown instead of relying on blur's relatedTarget:
  // on iOS Safari tapping a button leaves relatedTarget null before click fires.
  // Also intercept Escape on window capture so Zag's document-capture dialog
  // dismiss listener does not close or prompt discard while the tray is open.
  useEffect(() => {
    if (!panelOpen) {
      return;
    }
    const handlePointerDown = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !containerRef.current?.contains(event.target)
      ) {
        setOpen(false);
        setHighlightedVenueId(null);
      }
    };
    const handleWindowKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      setOpen(false);
      setHighlightedVenueId(null);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleWindowKeyDown, { capture: true });
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleWindowKeyDown, {
        capture: true,
      });
    };
  }, [panelOpen]);

  const handleContainerBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (
      event.relatedTarget instanceof Node &&
      !containerRef.current?.contains(event.relatedTarget)
    ) {
      setOpen(false);
      setHighlightedVenueId(null);
    }
  };

  const selectVenue = (name: string) => {
    onChange(name);
    setOpen(false);
    setShowAll(false);
    setHighlightedVenueId(null);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!canOpen || event.nativeEvent.isComposing) {
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!panelOpen) {
        setOpen(true);
        setHighlightedVenueId(visible[0]?.id ?? null);
      } else if (visible.length > 0) {
        const nextIndex = (highlightedIndex + 1) % visible.length;
        setHighlightedVenueId(visible[nextIndex].id);
      }
      return;
    }
    if (event.key === "ArrowUp") {
      if (!panelOpen || visible.length === 0) {
        return;
      }
      event.preventDefault();
      const nextIndex =
        highlightedIndex <= 0 ? visible.length - 1 : highlightedIndex - 1;
      setHighlightedVenueId(visible[nextIndex].id);
      return;
    }
    if (
      event.key === "Enter" &&
      panelOpen &&
      highlightedIndex >= 0 &&
      highlightedIndex < visible.length
    ) {
      event.preventDefault();
      selectVenue(visible[highlightedIndex].name);
      return;
    }
  };

  const activeOptionId =
    panelOpen && highlightedIndex >= 0 && highlightedIndex < visible.length
      ? `${listboxId}-opt-${visible[highlightedIndex].id}`
      : undefined;

  return (
    <Box ref={containerRef} w="100%" onBlur={handleContainerBlur}>
      <Box display="flex" alignItems="center" gap="6px">
        <Input
          ref={inputRef}
          {...mealRecordInputProps}
          {...inputStyleProps}
          flex="1"
          minW="0"
          aria-label="催事・出店先"
          role={readOnly ? undefined : "combobox"}
          aria-autocomplete={readOnly ? undefined : "list"}
          aria-expanded={readOnly ? undefined : panelOpen}
          aria-controls={panelOpen ? listboxId : undefined}
          aria-activedescendant={activeOptionId}
          autoComplete="off"
          autoFocus={autoFocus}
          maxLength={100}
          readOnly={readOnly}
          disabled={disabled}
          placeholder={placeholder}
          value={value}
          onFocus={() => {
            if (canOpen) {
              setOpen(true);
            }
          }}
          onChange={(e) => {
            onChange(e.target.value);
            if (canOpen) {
              setOpen(true);
            }
            setHighlightedVenueId(null);
          }}
          onKeyDown={handleKeyDown}
        />
        {!readOnly && !disabled && value !== "" && (
          <Button
            {...accessoryButtonProps}
            px="8px"
            aria-label="催事・出店先をクリア"
            onClick={() => {
              onChange("");
              setHighlightedVenueId(null);
              inputRef.current?.focus();
            }}
          >
            ×
          </Button>
        )}
        {canOpen && (
          <Button
            {...accessoryButtonProps}
            aria-expanded={panelOpen}
            aria-controls={panelOpen ? listboxId : undefined}
            bg={panelOpen ? "nm.bgSoft" : "nm.paper"}
            borderColor={panelOpen ? "nm.inkMuted" : "nm.line"}
            color={panelOpen ? "nm.ink" : "nm.inkMuted"}
            onClick={() => {
              setOpen((prev) => !prev);
              setHighlightedVenueId(null);
            }}
          >
            候補
          </Button>
        )}
      </Box>
      {panelOpen && (
        <Box
          mt="8px"
          p="8px"
          bg="nm.paper"
          border="1px solid"
          borderColor="nm.line"
          borderRadius="nmMd"
        >
          <Box fontSize="11px" color="nm.inkMuted" mb="6px">
            {query === ""
              ? "過去の出店先(新しい順･タップで入力)"
              : visible.length > 0
                ? "一致する出店先(タップで入力)"
                : "一致する出店先はありません(新しい出店先として登録されます)"}
          </Box>
          {visible.length > 0 && (
            <>
              <Box
                id={listboxId}
                role="listbox"
                aria-label="催事・出店先の候補"
                display="flex"
                flexWrap="wrap"
                gap="6px"
              >
                {visible.map((venue, index) => {
                  const selected = query !== "" && venue.name === query;
                  const highlighted = index === highlightedIndex;
                  const isShopVenue = preferredSet.has(venue.name);
                  return (
                    <Button
                      key={venue.id}
                      id={`${listboxId}-opt-${venue.id}`}
                      type="button"
                      role="option"
                      aria-selected={selected || highlighted}
                      variant="plain"
                      px="10px"
                      py="6px"
                      h="auto"
                      minH="34px"
                      minW="0"
                      maxW="100%"
                      display="inline-flex"
                      alignItems="center"
                      justifyContent="flex-start"
                      flexWrap="wrap"
                      gap="6px"
                      fontSize="12px"
                      fontWeight={selected ? 600 : 400}
                      lineHeight="1.3"
                      whiteSpace="normal"
                      textAlign="left"
                      color="nm.ink"
                      bg={selected || highlighted ? "nm.bgSoft" : "nm.bg"}
                      border="1px solid"
                      borderColor={
                        highlighted
                          ? "nm.shu"
                          : selected
                            ? "nm.shuSoft"
                            : "nm.line"
                      }
                      rounded="nmMd"
                      _hover={{ borderColor: "nm.ink", bg: "nm.bgSoft" }}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => selectVenue(venue.name)}
                    >
                      <Box as="span" minW="0" overflowWrap="anywhere">
                        {venue.name}
                      </Box>
                      {isShopVenue && (
                        <Box
                          as="span"
                          flexShrink={0}
                          px="5px"
                          py="1px"
                          bg="nm.paper"
                          color="nm.inkMuted"
                          borderRadius="nmSm"
                          fontSize="10px"
                          fontWeight={600}
                        >
                          この店舗
                        </Box>
                      )}
                    </Button>
                  );
                })}
              </Box>
              {(hiddenCount > 0 ||
                (query === "" &&
                  showAll &&
                  filtered.length > INITIAL_VISIBLE_VENUES)) && (
                <Box mt="6px">
                  {hiddenCount > 0 ? (
                    <Button
                      type="button"
                      variant="plain"
                      px="10px"
                      py="6px"
                      h="auto"
                      minH="34px"
                      minW="auto"
                      fontSize="12px"
                      color="nm.inkMuted"
                      border="1px dashed"
                      borderColor="nm.lineStrong"
                      rounded="nmMd"
                      _hover={{ borderColor: "nm.ink", color: "nm.ink" }}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setShowAll(true)}
                    >
                      他{hiddenCount}件を表示
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="plain"
                      px="10px"
                      py="6px"
                      h="auto"
                      minH="34px"
                      minW="auto"
                      fontSize="12px"
                      color="nm.inkMuted"
                      border="1px dashed"
                      borderColor="nm.lineStrong"
                      rounded="nmMd"
                      _hover={{ borderColor: "nm.ink", color: "nm.ink" }}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setShowAll(false)}
                    >
                      折りたたむ
                    </Button>
                  )}
                </Box>
              )}
            </>
          )}
        </Box>
      )}
    </Box>
  );
}
