import { requestBuckets } from "@/features/admin/request-buckets.ts";
import { RequestChart } from "@/features/admin/request-chart.tsx";
import { Box } from "@chakra-ui/react";
import type { Meta, StoryObj } from "@storybook/react-vite";

const HOUR_MS = 60 * 60 * 1000;
const now = new Date(2026, 11, 31, 15, 40).getTime();

// A daily rhythm with a few errors, the same on every render.
const counts = Array.from({ length: 30 * 24 }, (_, back) => {
  const hour = new Date(now - back * HOUR_MS);
  const busy = Math.max(
    0,
    Math.sin(((hour.getHours() - 6) / 24) * 2 * Math.PI),
  );
  return {
    hour: new Date(
      Math.floor(hour.getTime() / HOUR_MS) * HOUR_MS,
    ).toISOString(),
    succeeded: Math.round(8 + busy * 180 + (back % 7) * 5),
    clientErrors: back % 5 === 0 ? 6 + (back % 3) : 0,
    serverErrors: back % 37 === 0 ? 3 : 0,
  };
});

const meta = {
  component: RequestChart,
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
    buckets: requestBuckets(counts, "day", now),
  },
} satisfies Meta<typeof RequestChart>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Day: Story = {};

export const Month: Story = {
  args: {
    title: "直近30日のリクエスト数",
    unit: "日付",
    buckets: requestBuckets(counts, "month", now),
  },
};

export const FewRequests: Story = {
  args: {
    buckets: requestBuckets(
      [
        { ...counts[0], succeeded: 1, clientErrors: 1, serverErrors: 1 },
        { ...counts[5], succeeded: 3, clientErrors: 0, serverErrors: 0 },
      ],
      "day",
      now,
    ),
  },
};

export const Empty: Story = {
  args: { buckets: requestBuckets([], "day", now) },
};
