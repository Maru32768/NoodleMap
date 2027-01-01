import { ApiErrorCode } from "@/components/api-error-code.tsx";
import { ScrollPage } from "@/components/layout/scroll-page.tsx";
import { LoadableButton } from "@/components/loadable-button.tsx";
import { Loading } from "@/components/loading.tsx";
import { SegmentedPicker } from "@/components/segmented-picker.tsx";
import { Button } from "@/components/ui/button.tsx";
import { MonitorLog } from "@/features/admin/monitor-log.tsx";
import { usageLine } from "@/features/admin/monitoring.ts";
import {
  mergedLatency,
  percentile,
  rangeColumns,
  requestBuckets,
  RequestRange,
  tallyTotal,
} from "@/features/admin/request-buckets.ts";
import { RequestChart } from "@/features/admin/request-chart.tsx";
import { RequestRoutes, routeName } from "@/features/admin/request-routes.tsx";
import { useDashboard } from "@/features/admin/use-dashboard.ts";
import { useDocumentTitle } from "@/utils/document-title.ts";
import { ADMIN_PATH } from "@/utils/path.ts";
import { Box, Flex, Heading, Text } from "@chakra-ui/react";
import dayjs from "dayjs";
import { useState } from "react";
import { LuArrowLeft } from "react-icons/lu";
import { Link } from "react-router";

const RANGES = [
  { id: "day", label: "24時間", span: "直近24時間", unit: "時刻" },
  { id: "week", label: "7日", span: "直近7日", unit: "時刻" },
  { id: "month", label: "30日", span: "直近30日", unit: "日付" },
] as const;

const QUANTILES = [
  { label: "p50", quantile: 0.5, color: "nm.ink" },
  { label: "p90", quantile: 0.9, color: "nm.kinchaDeep" },
  { label: "p99", quantile: 0.99, color: "nm.shu" },
] as const;

function formatCount(value: number) {
  return value.toLocaleString("ja-JP");
}

/** A percentage that is 0% only for nothing: a few among thousands would round down to it. */
function formatShare(part: number, total: number) {
  if (!total) {
    return "–";
  }
  const tenths = Math.round((part * 1000) / total);
  return part > 0 && tenths === 0 ? "<0.1%" : `${tenths / 10}%`;
}

/** Undefined is the latency of hours and endpoints without a response. */
function formatMs(ms: number | undefined) {
  if (ms === undefined) {
    return "–";
  }
  return Math.round(ms) < 1000
    ? `${Math.round(ms)}ms`
    : `${Math.round(ms / 100) / 10}s`;
}

/** Undefined is the usage of a resource that was never sampled. */
function formatPercent(percent: number | undefined) {
  return percent === undefined ? "–" : `${Math.round(percent * 10) / 10}%`;
}

function SectionHeading({ children }: { children: string }) {
  return (
    <Heading as="h2" fontFamily="display" fontSize="17px" color="nm.ink">
      {children}
    </Heading>
  );
}

export default function AdminRequestsPage() {
  useDocumentTitle("稼働状況");
  const [range, setRange] = useState<RequestRange>("day");
  const [route, setRoute] = useState<string>();
  const { data, error, isValidating, mutate } = useDashboard(range, route);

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
        稼働状況
      </Heading>
      <Text color="nm.inkSoft" fontSize="14px">
        サーバーが応答したAPIリクエスト、サーバーを動かすVMの使用率、外からの監視の記録です。
      </Text>

      {data ? (
        <Charts
          data={data}
          failure={error}
          range={range}
          onRange={setRange}
          onRoute={setRoute}
          refreshing={isValidating}
          onRefresh={() => mutate()}
        />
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
          稼働状況を読み込めませんでした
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

function Charts({
  data,
  failure,
  range,
  onRange,
  onRoute,
  refreshing,
  onRefresh,
}: {
  data: NonNullable<ReturnType<typeof useDashboard>["data"]>;
  failure: unknown;
  range: RequestRange;
  onRange: (range: RequestRange) => void;
  onRoute: (route: string | undefined) => void;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  // Every chart marks the column pointed at in any. Another range has other columns.
  const [pointed, setPointed] = useState<{
    range: RequestRange;
    index: number;
  }>();
  // The charts follow the answer on screen, which trails the pickers while the next one loads.
  const { span, unit } = RANGES.find((option) => option.id === data.range)!;
  const buckets = requestBuckets(data, data.range, data.readAt);
  const latency = mergedLatency(buckets);
  const total = buckets.reduce((sum, bucket) => sum + tallyTotal(bucket), 0);
  const sum = (key: "clientErrors" | "serverErrors") =>
    buckets.reduce((count, bucket) => count + bucket[key], 0);
  const pointing = {
    active: pointed?.range === data.range ? pointed.index : undefined,
    onActive: (index: number) => setPointed({ range: data.range, index }),
  };
  const { indexOf } = rangeColumns(data.range, data.readAt);
  const usage = (metric: Parameters<typeof usageLine>[1]) =>
    usageLine(data.hostUsage, metric, buckets.length, indexOf);
  const [cpu, memory, swap, rootDisk, dataDisk] = (
    ["cpu", "memory", "swap", "rootDisk", "dataDisk"] as const
  ).map(usage);
  // A whole scale, so that a line's height is how near the resource is to running out.
  const percent = { ...pointing, unit, columns: buckets, top: 100 } as const;

  return (
    <>
      <Flex align="center" justify="space-between" gap="12px" flexWrap="wrap">
        <SegmentedPicker
          label="期間"
          variant="segment"
          options={RANGES}
          value={range}
          onChange={onRange}
        />
        <Flex align="center" gap="8px" fontSize="12px" color="nm.inkMuted">
          {!!failure && (
            <Flex role="alert" align="center" gap="6px" color="nm.shu">
              更新できませんでした
              <ApiErrorCode error={failure} />
            </Flex>
          )}
          {dayjs(data.readAt).format("H:mm")}時点
          <LoadableButton
            size="xs"
            variant="outline"
            loading={refreshing}
            onClick={onRefresh}
          >
            更新
          </LoadableButton>
        </Flex>
      </Flex>

      <SectionHeading>リクエスト</SectionHeading>
      <Text color="nm.inkSoft" fontSize="13px">
        サーバーに届かなかったリクエストと、監視からの確認は数えません。
      </Text>
      {data.route !== undefined && (
        <Flex
          role="status"
          align="center"
          gap="8px"
          flexWrap="wrap"
          fontSize="13px"
          color="nm.ink"
        >
          <Box as="span" fontFamily="mono" fontWeight={700}>
            {routeName(data.route)}
          </Box>
          だけを表示中
          <Button
            size="xs"
            variant="outline"
            onClick={() => onRoute(undefined)}
          >
            絞り込みを解除
          </Button>
        </Flex>
      )}

      {total === 0 && (
        <Text fontSize="13px" color="nm.inkMuted">
          {data.route === undefined
            ? "この期間のリクエストはまだ記録されていません"
            : "この期間に、このエンドポイントへのリクエストはありません"}
        </Text>
      )}

      <RequestChart
        {...pointing}
        title={`${span}のリクエスト数`}
        unit={unit}
        tiles={[
          { label: "合計", value: formatCount(total) },
          { label: "4xx", value: formatCount(sum("clientErrors")) },
          { label: "5xx", value: formatCount(sum("serverErrors")) },
          {
            label: "エラー率(5xx)",
            value: formatShare(sum("serverErrors"), total),
          },
        ]}
        columns={buckets}
        series={[
          {
            label: "成功",
            color: "nm.ink",
            values: buckets.map((bucket) => bucket.succeeded),
          },
          {
            label: "4xx",
            color: "nm.kinchaDeep",
            values: buckets.map((bucket) => bucket.clientErrors),
          },
          {
            label: "5xx",
            color: "nm.shu",
            values: buckets.map((bucket) => bucket.serverErrors),
            marked: true,
          },
        ]}
        format={formatCount}
      />
      <RequestChart
        {...pointing}
        title={`${span}の応答時間`}
        unit={unit}
        tiles={QUANTILES.map(({ label, quantile }) => ({
          label,
          value: formatMs(percentile(latency, data.latencyBoundsMs, quantile)),
        }))}
        columns={buckets}
        series={QUANTILES.map(({ label, quantile, color }) => ({
          label,
          color,
          values: buckets.map((bucket) =>
            percentile(bucket.latency, data.latencyBoundsMs, quantile),
          ),
        }))}
        format={formatMs}
      />
      {data.routes.length > 0 && (
        <RequestRoutes
          routes={data.routes}
          boundsMs={data.latencyBoundsMs}
          selected={data.route}
          onSelect={onRoute}
          formatCount={formatCount}
          formatMs={formatMs}
        />
      )}

      <SectionHeading>VM</SectionHeading>
      {data.hostUsage.length === 0 && (
        <Text fontSize="13px" color="nm.inkMuted">
          この期間の使用率はまだ記録されていません
        </Text>
      )}
      <RequestChart
        {...percent}
        title={`${span}のCPU使用率`}
        tiles={[
          { label: "CPU 平均", value: formatPercent(cpu.average) },
          { label: "CPU 最大", value: formatPercent(cpu.peak) },
        ]}
        series={[
          { label: "平均", color: "nm.ink", values: cpu.averages },
          { label: "最大", color: "nm.kinchaDeep", values: cpu.peaks },
        ]}
        format={formatPercent}
      />
      <RequestChart
        {...percent}
        title={`${span}のメモリ使用率`}
        tiles={[
          { label: "メモリ 平均", value: formatPercent(memory.average) },
          { label: "メモリ 最大", value: formatPercent(memory.peak) },
          { label: "スワップ 最大", value: formatPercent(swap.peak) },
        ]}
        series={[
          { label: "メモリ", color: "nm.ink", values: memory.averages },
          { label: "スワップ", color: "nm.kinchaDeep", values: swap.averages },
        ]}
        format={formatPercent}
      />
      <RequestChart
        {...percent}
        title={`${span}のディスク使用率`}
        tiles={[
          { label: "起動ディスク", value: formatPercent(rootDisk.latest) },
          { label: "データディスク", value: formatPercent(dataDisk.latest) },
        ]}
        series={[
          { label: "起動ディスク", color: "nm.ink", values: rootDisk.averages },
          {
            label: "データディスク",
            color: "nm.kinchaDeep",
            values: dataDisk.averages,
          },
        ]}
        format={formatPercent}
      />

      <SectionHeading>監視</SectionHeading>
      <MonitorLog
        title={`${span}の稼働率と通知`}
        history={data.monitor}
        since={buckets[0].start}
        until={data.readAt}
        indexOf={indexOf}
      />
    </>
  );
}
