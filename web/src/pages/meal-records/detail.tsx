import { ApiErrorCode } from "@/components/api-error-code.tsx";
import { ScrollPage } from "@/components/layout/scroll-page.tsx";
import { LoadableButton } from "@/components/loadable-button.tsx";
import { Button } from "@/components/ui/button.tsx";
import { toaster } from "@/components/ui/toaster.tsx";
import { useMealRecord } from "@/features/meal-records/api/use-meal-records.ts";
import { mealRecordTitle } from "@/features/meal-records/meal-record-card.tsx";
import {
  formatMealRecordDate,
  MealRecordList,
} from "@/features/meal-records/meal-record-list.tsx";
import { useMealRecordsTarget } from "@/features/meal-records/record-navigation.tsx";
import { BackToMapLink } from "@/features/search/search-navigation.tsx";
import { PreferenceGuideButton } from "@/features/shops/preference-guide.tsx";
import { PreferenceBadge } from "@/features/shops/rating-hearts.tsx";
import { mealRecordShareUrl } from "@/utils/path.ts";
import { useDocumentTitle } from "@/utils/document-title.ts";
import { toastError } from "@/utils/toast.ts";
import { Box, Link } from "@chakra-ui/react";
import { LuShare2 } from "react-icons/lu";
import { Link as RouterLink, useParams } from "react-router";

async function shareMealRecord(id: string, title: string) {
  const url = mealRecordShareUrl(id);
  if (navigator.share && matchMedia("(pointer: coarse)").matches) {
    try {
      await navigator.share({ title, url });
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError")) {
        toastError({ title: "共有できませんでした" });
      }
    }
    return;
  }
  try {
    await navigator.clipboard.writeText(url);
    toaster.success({ description: "この一杯のURLをコピーしました" });
  } catch {
    toastError({ title: "URLをコピーできませんでした" });
  }
}

export default function MealRecordDetailPage() {
  const { mealRecordId } = useParams();
  const mealRecordsTarget = useMealRecordsTarget();
  const { data: record, error, isValidating, mutate } = useMealRecord(mealRecordId);
  const title = record ? mealRecordTitle(record) : undefined;
  useDocumentTitle(title ? `${title}の記録` : "食べた記録");

  const isNotFound = error?.status === 404;

  return (
    <ScrollPage>
      <Box display="flex" alignItems="center" gap="1rem" flexWrap="wrap">
        <BackToMapLink />
        <Link
          asChild
          fontSize="0.8125rem"
          color="nm.inkMuted"
          _hover={{ color: "nm.shu" }}
        >
          <RouterLink to={mealRecordsTarget}>食べた記録一覧</RouterLink>
        </Link>
      </Box>

      {!record ? (
        <Box mt="2rem">
          {isNotFound ? (
            <Box color="nm.inkMuted" fontSize="0.875rem">
              この食べた記録は見つかりませんでした。
            </Box>
          ) : error ? (
            <Box
              role="alert"
              display="flex"
              alignItems="center"
              gap="0.75rem"
              fontSize="0.875rem"
              color="nm.inkMuted"
            >
              <div>
                <span>食べた記録の読み込みに失敗しました</span>
                <ApiErrorCode error={error} />
              </div>
              <LoadableButton
                size="xs"
                variant="outline"
                loading={isValidating}
                onClick={() => mutate()}
              >
                再試行
              </LoadableButton>
            </Box>
          ) : (
            <Box fontSize="0.875rem" color="nm.inkMuted">
              読み込み中…
            </Box>
          )}
        </Box>
      ) : (
        <Box mt="1.5rem">
          <Box
            display="flex"
            alignItems="flex-start"
            justifyContent="space-between"
            gap="0.75rem"
            flexWrap="wrap"
            mb="1rem"
          >
            <Box minW="0">
              <Box
                display="inline-flex"
                alignItems="center"
                gap="0.5rem"
                mb="0.375rem"
              >
                <Box
                  as="span"
                  px="0.5rem"
                  py="0.125rem"
                  borderRadius="3px"
                  bg="nm.shu"
                  color="nm.paper"
                  fontSize="0.6875rem"
                  fontWeight={700}
                >
                  一杯の記録
                </Box>
                <Box
                  as="span"
                  fontFamily="mono"
                  fontSize="0.75rem"
                  color="nm.inkMuted"
                >
                  {formatMealRecordDate(record.eatenOn)}
                </Box>
              </Box>
              <Box
                as="h1"
                fontFamily="display"
                fontSize="1.5rem"
                fontWeight={700}
                color="nm.ink"
                lineHeight="1.3"
              >
                {title || "食べた記録"}
              </Box>
              {record.rate !== undefined && (
                <Box
                  mt="0.5rem"
                  display="flex"
                  alignItems="center"
                  gap="0.375rem"
                >
                  <PreferenceBadge rate={record.rate} />
                  <PreferenceGuideButton />
                </Box>
              )}
            </Box>
            <Button
              variant="outline"
              size="sm"
              bg="nm.paper"
              borderColor="nm.lineStrong"
              color="nm.ink"
              _hover={{ borderColor: "nm.shu", color: "nm.shu" }}
              onClick={() => shareMealRecord(record.id, title || "食べた記録")}
            >
              <LuShare2 aria-hidden="true" />
              この一杯を共有
            </Button>
          </Box>

          <MealRecordList mealRecords={[record]} showShareLink={false} />
        </Box>
      )}
    </ScrollPage>
  );
}
