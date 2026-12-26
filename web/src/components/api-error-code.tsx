import { apiErrorCode, isApiError } from "@/utils/request.ts";
import { Box } from "@chakra-ui/react";

export function ApiErrorCode({ error }: { error: unknown }) {
  if (!isApiError(error)) {
    return null;
  }
  return (
    <Box
      as="code"
      display="block"
      fontSize="xs"
      overflowWrap="anywhere"
      userSelect="text"
    >
      {apiErrorCode(error)}
    </Box>
  );
}
