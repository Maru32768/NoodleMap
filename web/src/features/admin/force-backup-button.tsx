import { LoadableButton } from "@/components/loadable-button.tsx";
import { ModalDialog } from "@/components/modal-dialog.tsx";
import { Button } from "@/components/ui/button.tsx";
import { toaster } from "@/components/ui/toaster.tsx";
import { forceBackup } from "@/features/admin/force-backup.ts";
import { toastApiError } from "@/utils/toast.ts";
import { Box } from "@chakra-ui/react";
import { type ComponentProps, useRef, useState } from "react";
import { LuDatabaseBackup } from "react-icons/lu";

export function ForceBackupButton({
  display = "flex",
  variant = "toolbar",
}: {
  display?: ComponentProps<typeof Button>["display"];
  variant?: "toolbar" | "menuItem";
}) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [running, setRunning] = useState(false);
  const runningRef = useRef(false);

  const handleRun = async () => {
    if (runningRef.current) {
      return;
    }
    runningRef.current = true;
    setRunning(true);
    try {
      const result = await forceBackup();
      if (!result.ok) {
        toastApiError(
          result.error,
          result.error.type === "backup_busy"
            ? undefined
            : { fallbackTitle: "DBバックアップを実行できませんでした" },
        );
        return;
      }

      setConfirmOpen(false);
      toaster.success({ description: "DBバックアップを実行しました" });
    } finally {
      runningRef.current = false;
      setRunning(false);
    }
  };

  return (
    <>
      <Button
        variant="plain"
        display={display}
        alignItems="center"
        justifyContent={variant === "menuItem" ? "flex-start" : "center"}
        gap={variant === "menuItem" ? "10px" : "6px"}
        w={variant === "menuItem" ? "100%" : undefined}
        px={variant === "menuItem" ? "12px" : { base: "10px", "2xl": "12px" }}
        py={variant === "menuItem" ? "10px" : "8px"}
        h="auto"
        minH="auto"
        flexShrink={0}
        whiteSpace="nowrap"
        rounded="nmMd"
        bg="nm.bg"
        color="nm.ink"
        border="1px solid"
        borderColor="nm.line"
        fontSize="13px"
        fontWeight={600}
        _hover={{ borderColor: "nm.ink" }}
        // The size of the other rows' icons (admin-settings-view.tsx).
        _icon={variant === "menuItem" ? { boxSize: "15px" } : undefined}
        aria-label={variant === "toolbar" ? "DBバックアップ" : undefined}
        title="DBバックアップ"
        onClick={() => setConfirmOpen(true)}
      >
        <LuDatabaseBackup aria-hidden="true" />
        <Box
          as="span"
          display={
            variant === "menuItem" ? "inline" : { base: "none", "2xl": "inline" }
          }
        >
          DBバックアップ
        </Box>
      </Button>

      <ModalDialog
        open={confirmOpen}
        onOpenChange={(open) => !running && setConfirmOpen(open)}
        closeOnEscapeOrOutside={!running}
        showCloseButton={!running}
        width="100%"
        maxWidth="420px"
        title="DBバックアップ"
        subtitle="FORCE BACKUP"
        icon={<LuDatabaseBackup size={18} />}
        iconBg="nm.ink"
      >
        <Box fontSize="13px" color="nm.ink">
          現在のデータベースを強制バックアップしますか?
        </Box>
        <Box fontSize="12px" color="nm.inkMuted" mt="6px">
          データに変更がない場合でもスナップショットを作成します。外部保存先が設定されている場合はアップロードも行います。完了まで数秒かかることがあります。
        </Box>
        <Box display="flex" justifyContent="flex-end" gap="8px" mt="20px">
          <Button
            variant="plain"
            px="14px"
            py="9px"
            h="auto"
            minH="auto"
            fontSize="13px"
            fontWeight={500}
            rounded="nmMd"
            bg="nm.paper"
            color="nm.inkMuted"
            border="1px solid"
            borderColor="nm.line"
            _hover={{ borderColor: "nm.ink", color: "nm.ink" }}
            disabled={running}
            onClick={() => setConfirmOpen(false)}
          >
            キャンセル
          </Button>
          <LoadableButton
            variant="plain"
            px="18px"
            py="9px"
            h="auto"
            minH="auto"
            fontSize="13px"
            fontWeight={600}
            rounded="nmMd"
            bg="nm.shu"
            color="nm.onAccent"
            _hover={{ bg: "nm.shuDeep" }}
            onClick={handleRun}
          >
            実行
          </LoadableButton>
        </Box>
      </ModalDialog>
    </>
  );
}
