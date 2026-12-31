import { Button } from "@/components/ui/button.tsx";
import { ForceBackupButton } from "@/features/admin/force-backup-button.tsx";
import {
  ADMIN_ACCOUNT_PATH,
  ADMIN_REQUESTS_PATH,
  SEARCH_PATH,
} from "@/utils/path.ts";
import { Box } from "@chakra-ui/react";
import {
  LuChartColumn,
  LuFileCheck,
  LuImagePlus,
  LuMap,
  LuTags,
  LuUser,
} from "react-icons/lu";
import { Link } from "react-router";

export function AdminSettingsView({
  shopsLoaded,
  onOpenTagManagement,
  onOpenPhotoImport,
  onOpenShopEnrichment,
}: {
  shopsLoaded: boolean;
  onOpenTagManagement: () => void;
  onOpenPhotoImport: () => void;
  onOpenShopEnrichment: () => void;
}) {
  return (
    <Box
      h="100%"
      overflowY="auto"
      px="14px"
      pt="16px"
      pb="88px"
      display="flex"
      flexDirection="column"
      gap="12px"
    >
      <Box>
        <Box
          fontFamily="mono"
          fontSize="10px"
          letterSpacing="0.16em"
          color="nm.inkMuted"
          fontWeight={700}
        >
          SETTINGS &amp; TOOLS
        </Box>
        <Box fontFamily="display" fontSize="18px" fontWeight={700} color="nm.ink">
          設定･ツール
        </Box>
      </Box>

      <Box
        bg="nm.paper"
        border="1px solid"
        borderColor="nm.line"
        rounded="nmLg"
        p="14px"
        display="flex"
        flexDirection="column"
        gap="8px"
      >
        <Button
          variant="plain"
          justifyContent="flex-start"
          gap="10px"
          px="12px"
          py="10px"
          h="auto"
          minH="auto"
          rounded="nmMd"
          bg="nm.bg"
          border="1px solid"
          borderColor="nm.line"
          fontSize="13px"
          fontWeight={600}
          color="nm.ink"
          onClick={onOpenTagManagement}
        >
          <LuTags size={15} aria-hidden="true" />
          タグ管理
        </Button>
        <Button
          variant="plain"
          justifyContent="flex-start"
          gap="10px"
          px="12px"
          py="10px"
          h="auto"
          minH="auto"
          rounded="nmMd"
          bg="nm.bg"
          border="1px solid"
          borderColor="nm.line"
          fontSize="13px"
          fontWeight={600}
          color="nm.ink"
          disabled={!shopsLoaded}
          onClick={onOpenPhotoImport}
        >
          <LuImagePlus size={15} aria-hidden="true" />
          写真から一括取り込み
        </Button>
        <Button
          variant="plain"
          justifyContent="flex-start"
          gap="10px"
          px="12px"
          py="10px"
          h="auto"
          minH="auto"
          rounded="nmMd"
          bg="nm.bg"
          border="1px solid"
          borderColor="nm.line"
          fontSize="13px"
          fontWeight={600}
          color="nm.ink"
          disabled={!shopsLoaded}
          onClick={onOpenShopEnrichment}
        >
          <LuFileCheck size={15} aria-hidden="true" />
          調査結果を取り込み
        </Button>
        <ForceBackupButton variant="menuItem" />
        <Link to={ADMIN_REQUESTS_PATH} style={{ textDecoration: "none" }}>
          <Box
            display="flex"
            alignItems="center"
            gap="10px"
            px="12px"
            py="10px"
            rounded="nmMd"
            bg="nm.bg"
            border="1px solid"
            borderColor="nm.line"
            fontSize="13px"
            fontWeight={600}
            color="nm.ink"
          >
            <LuChartColumn size={15} aria-hidden="true" />
            リクエスト数
          </Box>
        </Link>
        {/* Stays under /admin/ so the installed Admin PWA never drops into an OS in-app browser bar. */}
        <Link to={ADMIN_ACCOUNT_PATH} style={{ textDecoration: "none" }}>
          <Box
            display="flex"
            alignItems="center"
            gap="10px"
            px="12px"
            py="10px"
            rounded="nmMd"
            bg="nm.bg"
            border="1px solid"
            borderColor="nm.line"
            fontSize="13px"
            fontWeight={600}
            color="nm.ink"
          >
            <LuUser size={15} aria-hidden="true" />
            マイページ(セッション･MCPトークン)
          </Box>
        </Link>
        <Link to={SEARCH_PATH} style={{ textDecoration: "none" }}>
          <Box
            display="flex"
            alignItems="center"
            gap="10px"
            px="12px"
            py="10px"
            rounded="nmMd"
            bg="nm.bg"
            border="1px solid"
            borderColor="nm.line"
            fontSize="13px"
            fontWeight={600}
            color="nm.ink"
          >
            <LuMap size={15} aria-hidden="true" />
            公開マップを開く
          </Box>
        </Link>
      </Box>
    </Box>
  );
}
