import {
  getPreferenceTier,
  preferenceBadgeStyles,
} from "@/features/shops/preference-guide.tsx";
import { Box } from "@chakra-ui/react";

function formatRate(rate: number): string {
  return Number.isInteger(rate) ? String(rate) : rate.toFixed(1);
}

/**
 * Compact seal-style preference badge replacing 5-heart rounding.
 * Shows personal affinity (Maruの好み度), not an objective restaurant grade.
 */
export function PreferenceBadge({
  rate,
  size = "sm",
}: {
  rate: number | undefined;
  size?: "sm" | "md";
}) {
  if (rate === undefined) {
    return null;
  }
  const tier = getPreferenceTier(rate);
  const styles = preferenceBadgeStyles(tier.key);
  const label = tier.stamp
    ? `${tier.stamp}${formatRate(rate)}`
    : formatRate(rate);

  return (
    <Box
      as="span"
      display="inline-flex"
      alignItems="center"
      justifyContent="center"
      fontFamily="mono"
      fontVariantNumeric="tabular-nums"
      fontWeight={tier.stamp || tier.key === "near" ? 700 : 600}
      fontSize={size === "md" ? "0.75rem" : "0.6875rem"}
      lineHeight="1.3"
      px={
        tier.key === "base" || tier.key === "other"
          ? "0.125rem"
          : size === "md"
            ? "0.5rem"
            : "0.375rem"
      }
      py={size === "md" ? "0.1875rem" : "0.0625rem"}
      borderRadius="3px"
      whiteSpace="nowrap"
      title={tier.summary}
      {...styles}
    >
      {label}
    </Box>
  );
}

export function MiniHearts({ rate }: { rate: number | undefined }) {
  return <PreferenceBadge rate={rate} size="sm" />;
}

export function FavoriteRating({
  rate,
  compact = false,
}: {
  rate: number | undefined;
  compact?: boolean;
}) {
  if (rate === undefined) {
    return null;
  }
  const tier = getPreferenceTier(rate);
  const clamped = Math.max(0, Math.min(100, rate));
  const barColor =
    tier.key === "top" || tier.key === "repeat" || tier.key === "revisit"
      ? "nm.shu"
      : tier.key === "near"
        ? "nm.matcha"
        : "nm.inkMuted";

  return (
    <Box display="flex" flexDirection="column" gap="0.375rem">
      <Box display="flex" alignItems="center" gap="0.5rem">
        <PreferenceBadge rate={rate} size="md" />
        <Box
          flex="1"
          h="5px"
          borderRadius="full"
          bg="nm.lineFaint"
          overflow="hidden"
        >
          <Box
            h="100%"
            w={`${clamped}%`}
            bg={barColor}
            borderRadius="full"
            transition="width 0.2s"
          />
        </Box>
        <Box
          fontFamily="mono"
          fontVariantNumeric="tabular-nums"
          fontSize="0.8125rem"
          color="nm.ink"
          fontWeight={600}
          whiteSpace="nowrap"
        >
          {formatRate(rate)}
          <Box as="span" fontSize="0.625rem" color="nm.inkFaint">
            {compact ? " /100" : " / 100"}
          </Box>
        </Box>
      </Box>
      <Box fontSize="0.6875rem" color="nm.inkMuted" lineHeight="1.4">
        {tier.summary}
      </Box>
    </Box>
  );
}
