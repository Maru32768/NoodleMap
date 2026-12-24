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
  inboxCount: number;
  userLocation: { lat: number; lng: number } | null;
  onEditDraft: (draft: MealRecord) => void;
  onOpenAddMealRecord: () => void;
  onOpenAddShop: () => void;
  onGoInbox: () => void;
  onGoLedger: () => void;
}) {
  const { deleteMealRecord } = useMealRecordMutations();
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const handleDelete = async (id: string) => {
    const res = await deleteMealRecord(id);
    if (!res.ok) {
      toastApiError(res.error, { fallbackTitle: "下書きを削除できませんでした" });
      return;
    }
    setConfirmDeleteId(null);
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

          {!drafts || drafts.length === 0 ? (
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
                      {confirmDeleteId === draft.id ? (
                        <Button
                          variant="plain"
                          px="8px"
                          py="6px"
                          h="auto"
                          minH="auto"
                          rounded="nmSm"
                          bg="nm.shu"
                          color="nm.paper"
                          fontSize="11px"
                          fontWeight={600}
                          onClick={() => void handleDelete(draft.id)}
                        >
                          削除確定
                        </Button>
                      ) : (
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
                          onClick={() => setConfirmDeleteId(draft.id)}
                        >
                          <LuTrash2 size={13} aria-hidden="true" />
                        </Button>
                      )}
                    </Box>
                  </Box>
                );
              })}
            </Box>
          )}
        </Box>
      </Box>
    </Box>
  );
}
