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
  const listboxId = useId();
  const [open, setOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);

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

  // Close on outside pointerdown instead of relying on blur's relatedTarget:
  // on iOS Safari tapping a button leaves relatedTarget null before click fires.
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
        setHighlightedIndex(-1);
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [panelOpen]);

  const handleContainerBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (
      event.relatedTarget instanceof Node &&
      !containerRef.current?.contains(event.relatedTarget)
    ) {
      setOpen(false);
      setHighlightedIndex(-1);
    }
  };

  const selectVenue = (name: string) => {
    onChange(name);
    setOpen(false);
    setShowAll(false);
    setHighlightedIndex(-1);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!canOpen) {
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!panelOpen) {
        setOpen(true);
        setHighlightedIndex(visible.length > 0 ? 0 : -1);
      } else if (visible.length > 0) {
        setHighlightedIndex((prev) => (prev + 1) % visible.length);
      }
      return;
    }
    if (event.key === "ArrowUp") {
      if (!panelOpen || visible.length === 0) {
        return;
      }
      event.preventDefault();
      setHighlightedIndex((prev) =>
        prev <= 0 ? visible.length - 1 : prev - 1,
      );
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
    if (event.key === "Escape" && panelOpen) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      setHighlightedIndex(-1);
    }
  };

  const activeOptionId =
    panelOpen && highlightedIndex >= 0 && highlightedIndex < visible.length
      ? `${listboxId}-opt-${highlightedIndex}`
      : undefined;

  return (
    <Box ref={containerRef} w="100%" onBlur={handleContainerBlur}>
      <Box display="flex" alignItems="center" gap="6px">
        <Input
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
            setHighlightedIndex(-1);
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
              setHighlightedIndex(-1);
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
              setHighlightedIndex(-1);
            }}
          >
            {panelOpen ? "閉じる" : "候補"}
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
                    id={`${listboxId}-opt-${index}`}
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
              {hiddenCount > 0 && (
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
              )}
              {query === "" &&
                showAll &&
                filtered.length > INITIAL_VISIBLE_VENUES && (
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
        </Box>
      )}
    </Box>
  );
}
