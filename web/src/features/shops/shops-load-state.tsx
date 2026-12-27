import { ApiErrorCode } from "@/components/api-error-code.tsx";
import { LoadableButton } from "@/components/loadable-button.tsx";
import { Loading } from "@/components/loading.tsx";
import { useShops } from "@/features/shops/api/use-shops.ts";
import { Box } from "@chakra-ui/react";
import { ReactNode } from "react";

// Renders `children` once the shop list has loaded; until then shows a spinner,
// or a retryable error when the fetch failed. Shares the SWR cache with the page.
export function ShopsLoadState({
  children,
  allowPartial = false,
}: {
  children?: ReactNode;
  allowPartial?: boolean;
}) {
  const { shops, partialShops, error, isValidating, mutate } = useShops();

  if (shops) {
    return children;
  }

  // Error wins over loading so SWR's automatic retries don't flicker the alert.
  if (error) {
    const partial = allowPartial && !!partialShops;
    const alert = (
      <Box
        role="alert"
        aria-busy={isValidating}
        display="flex"
        flexWrap="wrap"
        alignItems="center"
        justifyContent="center"
        gap={partial ? "0.5rem" : "0.75rem"}
        px={partial ? "0.5rem" : "1.25rem"}
        py={partial ? "0.25rem" : "1rem"}
        color="nm.inkMuted"
        fontSize="0.8125rem"
      >
        {partial
          ? "一部の店舗を読み込めませんでした"
          : "店舗一覧を読み込めませんでした"}
        <ApiErrorCode error={error} />
        <LoadableButton
          size="sm"
          variant="outline"
          loading={isValidating}
          onClick={() => mutate()}
        >
          再試行
        </LoadableButton>
      </Box>
    );
    return (
      <>
        {alert}
        {partial && children}
      </>
    );
  }

  return (
    <Box display="flex" justifyContent="center" py="1rem">
      <Loading aria-label="読み込み中" />
    </Box>
  );
}
