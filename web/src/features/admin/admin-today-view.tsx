import { ApiErrorCode } from "@/components/api-error-code.tsx";
import { Button } from "@/components/ui/button.tsx";
import { DraftList } from "@/features/admin/draft-list.tsx";
import { buildPhotoPrefill } from "@/features/admin/photo-prefill.ts";
import type { MealRecordDraft } from "@/features/meal-records/api/use-meal-record-drafts.ts";
import type { MealRecordFormPrefill } from "@/features/meal-records/meal-record-form.tsx";
import type { Shop } from "@/features/shops/api/use-shops.ts";
import { Box } from "@chakra-ui/react";
import { useEffect, useRef, useState } from "react";
import {
  LuBookOpen,
  LuCamera,
  LuInbox,
  LuPlus,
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
  drafts: readonly MealRecordDraft[] | undefined;
  draftsError?: unknown;
  onRetryDrafts?: () => void;
  inboxCount: number;
  userLocation: { lat: number; lng: number } | null;
  onEditDraft: (draft: MealRecordDraft) => void;
  onOpenAddMealRecord: (prefill?: MealRecordFormPrefill) => void;
  onOpenAddShop: () => void;
  onGoInbox: () => void;
  onGoLedger: () => void;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [readingExif, setReadingExif] = useState(false);

  const cancelExifRead = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setReadingExif(false);
  };

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handlePhotoSelect = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) {
      return;
    }
    const files = Array.from(fileList);
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setReadingExif(true);
    const prefill = await buildPhotoPrefill(
      files,
      shops,
      userLocation,
      controller.signal,
    );
    if (controller.signal.aborted) {
      return;
    }
    setReadingExif(false);
    onOpenAddMealRecord(prefill);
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
        <Box
          bg="nm.paper"
          border="1px solid"
          borderColor="nm.line"
          rounded="nmLg"
          p={{ base: "16px", md: "20px" }}
          display="flex"
          flexDirection="column"
          gap="12px"
        >
          <Box>
            <Box
              fontFamily="mono"
              fontSize="11px"
              letterSpacing="0.16em"
              color="nm.shu"
              fontWeight={700}
            >
              TODAY&apos;S BOWL
            </Box>
            <Box
              fontFamily="display"
              fontSize="17px"
              fontWeight={700}
              color="nm.ink"
            >
              今食べた一杯を記録する
            </Box>
            <Box fontSize="12px" color="nm.inkMuted" mt="2px">
              写真を選ぶと撮影日と最寄り店舗を自動で候補に入れて記録フォームを開きます。途中なら下書き保存もできます。
            </Box>
          </Box>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            hidden
            aria-label="記録する写真を選択"
            onChange={(e) => {
              void handlePhotoSelect(e.target.files);
              e.target.value = "";
            }}
          />

          <Box
            display="grid"
            gridTemplateColumns={{ base: "1fr", sm: "1.4fr 1fr" }}
            gap="8px"
          >
            <Button
              type="button"
              variant="plain"
              gap="8px"
              px="16px"
              py="12px"
              h="auto"
              minH="auto"
              rounded="nmMd"
              bg="nm.shu"
              color="nm.onAccent"
              fontSize="13px"
              fontWeight={700}
              _hover={{ bg: "nm.shuDeep" }}
              loading={readingExif}
              onClick={() => fileInputRef.current?.click()}
            >
              <LuCamera size={16} aria-hidden="true" />
              写真を選んで記録する
            </Button>
            <Button
              type="button"
              variant="plain"
              gap="8px"
              px="14px"
              py="12px"
              h="auto"
              minH="auto"
              rounded="nmMd"
              bg="nm.bg"
              color="nm.ink"
              border="1px solid"
              borderColor="nm.lineStrong"
              fontSize="13px"
              fontWeight={600}
              _hover={{ borderColor: "nm.ink" }}
              disabled={readingExif}
              onClick={() => {
                cancelExifRead();
                onOpenAddMealRecord();
              }}
            >
              <LuUtensils size={15} aria-hidden="true" />
              写真なしで記録する
            </Button>
          </Box>
        </Box>

        {/* Equal thirds while every label fits on one line; on narrow phones the last button wraps to its own row. */}
        <Box display="flex" flexWrap="wrap" gap="8px">
          {[
            {
              id: "add-shop",
              label: "気になる店を追加",
              icon: <LuPlus size={15} aria-hidden="true" />,
              onClick: onOpenAddShop,
            },
            {
              id: "inbox",
              label: `整理する(${inboxCount})`,
              icon: <LuInbox size={15} aria-hidden="true" />,
              onClick: onGoInbox,
            },
            {
              id: "ledger",
              label: "店舗台帳を開く",
              icon: <LuBookOpen size={15} aria-hidden="true" />,
              onClick: onGoLedger,
            },
          ].map(({ id, label, icon, onClick }) => (
            <Button
              key={id}
              variant="plain"
              flexDirection={{ base: "column", md: "row" }}
              justifyContent={{ base: "center", md: "flex-start" }}
              alignItems="center"
              gap={{ base: "4px", md: "8px" }}
              px={{ base: "6px", md: "12px" }}
              py="10px"
              flex="1 1 0"
              h="auto"
              minH="auto"
              minW="max-content"
              whiteSpace="nowrap"
              textAlign={{ base: "center", md: "left" }}
              lineHeight="1.3"
              rounded="nmMd"
              bg="nm.paper"
              border="1px solid"
              borderColor="nm.line"
              fontSize={{ base: "12px", md: "12px" }}
              fontWeight={600}
              color="nm.ink"
              _hover={{ borderColor: "nm.shu" }}
              onClick={() => {
                cancelExifRead();
                onClick();
              }}
            >
              <Box as="span" flexShrink={0} display="inline-flex">
                {icon}
              </Box>
              <Box as="span">{label}</Box>
            </Button>
          ))}
        </Box>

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
            <Box as="span" fontFamily="mono" fontSize="12px" color="nm.inkMuted">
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
              <div>
                <span>下書きを読み込めませんでした。</span>
                <ApiErrorCode error={draftsError} />
              </div>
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
              下書きはありません。記録フォームから｢下書き保存｣するとここに並びます。
            </Box>
          ) : (
            <DraftList
              drafts={drafts}
              onEditDraft={(draft) => {
                cancelExifRead();
                onEditDraft(draft);
              }}
            />
          )}
        </Box>
      </Box>
    </Box>
  );
}
