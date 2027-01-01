import {
  percentile,
  requestBuckets,
} from "@/features/admin/request-buckets.ts";
import { RequestChart } from "@/features/admin/request-chart.tsx";
import { Box } from "@chakra-ui/react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { ComponentProps, useState } from "react";

const HOUR_MS = 60 * 60 * 1000;
const now = new Date(2026, 11, 31, 15, 40).getTime();
const BOUNDS = [10, 100, 1000];

// A daily rhythm with a few errors and a slow tail, the same on every render. No request at night.
const requestCounts = Array.from({ length: 30 * 24 }, (_, back) => {
  const hour = new Date(now - back * HOUR_MS);
  const busy = Math.max(
    0,
    Math.sin(((hour.getHours() - 6) / 24) * 2 * Math.PI),
  );
  const succeeded = Math.round(busy * 180 + (busy && (back % 7) * 5));
  const clientErrors = busy && back % 5 === 0 ? 6 + (back % 3) : 0;
  const serverErrors = busy && back % 37 === 0 ? 3 : 0;
  const slow = Math.round(succeeded * 0.05) + serverErrors;
  return {
    hour: new Date(
      Math.floor(hour.getTime() / HOUR_MS) * HOUR_MS,
    ).toISOString(),
    succeeded,
    clientErrors,
    serverErrors,
    latency: [
      succeeded - Math.round(succeeded * 0.05) - Math.round(succeeded * 0.3),
      Math.round(succeeded * 0.3) + clientErrors,
      slow,
      0,
    ],
  };
});

function counts(range: "day" | "week" | "month", requests = requestCounts) {
  const buckets = requestBuckets(
    { requestCounts: requests, latencyBoundsMs: BOUNDS },
    range,
    now,
  );
  return {
    columns: buckets,
    series: [
      {
        label: "成功",
        color: "nm.ink",
        values: buckets.map((bucket) => bucket.succeeded),
      },
      {
        label: "4xx",
        color: "nm.kincha",
        values: buckets.map((bucket) => bucket.clientErrors),
      },
      {
        label: "5xx",
        color: "nm.shu",
        values: buckets.map((bucket) => bucket.serverErrors),
        marked: true,
      },
    ],
  };
}

function Pointable(args: ComponentProps<typeof RequestChart>) {
  const [active, setActive] = useState<number>();
  return <RequestChart {...args} active={active} onActive={setActive} />;
}

const meta = {
  component: RequestChart,
  render: (args) => <Pointable {...args} />,
  decorators: [
    (Story) => (
      <Box maxW="640px">
        <Story />
      </Box>
    ),
  ],
  args: {
    title: "直近24時間のリクエスト数",
    unit: "時刻",
    tiles: [
      { label: "合計", value: "1,234" },
      { label: "4xx", value: "56" },
      { label: "5xx", value: "3" },
      { label: "エラー率(5xx)", value: "0.2%" },
    ],
    ...counts("day"),
    format: (value) => value.toLocaleString("ja-JP"),
    active: undefined,
    onActive: () => {},
  },
} satisfies Meta<typeof RequestChart>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Day: Story = {};

export const Week: Story = {
  args: { title: "直近7日のリクエスト数", ...counts("week") },
};

export const Month: Story = {
  args: { title: "直近30日のリクエスト数", unit: "日付", ...counts("month") },
};

/** The hours without a request have no latency, so the lines break there. */
export const Latency: Story = {
  args: {
    title: "直近24時間の応答時間",
    tiles: [
      { label: "p50", value: "8ms" },
      { label: "p90", value: "91ms" },
      { label: "p99", value: "820ms" },
    ],
    series: (
      [
        ["p50", 0.5, "nm.ink"],
        ["p90", 0.9, "nm.kincha"],
        ["p99", 0.99, "nm.shu"],
      ] as const
    ).map(([label, quantile, color]) => ({
      label,
      color,
      values: counts("day").columns.map((bucket) =>
        percentile(bucket.latency, BOUNDS, quantile),
      ),
    })),
    format: (ms) => `${Math.round(ms)}ms`,
  },
};

/** A scale that ends at 100%, whatever the values reach. */
export const Usage: Story = {
  args: {
    title: "直近24時間のCPU使用率",
    tiles: [
      { label: "CPU 平均", value: "6.4%" },
      { label: "CPU 最大", value: "72%" },
    ],
    series: [
      {
        label: "平均",
        color: "nm.ink",
        values: counts("day").columns.map((_, hour) => 4 + (hour % 5)),
      },
      {
        label: "最大",
        color: "nm.kinchaDeep",
        values: counts("day").columns.map((_, hour) => 20 + ((hour * 13) % 53)),
      },
    ],
    format: (percent) => `${percent}%`,
    top: 100,
  },
};

export const FewRequests: Story = {
  args: counts("day", [
    { ...requestCounts[0], succeeded: 1, clientErrors: 1, serverErrors: 1 },
    { ...requestCounts[5], succeeded: 3, clientErrors: 0, serverErrors: 0 },
  ]),
};

export const Empty: Story = {
  args: counts("day", []),
};
