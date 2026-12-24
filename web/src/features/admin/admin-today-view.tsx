import { LoadableButton } from "@/components/loadable-button.tsx";
import { ModalDialog } from "@/components/modal-dialog.tsx";
import { Button } from "@/components/ui/button.tsx";
import { toaster } from "@/components/ui/toaster.tsx";
import { QuickCaptureCard } from "@/features/admin/quick-capture-card.tsx";
import {
  type MealRecord,
  useMealRecordMutations,
} from "@/features/meal-records/api/use-meal-records.ts";
import { formatMealRecordDate } from "@/features/meal-records/meal-record-list.tsx";
import type { Shop } from "@/features/shops/api/use-shops.ts";
import { PreferenceBadge } from "@/features/shops/rating-hearts.tsx";
import { toastApiError } from "@/utils/toast.ts";
import { Box, Image } from "@chakra-ui/react";
import { useState } from "react";
import {
  LuBookOpen,
  LuInbox,
  LuPenLine,
  LuPlus,
  LuTrash2,
  LuUtensils,
} from "react-icons/lu";

export function AdminTodayView({
  shops,
  drafts,
  draftsError,
  onRetryDrafts,
  inboxCount,
  userLocation,
  onEditDraft,
  onOpenAddMealRecord,
  onOpenAddShop,
  onGoInbox,
  onGoLedger,
}: {
  shops: readonly Shop[] | undefined;
  drafts: readonly MealRecord[] | undefined;
  draftsError?: unknown;
  onRetryDrafts?: () => void;
  inboxCount: number;
  userLocation: { lat: number; lng: number } | null;
  onEditDraft: (draft: MealRecord) => void;
  onOpenAddMealRecord: () => void;
  onOpenAddShop: () => void;
  onGoInbox: () => void;
  onGoLedger: () => void;
}) {
  const { deleteMealRecord } = useMealRecordMutations();
  const [deleteTarget, setDeleteTarget] = useState<MealRecord | null>(null);

  const handleDelete = async (target: MealRecord) => {
    const res = await deleteMealRecord(target.id);
    if (!res.ok) {
      toastApiError(res.error, { fallbackTitle: "下書きを削除できませんでした" });
      return;
    }
    setDeleteTarget(null);
    toaster.success({ description: "下書きを削除しました" });
  };

  return (
    <Box
      h="100%"
      overflowY="auto"
      px={{ base: "12px", md: "24px" }}
      pt="16px"
      pb={{ base: "88px", md: "28px" }}
    >
      <Box
        maxW="820px"
        mx="auto"
        display="flex"
        flexDirection="column"
        gap="16px"
      >
        <QuickCaptureCard shops={shops} userLocation={userLocation} />

        {/* Secondary field shortcuts */}
        <Box
          display="grid"
          gridTemplateColumns={{ base: "repeat(2, 1fr)", md: "repeat(4, 1fr)" }}
          gap="8px"
        >
          <Button
            variant="plain"
            justifyContent="flex-start"
            gap="8px"
            px="12px"
            py="10px"
            h="auto"
            minH="auto"
            rounded="nmMd"
            bg="nm.paper"
            border="1px solid"
            borderColor="nm.line"
            fontSize="12px"
            fontWeight={600}
            color="nm.ink"
            _hover={{ borderColor: "nm.shu" }}
            onClick={onOpenAddMealRecord}
          >
            <LuUtensils size={14} aria-hidden="true" />
            今食べたを記録
          </Button>
          <Button
            variant="plain"
            justifyContent="flex-start"
            gap="8px"
            px="12px"
            py="10px"
            h="auto"
            minH="auto"
            rounded="nmMd"
            bg="nm.paper"
            border="1px solid"
            borderColor="nm.line"
            fontSize="12px"
            fontWeight={600}
            color="nm.ink"
            _hover={{ borderColor: "nm.shu" }}
            onClick={onOpenAddShop}
          >
            <LuPlus size={14} aria-hidden="true" />
            気になる店を追加
          </Button>
          <Button
            variant="plain"
            justifyContent="flex-start"
            gap="8px"
            px="12px"
            py="10px"
            h="auto"
            minH="auto"
            rounded="nmMd"
            bg="nm.paper"
            border="1px solid"
            borderColor="nm.line"
            fontSize="12px"
            fontWeight={600}
            color="nm.ink"
            _hover={{ borderColor: "nm.shu" }}
            onClick={onGoInbox}
          >
            <LuInbox size={14} aria-hidden="true" />
            整理する({inboxCount})
          </Button>
          <Button
            variant="plain"
            justifyContent="flex-start"
            gap="8px"
            px="12px"
            py="10px"
            h="auto"
            minH="auto"
            rounded="nmMd"
            bg="nm.paper"
            border="1px solid"
            borderColor="nm.line"
            fontSize="12px"
            fontWeight={600}
            color="nm.ink"
            _hover={{ borderColor: "nm.shu" }}
            onClick={onGoLedger}
          >
            <LuBookOpen size={14} aria-hidden="true" />
            店舗台帳を開く
          </Button>
        </Box>

        {/* Pending drafts */}
        <Box
          bg="nm.paper"
          border="1px solid"
          borderColor="nm.line"
          rounded="nmLg"
          p={{ base: "14px", md: "18px" }}
        >
          <Box
            display="flex"
            alignItems="baseline"
            justifyContent="space-between"
            mb="10px"
          >
            <Box
              fontFamily="display"
              fontSize="15px"
              fontWeight={700}
              color="nm.ink"
            >
              下書きの食べた記録
            </Box>
            <Box as="span" fontFamily="mono" fontSize="11px" color="nm.inkMuted">
              {drafts ? `${drafts.length}件` : "–"}
            </Box>
          </Box>

          {draftsError ? (
            <Box
              role="alert"
              display="flex"
              alignItems="center"
              justifyContent="space-between"
              gap="8px"
              fontSize="12px"
              color="nm.shuDeep"
              py="8px"
            >
              <span>下書きを読み込めませんでした。</span>
              {onRetryDrafts && (
                <Button
                  variant="outline"
                  size="xs"
                  borderColor="nm.lineStrong"
                  onClick={onRetryDrafts}
                >
                  再試行
                </Button>
              )}
            </Box>
          ) : drafts === undefined ? (
            <Box fontSize="12px" color="nm.inkMuted" py="8px">
              下書きを読み込み中...
            </Box>
          ) : drafts.length === 0 ? (
            <Box fontSize="12px" color="nm.inkMuted" py="8px">
              下書きはありません。店頭で撮った写真からさっと下書きを残しておけます。
            </Box>
          ) : (
            <Box display="flex" flexDirection="column" gap="8px">
              {drafts.map((draft) => {
                const thumb =
                  draft.images[0]?.thumbUrl ?? draft.images[0]?.url ?? null;
                const title =
                  draft.shops.map((s) => s.name).join(" × ") ||
                  draft.venue?.name ||
                  "店舗未設定";
                const noteText = draft.privateNote ?? draft.publicNote;
                return (
                  <Box
                    key={draft.id}
                    display="flex"
                    alignItems="center"
                    gap="10px"
                    p="10px"
                    bg="nm.bg"
                    rounded="nmMd"
                    border="1px solid"
                    borderColor="nm.lineFaint"
                  >
                    {thumb ? (
                      <Image
                        src={thumb}
                        alt=""
                        w="52px"
                        h="52px"
                        rounded="nmSm"
                        objectFit="cover"
                        flexShrink={0}
                      />
                    ) : (
                      <Box
                        w="52px"
                        h="52px"
                        rounded="nmSm"
                        bg="nm.bgSoft"
                        color="nm.inkFaint"
                        display="grid"
                        placeItems="center"
                        fontSize="10px"
                        fontFamily="mono"
                        flexShrink={0}
                      >
                        DRAFT
                      </Box>
                    )}
                    <Box flex="1" minW="0">
                      <Box
                        display="flex"
                        alignItems="center"
                        gap="6px"
                        flexWrap="wrap"
                      >
                        <Box
                          fontSize="13px"
                          fontWeight={700}
                          color={
                            draft.shops.length > 0 || draft.venue
                              ? "nm.ink"
                              : "nm.shuDeep"
                          }
                          whiteSpace="nowrap"
                          overflow="hidden"
                          textOverflow="ellipsis"
                        >
                          {title}
                        </Box>
                        <Box
                          as="span"
                          fontFamily="mono"
                          fontSize="11px"
                          color="nm.inkMuted"
                        >
                          {formatMealRecordDate(draft.eatenOn)}
                        </Box>
                        {draft.rate !== undefined && (
                          <PreferenceBadge rate={draft.rate} />
                        )}
                      </Box>
                      {draft.menuItems.length > 0 && (
                        <Box
                          fontSize="12px"
                          color="nm.inkSoft"
                          whiteSpace="nowrap"
                          overflow="hidden"
                          textOverflow="ellipsis"
                        >
                          {draft.menuItems.map((m) => m.name).join("･")}
                        </Box>
                      )}
                      {noteText && (
                        <Box
                          fontSize="11px"
                          color="nm.inkMuted"
                          whiteSpace="nowrap"
                          overflow="hidden"
                          textOverflow="ellipsis"
                        >
                          {noteText}
                        </Box>
                      )}
                    </Box>
                    <Box display="flex" alignItems="center" gap="4px" flexShrink={0}>
                      <Button
                        variant="plain"
                        px="10px"
                        py="6px"
                        h="auto"
                        minH="auto"
                        rounded="nmSm"
                        bg="nm.ink"
                        color="nm.paper"
                        fontSize="11px"
                        fontWeight={600}
                        onClick={() => onEditDraft(draft)}
                      >
                        <LuPenLine size={12} aria-hidden="true" />
                        編集･公開
                      </Button>
                      <Button
                        variant="plain"
                        w="28px"
                        h="28px"
                        minW="28px"
                        minH="28px"
                        p="0"
                        rounded="nmSm"
                        color="nm.inkMuted"
                        _hover={{ color: "nm.shu", bg: "nm.paper" }}
                        aria-label="下書きを削除"
                        onClick={() => setDeleteTarget(draft)}
                      >
                        <LuTrash2 size={13} aria-hidden="true" />
                      </Button>
                    </Box>
                  </Box>
                );
              })}
            </Box>
          )}
        </Box>
      </Box>

      <ModalDialog
        open={!!deleteTarget}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        width="100%"
        maxWidth="400px"
        title="下書きを削除"
      >
        <Box fontSize="13px" color="nm.ink">
          {deleteTarget && formatMealRecordDate(deleteTarget.eatenOn)}
          の下書きを削除しますか？添付した画像もあわせて削除されます。この操作は取り消せません。
        </Box>
        <Box display="flex" justifyContent="flex-end" gap="8px" mt="18px">
          <Button
            variant="plain"
            px="14px"
            py="8px"
            h="auto"
            minH="auto"
            fontSize="13px"
            rounded="nmMd"
            bg="nm.paper"
            color="nm.inkMuted"
            border="1px solid"
            borderColor="nm.line"
            onClick={() => setDeleteTarget(null)}
          >
            キャンセル
          </Button>
          <LoadableButton
            variant="plain"
            px="16px"
            py="8px"
            h="auto"
            minH="auto"
            fontSize="13px"
            fontWeight={600}
            rounded="nmMd"
            bg="nm.shu"
            color="white"
            _hover={{ opacity: 0.9 }}
            onClick={() =>
              deleteTarget ? handleDelete(deleteTarget) : undefined
            }
          >
            削除
          </LoadableButton>
        </Box>
      </ModalDialog>
    </Box>
  );
}
