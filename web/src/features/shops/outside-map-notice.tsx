import { Box, chakra } from "@chakra-ui/react";

export function OutsideMapNotice({
  count,
  onShow,
}: {
  count: number;
  onShow?: () => void;
}) {
  if (count <= 0 || !onShow) {
    return null;
  }
  return (
    <chakra.button
      type="button"
      w="100%"
      minH="2.75rem"
      px="1.25rem"
      py="0.5rem"
      display="flex"
      alignItems="center"
      justifyContent="space-between"
      gap="0.5rem"
      bg="nm.bg"
      border="none"
      borderTop="1px solid"
      borderColor="nm.lineFaint"
      fontSize="0.75rem"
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
      <Box as="span" fontWeight={600} color="nm.shuDeep" whiteSpace="nowrap">
        地図を動かして表示
      </Box>
    </chakra.button>
  );
}
