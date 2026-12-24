import { ShopThumb } from "@/components/shop-thumb.tsx";
import { Button } from "@/components/ui/button.tsx";
import type { ShopPick } from "@/features/shops/shop-picks.ts";
import { Box, chakra } from "@chakra-ui/react";
import { memo, useState } from "react";
import { LuChevronDown, LuChevronUp, LuSparkles } from "react-icons/lu";

export const ShopPicksStrip = memo(function ShopPicksStrip({
  picks,
  selectedId,
  onSelect,
}: {
  picks: readonly ShopPick[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const [collapsed, setCollapsed] = useState(false);

  if (picks.length === 0) {
    return null;
  }

  return (
    <Box
      px="0.75rem"
      pt="0.625rem"
      pb="0.5rem"
      borderBottom="1px solid"
      borderBottomColor="nm.line"
      bg="nm.bg"
    >
      <Box display="flex" alignItems="center" justifyContent="space-between">
        <Box
          display="flex"
          alignItems="center"
          gap="0.375rem"
          fontFamily="display"
          fontSize="0.75rem"
          fontWeight={700}
          color="nm.ink"
        >
          <LuSparkles
            size={13}
            color="var(--chakra-colors-nm-shu)"
            aria-hidden="true"
          />
          このエリアの3軒提案
        </Box>
        <Button
          variant="plain"
          minW="auto"
          minH="auto"
          h="auto"
          px="0.375rem"
          py="0.125rem"
          fontSize="0.6875rem"
          color="nm.inkMuted"
          _hover={{ color: "nm.ink" }}
          aria-expanded={!collapsed}
          onClick={() => setCollapsed((v) => !v)}
        >
          {collapsed ? (
            <>
              開く
              <LuChevronDown size={12} aria-hidden="true" />
            </>
          ) : (
            <>
              たたむ
              <LuChevronUp size={12} aria-hidden="true" />
            </>
          )}
        </Button>
      </Box>

      {!collapsed && (
        <Box
          mt="0.375rem"
          display="flex"
          flexDirection="column"
          gap="0.3125rem"
          role="list"
          aria-label="このエリアの3軒提案"
        >
          {picks.map((pick) => {
            const thumbUrl = pick.shop.coverThumbUrl ?? pick.shop.coverPhotoUrl;
            const active = pick.shop.id === selectedId;
            return (
              <Box key={pick.shop.id} role="listitem">
                <chakra.button
                  type="button"
                  aria-current={active ? "true" : undefined}
                  display="flex"
                  alignItems="center"
                  gap="0.5rem"
                  w="full"
                  textAlign="left"
                  px="0.5rem"
                  py="0.375rem"
                  borderRadius="nmSm"
                  bg={active ? "#fdf3f0" : "nm.paper"}
                  border="1px solid"
                  borderColor={active ? "nm.shu" : "nm.lineFaint"}
                  cursor="pointer"
                  transition="border-color 0.15s, background 0.15s"
                  _hover={{ borderColor: "nm.lineStrong", bg: "white" }}
                  onClick={() => onSelect(pick.shop.id)}
                >
                  <ShopThumb
                    catType={pick.shop.category}
                    closed={false}
                    size="md"
                    photo={thumbUrl ? { url: thumbUrl, alt: "" } : undefined}
                  />
                  <Box flex="1" minW="0">
                    <Box
                      display="flex"
                      alignItems="center"
                      gap="0.375rem"
                      minW="0"
                    >
                      <Box
                        as="span"
                        flexShrink={0}
                        px="0.3125rem"
                        py="0.0625rem"
                        borderRadius="3px"
                        fontSize="0.5625rem"
                        fontWeight={700}
                        bg={
                          pick.role === "favorite"
                            ? "nm.shu"
                            : pick.role === "wish"
                              ? "#7c5823"
                              : "nm.inkSoft"
                        }
                        color="nm.paper"
                        lineHeight="1.2"
                      >
                        {pick.badge}
                      </Box>
                      <Box
                        as="span"
                        fontFamily="display"
                        fontSize="0.8125rem"
                        fontWeight={700}
                        color="nm.ink"
                        whiteSpace="nowrap"
                        overflow="hidden"
                        textOverflow="ellipsis"
                      >
                        {pick.shop.name}
                      </Box>
                    </Box>
                    <Box
                      fontSize="0.6875rem"
                      color="nm.inkMuted"
                      whiteSpace="nowrap"
                      overflow="hidden"
                      textOverflow="ellipsis"
                      mt="0.0625rem"
                    >
                      {pick.reason}
                    </Box>
                  </Box>
                </chakra.button>
              </Box>
            );
          })}
        </Box>
      )}
    </Box>
  );
});
