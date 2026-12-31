import { Button } from "@/components/ui/button.tsx";
import type { SearchFilters } from "@/features/search/utils.ts";

const OVER_MAP_CHIP = {
  position: "relative",
  flexShrink: 0,
  px: "11px",
  py: "5px",
  bg: "nm.paper",
  borderColor: "nm.lineStrong",
  boxShadow: "0 2px 6px rgba(26, 22, 20, 0.14)",
  fontSize: "0.75rem",
  fontWeight: 600,
  lineHeight: 1.3,
  color: "nm.inkSoft",
  whiteSpace: "nowrap",
  // The row lets the map take taps between the chips.
  pointerEvents: "auto",
  // Offsets count from inside the 1px border: 44px tall from 3px above the chip, which clears the search bar,
  // and 3px to each side, half the gap to the next chip.
  _after: {
    content: '""',
    position: "absolute",
    top: "-4px",
    bottom: "calc(100% - 40px)",
    left: "-4px",
    right: "-4px",
  },
} as const;

export function Chip({
  active,
  color = "ink",
  compact = false,
  overMap = false,
  disabled = false,
  ariaLabel,
  onClick,
  children,
}: {
  active: boolean;
  color?: "shu" | "matcha" | "kincha" | "ink";
  compact?: boolean;
  overMap?: boolean;
  dot?: boolean;
  // Accessible name when the visible text alone would be ambiguous.
  ariaLabel?: string;
  // The enclosing group dims itself, so the chip keeps full opacity.
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  const activeBg =
    color === "shu"
      ? "nm.shu"
      : color === "matcha"
        ? "nm.matcha"
        : color === "kincha"
          ? "nm.kinchaDeep"
          : "nm.ink";

  return (
    <Button
      variant="plain"
      display="inline-flex"
      alignItems="center"
      gap="0.375rem"
      minW="auto"
      minH="auto"
      h="auto"
      px={compact ? "0.5rem" : "0.75rem"}
      py={compact ? "0.3125rem" : "0.4375rem"}
      bg={active ? activeBg : "nm.bg"}
      border="1px solid"
      borderColor={active ? activeBg : "nm.line"}
      borderRadius="full"
      fontSize={compact ? "0.6875rem" : "0.75rem"}
      fontWeight={500}
      color={active ? "nm.paper" : "nm.inkMuted"}
      transition="all 0.15s"
      userSelect="none"
      _hover={
        !active && !disabled
          ? { borderColor: "nm.lineStrong", color: "nm.ink" }
          : {}
      }
      _disabled={{ cursor: "not-allowed", opacity: 1 }}
      {...(overMap && {
        ...OVER_MAP_CHIP,
        ...(active && { bg: activeBg, borderColor: activeBg, color: "nm.onAccent" }),
      })}
      disabled={disabled}
      aria-label={ariaLabel}
      aria-pressed={active}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}

export function QuickFilterChips({
  filters,
  onFilterChange,
  overMap = false,
}: {
  filters: SearchFilters;
  onFilterChange: <K extends keyof SearchFilters>(
    key: K,
    value: SearchFilters[K],
  ) => void;
  overMap?: boolean;
}) {
  const isUnvisitedOnly = !filters.eaten && filters.wish;
  const look = overMap ? { overMap } : { compact: true };
  return (
    <>
      <Chip
        {...look}
        color="shu"
        active={filters.openAt === "now"}
        onClick={() =>
          onFilterChange("openAt", filters.openAt === "now" ? null : "now")
        }
      >
        今営業中
      </Chip>
      <Chip
        {...look}
        color="shu"
        active={filters.favMin >= 80}
        onClick={() => onFilterChange("favMin", filters.favMin >= 80 ? 0 : 80)}
      >
        80+
      </Chip>
      <Chip
        {...look}
        active={filters.walkMax === 10}
        onClick={() =>
          onFilterChange("walkMax", filters.walkMax === 10 ? 0 : 10)
        }
      >
        徒歩10分
      </Chip>
      <Chip
        {...look}
        color="kincha"
        active={isUnvisitedOnly}
        onClick={() => {
          if (isUnvisitedOnly) {
            onFilterChange("eaten", true);
            onFilterChange("wish", true);
          } else {
            onFilterChange("eaten", false);
            onFilterChange("wish", true);
          }
        }}
      >
        未食
      </Chip>
    </>
  );
}
