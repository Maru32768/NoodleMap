import { Button } from "@/components/ui/button.tsx";
import { toaster } from "@/components/ui/toaster.tsx";
import {
  stripShopParam,
  type ZineHeaderInfo,
} from "@/features/search/search-url.ts";
import { toastError } from "@/utils/toast.ts";
import { Box } from "@chakra-ui/react";
import { LuShare2, LuX } from "react-icons/lu";

export function ZineBanner({
  zine,
  shopCount,
  onExit,
  compact = false,
}: {
  zine: ZineHeaderInfo;
  shopCount: number;
  onExit: () => void;
  compact?: boolean;
}) {
  const copyCurrentUrl = async () => {
    try {
      const shareSearch = stripShopParam(window.location.search);
      const url = `${window.location.origin}${window.location.pathname}${shareSearch}`;
      await navigator.clipboard.writeText(url);
      toaster.success({ description: "特集ZineのURLをコピーしました" });
    } catch {
      toastError({ title: "URLをコピーできませんでした" });
    }
  };

  return (
    <Box
      px={compact ? "0.875rem" : "1.25rem"}
      py={compact ? "0.625rem" : "0.75rem"}
      bg="#fdf3f0"
      borderBottom="1px solid"
      borderBottomColor="#e6bfb5"
      flexShrink={0}
    >
      <Box display="flex" alignItems="center" gap="0.375rem" mb="0.25rem">
        <Box
          as="span"
          px="0.375rem"
          py="0.0625rem"
          borderRadius="3px"
          bg="nm.shu"
          color="nm.paper"
          fontFamily="mono"
          fontSize="0.5625rem"
          fontWeight={700}
          letterSpacing="0.08em"
        >
          特集ZINE
        </Box>
        <Box
          as="span"
          fontFamily="mono"
          fontSize="0.625rem"
          color="nm.inkMuted"
        >
          {shopCount}軒収録
        </Box>
        <Box ml="auto" display="flex" alignItems="center" gap="0.25rem">
          <Button
            variant="plain"
            minW="auto"
            minH="auto"
            h="auto"
            px="0.375rem"
            py="0.1875rem"
            borderRadius="nmSm"
            fontSize="0.6875rem"
            color="nm.inkSoft"
            _hover={{ bg: "nm.paper", color: "nm.shu" }}
            aria-label="特集URLをコピー"
            onClick={copyCurrentUrl}
          >
            <LuShare2 size={12} aria-hidden="true" />
            共有
          </Button>
          <Button
            variant="plain"
            minW="auto"
            minH="auto"
            h="auto"
            px="0.375rem"
            py="0.1875rem"
            borderRadius="nmSm"
            fontSize="0.6875rem"
            color="nm.inkMuted"
            _hover={{ bg: "nm.paper", color: "nm.ink" }}
            onClick={onExit}
          >
            <LuX size={12} aria-hidden="true" />
            通常マップへ
          </Button>
        </Box>
      </Box>
      <Box
        fontFamily="display"
        fontSize={compact ? "0.9375rem" : "1rem"}
        fontWeight={700}
        color="nm.ink"
        lineHeight="1.35"
      >
        {zine.title}
      </Box>
      {zine.note && (
        <Box
          mt="0.1875rem"
          fontSize="0.75rem"
          color="nm.inkSoft"
          lineHeight="1.45"
        >
          {zine.note}
        </Box>
      )}
    </Box>
  );
}
