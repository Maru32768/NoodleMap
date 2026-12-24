import { Button } from "@/components/ui/button.tsx";
import { mealRecordInputProps } from "@/features/meal-records/meal-record-input-props.ts";
import { MiniHearts } from "@/features/shops/rating-hearts.tsx";
import { Box, chakra, Input } from "@chakra-ui/react";
import type { RefObject } from "react";

function parseValidRate(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return undefined;
  }
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n < 0 || n > 100) {
    return undefined;
  }
  return n;
}

function nudgeByFive(raw: string, delta: 5 | -5): string {
  const current = parseValidRate(raw);
  if (current === undefined) {
    return delta > 0 ? "80" : "50";
  }
  const snapped =
    delta > 0
      ? Math.floor(current / 5) * 5 + 5
      : Math.ceil(current / 5) * 5 - 5;
  return String(Math.min(100, Math.max(0, snapped)));
}

export function RateInput({
  label,
  value,
  onChange,
  inputRef,
  disabled = false,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  inputRef?: RefObject<HTMLInputElement | null>;
  disabled?: boolean;
}) {
  const parsed = parseValidRate(value);
  const sliderValue = parsed !== undefined ? Math.round(parsed / 5) * 5 : 0;

  return (
    <Box display="flex" flexDirection="column" gap="6px">
      <Box display="flex" alignItems="center" gap="6px" flexWrap="wrap">
        <Input
          {...mealRecordInputProps}
          type="number"
          min={0}
          max={100}
          step={1}
          w="80px"
          fontFamily="mono"
          aria-label={label}
          placeholder="未設定"
          ref={inputRef}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
        />
        <Button
          type="button"
          variant="outline"
          size="xs"
          px="8px"
          fontFamily="mono"
          aria-label={`${label}を5下げる`}
          disabled={disabled || (parsed !== undefined && parsed <= 0)}
          onClick={() => onChange(nudgeByFive(value, -5))}
        >
          -5
        </Button>
        <Button
          type="button"
          variant="outline"
          size="xs"
          px="8px"
          fontFamily="mono"
          aria-label={`${label}を5上げる`}
          disabled={disabled || (parsed !== undefined && parsed >= 100)}
          onClick={() => onChange(nudgeByFive(value, 5))}
        >
          +5
        </Button>
        {parsed !== undefined && <MiniHearts rate={parsed} />}
        {value.trim() !== "" && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            px="6px"
            color="nm.inkMuted"
            aria-label={`${label}をクリア`}
            disabled={disabled}
            onClick={() => onChange("")}
          >
            クリア
          </Button>
        )}
      </Box>
      <Box display="flex" flexDirection="column" gap="2px">
        <chakra.input
          type="range"
          min={0}
          max={100}
          step={5}
          aria-label={`${label}スライダー`}
          aria-valuetext={parsed === undefined ? "未設定" : `${parsed}点`}
          value={sliderValue}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          w="full"
          h="32px"
          accentColor="var(--chakra-colors-nm-shu)"
          cursor="pointer"
          opacity={parsed === undefined ? 0.5 : 1}
        />
        <Box
          position="relative"
          h="14px"
          fontFamily="mono"
          fontSize="10px"
          color="nm.inkFaint"
          userSelect="none"
          aria-hidden="true"
        >
          <Box as="span" position="absolute" left="0%">
            0
          </Box>
          <Box
            as="span"
            position="absolute"
            left="50%"
            transform="translateX(-50%)"
          >
            50
          </Box>
          <Box
            as="span"
            position="absolute"
            left="80%"
            transform="translateX(-50%)"
          >
            80再訪
          </Box>
          <Box as="span" position="absolute" right="0%">
            100
          </Box>
        </Box>
      </Box>
    </Box>
  );
}
