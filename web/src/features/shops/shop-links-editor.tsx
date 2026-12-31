import { Button } from "@/components/ui/button.tsx";
import {
  SHOP_LINK_TYPE_LABEL,
  SHOP_LINK_TYPES,
  SHOP_LINKS_MAX,
  ShopLinkInput,
  ShopLinkType,
  withLinkUrl,
} from "@/features/shops/shop-links.ts";
import { Box, Input, NativeSelect } from "@chakra-ui/react";

// Editor rows carry a stable id so React keys survive deleting a row.
export type ShopLinkRow = ShopLinkInput & { rowId: number };

let nextLinkRowId = 0;
export const newLinkRow = (link: ShopLinkInput): ShopLinkRow => ({
  ...link,
  rowId: nextLinkRowId++,
});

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

const linkInputProps = {
  w: "100%",
  px: "12px",
  py: "8px",
  h: "auto",
  bg: "nm.bg",
  border: "1px solid",
  borderColor: "nm.inkFaint",
  borderRadius: "nmMd",
  fontSize: "13px",
  color: "nm.ink",
  _focus: { borderColor: "nm.shu", bg: "nm.field", boxShadow: "none" },
  _invalid: { borderColor: "border.error" },
} as const;

export function ShopLinksEditor({
  links,
  onChange,
}: {
  links: ShopLinkRow[];
  onChange: (links: ShopLinkRow[]) => void;
}) {
  const update = (i: number, link: ShopLinkRow) =>
    onChange(links.map((l, j) => (j === i ? link : l)));

  return (
    <Box display="flex" flexDirection="column" gap="8px">
      {links.map((link, i) => (
        <Box
          key={link.rowId}
          role="group"
          aria-label={`リンク ${i + 1}`}
          display="flex"
          flexWrap="wrap"
          gap="6px"
          alignItems="center"
        >
          <NativeSelect.Root width="120px" size="sm">
            <NativeSelect.Field
              aria-label="種類"
              value={link.type}
              onChange={(e) =>
                update(i, { ...link, type: e.target.value as ShopLinkType })
              }
            >
              {SHOP_LINK_TYPES.map((type) => (
                <option key={type} value={type}>
                  {SHOP_LINK_TYPE_LABEL[type]}
                </option>
              ))}
            </NativeSelect.Field>
            <NativeSelect.Indicator />
          </NativeSelect.Root>
          <Box flex="2 1 220px">
            <Input
              {...linkInputProps}
              aria-label="URL"
              value={link.url}
              onChange={(e) => update(i, withLinkUrl(link, e.target.value))}
              fontFamily="mono"
              type="url"
              placeholder="https://..."
            />
          </Box>
          <Box flex="1 1 140px">
            <Input
              {...linkInputProps}
              aria-label="表示名（任意）"
              value={link.label ?? ""}
              onChange={(e) => update(i, { ...link, label: e.target.value })}
              fontFamily="body"
              placeholder="表示名（任意）"
            />
          </Box>
          <Button
            {...linkButtonProps}
            aria-label="リンクを削除"
            onClick={() => onChange(links.filter((_, j) => j !== i))}
          >
            削除
          </Button>
        </Box>
      ))}
      <Box>
        <Button
          {...linkButtonProps}
          disabled={links.length >= SHOP_LINKS_MAX}
          onClick={() =>
            onChange([...links, newLinkRow({ type: "other", url: "" })])
          }
        >
          ＋ リンクを追加
        </Button>
      </Box>
    </Box>
  );
}
