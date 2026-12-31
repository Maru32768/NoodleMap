import { Box, chakra } from "@chakra-ui/react";

export function OutsideMapNotice({
  count,
  onShow,
  px = "1.25rem",
  borderPlacement = "top",
}: {
  count: number;
  onShow?: () => void;
  px?: string;
  borderPlacement?: "top" | "bottom";
}) {
  if (count <= 0 || !onShow) {
    return null;
  }
  return (
    <chakra.button
      type="button"
      w="100%"
      minH="2.75rem"
      px={px}
      py="0.5rem"
      display="flex"
      alignItems="center"
      justifyContent="space-between"
      gap="0.5rem"
      bg="nm.bg"
      border="none"
      borderTop={borderPlacement === "top" ? "1px solid" : undefined}
      borderBottom={borderPlacement === "bottom" ? "1px solid" : undefined}
      borderColor="nm.lineFaint"
      fontSize="0.6875rem"
      color="nm.inkMuted"
      textAlign="left"
      cursor="pointer"
      flexShrink={0}
      _hover={{ bg: "nm.bgSoft" }}
      _active={{ bg: "nm.bgSoft" }}
      _focusVisible={{
        outline: "2px solid",
        outlineColor: "nm.shu",
        outlineOffset: "-2px",
      }}
      onClick={onShow}
    >
      <span>地図の外に{count}件</span>
      <Box as="span" fontWeight={600} color="nm.shu" whiteSpace="nowrap">
        地図を動かして表示
      </Box>
    </chakra.button>
  );
}
