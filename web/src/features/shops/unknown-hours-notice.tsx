import { Button } from "@/components/ui/button.tsx";
import { Box } from "@chakra-ui/react";

export function UnknownHoursNotice({
  count,
  onClearOpenAt,
  px = "1.25rem",
  borderPlacement = "top",
}: {
  count: number;
  onClearOpenAt?: () => void;
  px?: string;
  borderPlacement?: "top" | "bottom";
}) {
  if (count <= 0) {
    return null;
  }
  return (
    <Box
      px={px}
      py="0.375rem"
      bg="nm.bg"
      borderTop={borderPlacement === "top" ? "1px solid" : undefined}
      borderTopColor={borderPlacement === "top" ? "nm.lineFaint" : undefined}
      borderBottom={borderPlacement === "bottom" ? "1px solid" : undefined}
      borderBottomColor={
        borderPlacement === "bottom" ? "nm.lineFaint" : undefined
      }
      display="flex"
      alignItems="center"
      justifyContent="space-between"
      gap="0.5rem"
      fontSize="0.6875rem"
      color="nm.inkMuted"
      flexShrink={0}
    >
      <span>営業時間不明･不定休の{count}軒を除外中</span>
      {onClearOpenAt && (
        <Button
          variant="plain"
          minW="auto"
          minH="auto"
          h="auto"
          p="0"
          fontSize="0.6875rem"
          fontWeight={600}
          color="nm.shu"
          _hover={{ textDecoration: "underline" }}
          onClick={onClearOpenAt}
        >
          解除
        </Button>
      )}
    </Box>
  );
}
