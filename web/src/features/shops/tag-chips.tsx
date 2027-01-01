import { Button } from "@/components/ui/button.tsx";
import { Tag } from "@/features/shops/api/use-shops.ts";
import { SystemTagDef } from "@/features/shops/status.ts";
import { NM_COLORS } from "@/theme.ts";
import { Box } from "@chakra-ui/react";
import { tagFitsCategory } from "./shop-tags.ts";

// https://www.w3.org/TR/WCAG21/#dfn-relative-luminance
function relativeLuminance(hex: string) {
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const INK_LUMINANCE = relativeLuminance(NM_COLORS.ink._light.slice(1));

// Picks whichever of white and nmFixed.ink contrasts more with the tag's color.
export function getTagTextColor(color: string) {
  const raw = color.startsWith("#") ? color.slice(1) : color;
  const hex = /^[0-9a-f]{3}$/i.test(raw)
    ? [...raw].map((c) => c + c).join("")
    : raw;
  if (!/^[0-9a-f]{6}$/i.test(hex)) {
    return "white";
  }
  const luminance = relativeLuminance(hex);
  const onWhite = 1.05 / (luminance + 0.05);
  const onInk = (luminance + 0.05) / (INK_LUMINANCE + 0.05);
  return onWhite >= onInk ? "white" : "nmFixed.ink";
}

export function TagChips({
  tags,
  limit,
  size = "sm",
}: {
  tags: Tag[];
  limit?: number;
  size?: "xs" | "sm";
}) {
  if (tags.length === 0) {
    return null;
  }

  const visibleTags = limit ? tags.slice(0, limit) : tags;
  const rest = limit ? tags.length - visibleTags.length : 0;

  return (
    <Box display="flex" flexWrap="wrap" gap={size === "xs" ? "4px" : "6px"}>
      {visibleTags.map((tag) => (
        <Box
          key={tag.id}
          as="span"
          display="inline-flex"
          alignItems="center"
          gap="5px"
          maxW="100%"
          minH={size === "xs" ? "18px" : "22px"}
          px={size === "xs" ? "6px" : "8px"}
          py="1px"
          borderRadius="999px"
          bg={tag.color}
          color={getTagTextColor(tag.color)}
          fontSize="11px"
          fontWeight={600}
          lineHeight="1"
          whiteSpace="nowrap"
          title={tag.label}
        >
          {/* A flex container cannot show an ellipsis itself; its text needs a block of its own. */}
          <Box as="span" overflow="hidden" textOverflow="ellipsis" lineHeight="1.2">
            {tag.label}
          </Box>
        </Box>
      ))}
      {rest > 0 && (
        <Box
          as="span"
          display="inline-flex"
          alignItems="center"
          minH={size === "xs" ? "18px" : "22px"}
          px={size === "xs" ? "6px" : "8px"}
          borderRadius="999px"
          bg="nm.bg"
          color="nm.inkMuted"
          fontSize="11px"
          fontFamily="mono"
        >
          +{rest}
        </Box>
      )}
    </Box>
  );
}

// Read-only chips for a shop's auto-computed system tags. Visually distinguished
// from user tags (dashed outline + sparkle marker) to signal they are automatic.
export function SystemTagChips({
  tags,
  size = "sm",
}: {
  tags: readonly SystemTagDef[];
  size?: "xs" | "sm";
}) {
  if (tags.length === 0) {
    return null;
  }

  return (
    <Box display="flex" flexWrap="wrap" gap={size === "xs" ? "4px" : "6px"}>
      {tags.map((tag) => (
        <Box
          key={tag.slug}
          as="span"
          display="inline-flex"
          alignItems="center"
          gap="4px"
          minH={size === "xs" ? "18px" : "22px"}
          px={size === "xs" ? "6px" : "8px"}
          py="1px"
          borderRadius="999px"
          border="1px dashed"
          borderColor={tag.color}
          color={tag.color}
          fontSize="11px"
          fontWeight={600}
          lineHeight="1"
          whiteSpace="nowrap"
        >
          <Box
            as="span"
            w={size === "xs" ? "8px" : "9px"}
            h={size === "xs" ? "8px" : "9px"}
            flexShrink={0}
            display="grid"
            placeItems="center"
          >
            <svg
              viewBox="0 0 24 24"
              fill="currentColor"
              width="100%"
              height="100%"
            >
              <path d="M12 2l2.2 6.2L20 10l-5.8 1.8L12 18l-2.2-6.2L4 10l5.8-1.8z" />
            </svg>
          </Box>
          {tag.label}
        </Box>
      ))}
    </Box>
  );
}

export function TagSelector({
  tags,
  selectedIds,
  category,
  onChange,
}: {
  tags: Tag[];
  selectedIds: string[];
  category?: Tag["category"];
  onChange: (ids: string[]) => void;
}) {
  const selected = new Set(selectedIds);
  const visibleTags = category
    ? tags.filter((tag) => tagFitsCategory(tag, category))
    : tags;

  return (
    <Box display="flex" flexWrap="wrap" gap="6px">
      {visibleTags.map((tag) => {
        const active = selected.has(tag.id);
        return (
          <Button
            key={tag.id}
            variant="plain"
            display="inline-flex"
            alignItems="center"
            gap="7px"
            minW="auto"
            minH="auto"
            h="auto"
            px="9px"
            py="6px"
            border="1px solid"
            borderColor={active ? tag.color : "nm.line"}
            borderRadius="999px"
            bg={active ? tag.color : "nm.bg"}
            color={active ? getTagTextColor(tag.color) : "nm.inkMuted"}
            fontSize="12px"
            fontWeight={active ? 600 : 500}
            _hover={{
              borderColor: tag.color,
              color: active ? getTagTextColor(tag.color) : "nm.ink",
            }}
            onClick={() => {
              if (active) {
                onChange(selectedIds.filter((id) => id !== tag.id));
                return;
              }
              onChange([...selectedIds, tag.id]);
            }}
          >
            <Box
              as="span"
              boxSize="8px"
              borderRadius="full"
              bg={active ? "currentColor" : tag.color}
              opacity={active ? 0.9 : 1}
              flexShrink={0}
            />
            {tag.label}
          </Button>
        );
      })}
    </Box>
  );
}
