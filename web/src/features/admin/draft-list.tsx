import { LoadableButton } from "@/components/loadable-button.tsx";
import { ModalDialog } from "@/components/modal-dialog.tsx";
import { Button } from "@/components/ui/button.tsx";
import { toaster } from "@/components/ui/toaster.tsx";
import {
  type MealRecordDraft,
  useMealRecordDraftMutations,
} from "@/features/meal-records/api/use-meal-record-drafts.ts";
import { formatMealRecordDate } from "@/features/meal-records/meal-record-list.tsx";
import { PreferenceBadge } from "@/features/shops/rating-hearts.tsx";
import { isApiNotFound } from "@/utils/request.ts";
import { toastApiError } from "@/utils/toast.ts";
import { Box, Image } from "@chakra-ui/react";
import { useState } from "react";
import { LuPenLine, LuTrash2 } from "react-icons/lu";

export function DraftList({
  drafts,
  onEditDraft,
}: {
  drafts: readonly MealRecordDraft[];
  onEditDraft: (draft: MealRecordDraft) => void;
}) {
  const { deleteDraft } = useMealRecordDraftMutations();
  const [deleteTarget, setDeleteTarget] = useState<MealRecordDraft | null>(
    null,
  );
  const [deleteOpen, setDeleteOpen] = useState(false);

  const handleDelete = async (target: MealRecordDraft) => {
    const res = await deleteDraft(target.id);
    if (!res.ok) {
      if (isApiNotFound(res.error)) {
        setDeleteOpen(false);
      }
      toastApiError(res.error, {
        fallbackTitle: "下書きを削除できませんでした",
      });
      return;
    }
    setDeleteOpen(false);
    toaster.success({ description: "下書きを削除しました" });
  };

  return (
    <>
      <Box display="flex" flexDirection="column" gap="8px">
        {drafts.map((draft) => {
          const thumb =
            draft.images[0]?.thumbUrl ?? draft.images[0]?.url ?? null;
          const title =
            draft.shops.map((s) => s.name).join(" × ") ||
            draft.venueName ||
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
                  w="48px"
                  h="48px"
                  rounded="nmSm"
                  objectFit="cover"
                  flexShrink={0}
                />
              ) : (
                <Box
                  w="48px"
                  h="48px"
                  rounded="nmSm"
                  bg="nm.bgSoft"
                  color="nm.inkMuted"
                  display="grid"
                  placeItems="center"
                  fontSize="11px"
                  fontFamily="mono"
                  flexShrink={0}
                >
                  下書き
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
                      draft.shops.length > 0 || draft.venueName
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
                    fontSize="12px"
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
                    fontSize="12px"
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
                  fontSize="12px"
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
                  onClick={() => {
                    setDeleteTarget(draft);
                    setDeleteOpen(true);
                  }}
                >
                  <LuTrash2 size={13} aria-hidden="true" />
                </Button>
              </Box>
            </Box>
          );
        })}
      </Box>

      <ModalDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        width="100%"
        maxWidth="400px"
        title="下書きを削除"
      >
        <Box fontSize="13px" color="nm.ink">
          {deleteTarget &&
            `${
              deleteTarget.shops.map((s) => s.name).join(" × ") ||
              deleteTarget.venueName ||
              "店舗未設定"
            }(${formatMealRecordDate(deleteTarget.eatenOn)})`}
          の下書きを削除しますか?添付した画像もあわせて削除されます。この操作は取り消せません。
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
            onClick={() => setDeleteOpen(false)}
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
            color="nm.onAccent"
            _hover={{ opacity: 0.9 }}
            onClick={() =>
              deleteTarget ? handleDelete(deleteTarget) : undefined
            }
          >
            削除
          </LoadableButton>
        </Box>
      </ModalDialog>
    </>
  );
}
