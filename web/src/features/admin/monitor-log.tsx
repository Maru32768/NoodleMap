import {
  incidentsBetween,
  MonitorHistory,
  siteChecksIn,
} from "@/features/admin/monitoring.ts";
import { PANEL, Tiles } from "@/features/admin/request-chart.tsx";
import { Box } from "@chakra-ui/react";
import dayjs from "dayjs";

/** Rounded down, so that only a range without a failed check reads 100%. */
function formatUptime(total: number, failed: number) {
  return total
    ? `${Math.floor(((total - failed) * 10000) / total) / 100}%`
    : "–";
}

function formatDuration(ms: number) {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) {
    return `${minutes}分`;
  }
  const hours = Math.floor(minutes / 60);
  return hours < 48
    ? `${hours}時間${minutes % 60 ? `${minutes % 60}分` : ""}`
    : `${Math.floor(hours / 24)}日`;
}

function formatTime(time: string) {
  return dayjs(time).format("M/D H:mm");
}

/**
 * How the monitor's checks of the site went in the hours on screen, and the problems it announced
 * that lasted into them.
 */
export function MonitorLog({
  title,
  history,
  since,
  until,
  indexOf,
}: {
  title: string;
  /** Undefined when the server has no monitor to ask or got no answer from it. */
  history: MonitorHistory | undefined;
  /** Start of the first column. */
  since: number;
  /** When the columns were read. */
  until: number;
  /** The column that takes an hour in, undefined for an hour outside them. */
  indexOf: (hour: string) => number | undefined;
}) {
  if (!history) {
    return (
      <Box as="section" aria-label={title} {...PANEL}>
        <Box fontSize="13px" color="nm.inkMuted">
          監視の記録を読めませんでした。監視が設定されていないか、応答がありません。
        </Box>
      </Box>
    );
  }
  const { total, failed } = siteChecksIn(history, indexOf);
  const incidents = incidentsBetween(history, since, until);

  return (
    <Box as="section" aria-label={title} {...PANEL}>
      <Tiles
        tiles={[
          { label: "稼働率", value: formatUptime(total, failed) },
          { label: "失敗した確認", value: `${failed} / ${total}回` },
          { label: "通知", value: `${incidents.length}件` },
        ]}
      />
      {incidents.length === 0 ? (
        <Box fontSize="13px" color="nm.inkMuted">
          この期間の通知はありません
        </Box>
      ) : (
        <Box as="ul" listStyleType="none" m="0" p="0" fontSize="13px">
          {incidents.map(({ id, message, from, to }) => (
            <Box
              as="li"
              key={`${id} ${from}`}
              display="flex"
              flexWrap="wrap"
              gap="2px 12px"
              py="8px"
              borderTop="1px solid"
              borderTopColor="nm.lineFaint"
            >
              <Box flex="1 1 240px" color="nm.ink">
                {message}
              </Box>
              <Box color="nm.inkMuted" whiteSpace="nowrap">
                {formatTime(from)} 〜{" "}
                {to ? (
                  `${formatTime(to)}(${formatDuration(Date.parse(to) - Date.parse(from))})`
                ) : (
                  <Box as="span" color="nm.shu" fontWeight={700}>
                    継続中
                  </Box>
                )}
              </Box>
            </Box>
          ))}
        </Box>
      )}
    </Box>
  );
}
