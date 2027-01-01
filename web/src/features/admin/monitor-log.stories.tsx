import { MonitorLog } from "@/features/admin/monitor-log.tsx";
import { Box } from "@chakra-ui/react";
import type { Meta, StoryObj } from "@storybook/react-vite";

const HOUR = "2026-12-31T06:00:00.000Z";

const meta = {
  component: MonitorLog,
  decorators: [
    (Story) => (
      <Box maxW="640px">
        <Story />
      </Box>
    ),
  ],
  args: {
    title: "直近24時間の稼働率と通知",
    since: Date.parse("2026-12-30T07:00:00.000Z"),
    until: Date.parse("2026-12-31T06:40:00.000Z"),
    indexOf: (hour) => (hour === HOUR ? 0 : undefined),
    history: {
      incidents: [
        {
          id: "site",
          message: "サイトが応答しない: /api/v1/tags → HTTP 502",
          from: "2026-12-31T06:05:00.000Z",
          to: "2026-12-31T06:20:00.000Z",
        },
        {
          id: "disk-root",
          message: "ディスク使用率が91%: /",
          from: "2026-12-31T06:30:00.000Z",
        },
      ],
      siteChecks: [{ hour: HOUR, total: 288, failed: 3 }],
    },
  },
} satisfies Meta<typeof MonitorLog>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Incidents: Story = {};

export const Quiet: Story = {
  args: {
    history: {
      incidents: [],
      siteChecks: [{ hour: HOUR, total: 288, failed: 0 }],
    },
  },
};

/** The server has no monitor to ask, or got no answer from it. */
export const Unavailable: Story = { args: { history: undefined } };
