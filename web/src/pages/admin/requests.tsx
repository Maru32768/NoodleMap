import { ApiErrorCode } from "@/components/api-error-code.tsx";
import { ScrollPage } from "@/components/layout/scroll-page.tsx";
import { LoadableButton } from "@/components/loadable-button.tsx";
import { Loading } from "@/components/loading.tsx";
import { SegmentedPicker } from "@/components/segmented-picker.tsx";
import { Button } from "@/components/ui/button.tsx";
import {
  requestBuckets,
  RequestRange,
} from "@/features/admin/request-buckets.ts";
import { RequestChart } from "@/features/admin/request-chart.tsx";
import { useRequestCounts } from "@/features/admin/use-request-counts.ts";
import { useDocumentTitle } from "@/utils/document-title.ts";
import { ADMIN_PATH } from "@/utils/path.ts";
import { Box, Flex, Heading, Text } from "@chakra-ui/react";
import dayjs from "dayjs";
import { useState } from "react";
import { LuArrowLeft } from "react-icons/lu";
import { Link } from "react-router";

const RANGES = [
  {
    id: "day",
    label: "24時間",
    title: "直近24時間のリクエスト数",
    unit: "時刻",
  },
  { id: "month", label: "30日", title: "直近30日のリクエスト数", unit: "日付" },
] as const;

export default function AdminRequestsPage() {
  useDocumentTitle("リクエスト数");
  const { data, error, isValidating, mutate } = useRequestCounts();
  const [range, setRange] = useState<RequestRange>("day");
  const { title, unit } = RANGES.find((option) => option.id === range)!;

  return (
    <ScrollPage
      size="narrow"
      contentProps={{ display: "flex", flexDirection: "column", gap: "24px" }}
    >
      <Button asChild variant="outline" size="sm" alignSelf="flex-start">
        {/* Trailing slash keeps navigation inside admin-manifest.webmanifest's "/admin/" scope. */}
        <Link to={`${ADMIN_PATH}/`}>
          <LuArrowLeft aria-hidden="true" />
          管理画面に戻る
        </Link>
      </Button>
      <Heading as="h1" fontFamily="display" fontSize="24px" color="nm.ink">
        リクエスト数
      </Heading>
      <Text color="nm.inkSoft" fontSize="14px">
        サーバーが応答したAPIリクエストの数です。サーバーに届かなかったリクエストと、監視からの確認は数えません。
      </Text>

      {data ? (
        <>
          <Flex align="center" justify="space-between" gap="12px">
            <SegmentedPicker
              label="期間"
              variant="segment"
              options={RANGES}
              value={range}
              onChange={setRange}
            />
            <Flex align="center" gap="8px" fontSize="12px" color="nm.inkMuted">
              {dayjs(data.readAt).format("H:mm")}時点
              <LoadableButton
                size="xs"
                variant="outline"
                loading={isValidating}
                onClick={() => mutate()}
              >
                更新
              </LoadableButton>
            </Flex>
          </Flex>
          <RequestChart
            // Another range has other columns, so the column pointed at no longer exists.
            key={range}
            title={title}
            unit={unit}
            buckets={requestBuckets(data.counts, range, data.readAt)}
          />
        </>
      ) : error ? (
        // Error wins over loading so SWR's automatic retries don't flicker the alert.
        <Box
          role="alert"
          aria-busy={isValidating}
          display="flex"
          flexWrap="wrap"
          alignItems="center"
          justifyContent="center"
          gap="0.75rem"
          py="1rem"
          color="nm.inkMuted"
          fontSize="0.8125rem"
        >
          リクエスト数を読み込めませんでした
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
      ) : (
        <Loading size="lg" aria-label="読み込み中" />
      )}
    </ScrollPage>
  );
}
