import { Button } from "@/components/ui/button.tsx";
import {
  PopoverBody,
  PopoverContent,
  PopoverHeader,
  PopoverRoot,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover.tsx";
import { Box } from "@chakra-ui/react";
import { LuCircleHelp } from "react-icons/lu";

export type PreferenceTierKey =
  | "top"
  | "repeat"
  | "revisit"
  | "near"
  | "good"
  | "base"
  | "other";

export interface PreferenceTier {
  key: PreferenceTierKey;
  stamp: string | null;
  summary: string;
}

export const PREFERENCE_GUIDE_INTRO =
  "お店の良し悪しの評価ではなく、あくまで｢Maruの好みにどれだけ合致したか･また食べに行きたいか｣の個人的なメモです。";

export const PREFERENCE_GUIDE_ROWS: ReadonlyArray<{
  key: PreferenceTierKey;
  label: string;
  description: string;
}> = [
  {
    key: "top",
    label: "最推し100",
    description:
      "週1で食べたいくらい好みのど真ん中。ここ目当てに引っ越しすら考えるレベル",
  },
  {
    key: "repeat",
    label: "推し90",
    description: "何回でも通いたくなるほど好みに合う",
  },
  {
    key: "revisit",
    label: "再訪80",
    description: "ぜひまた食べに行きたい",
  },
  {
    key: "near",
    label: "70",
    description:
      "好きだが少し自分のストライクゾーンとは違う方向。近くに来たら積極的にまた行きたい",
  },
  {
    key: "good",
    label: "60",
    description: "美味しくいただいた。近くに用事があればまた寄りたい",
  },
  {
    key: "base",
    label: "50(基準)",
    description: "普通に美味しくいただいた(自分の基準点)。新規開拓を優先しがち",
  },
  {
    key: "other",
    label: "50未満",
    description: "自分の好みとは少し方向性が違った一杯",
  },
];

export function getPreferenceTier(rate: number): PreferenceTier {
  if (rate >= 100) {
    return {
      key: "top",
      stamp: "最推し",
      summary: "週1で食べたいくらい好みのど真ん中",
    };
  }
  if (rate >= 90) {
    return {
      key: "repeat",
      stamp: "推し",
      summary: "何回でも通いたくなるほど好みに合う",
    };
  }
  if (rate >= 80) {
    return {
      key: "revisit",
      stamp: "再訪",
      summary: "ぜひまた食べに行きたい",
    };
  }
  if (rate >= 70) {
    return {
      key: "near",
      stamp: null,
      summary: "近くに来たら積極的にまた行きたい",
    };
  }
  if (rate >= 60) {
    return {
      key: "good",
      stamp: null,
      summary: "近くに用事があればまた寄りたい",
    };
  }
  if (rate >= 50) {
    return {
      key: "base",
      stamp: null,
      summary: "普通に美味しくいただいた(基準点)",
    };
  }
  return {
    key: "other",
    stamp: null,
    summary: "好みとは少し方向性が違った一杯",
  };
}

export function preferenceBadgeStyles(key: PreferenceTierKey) {
  switch (key) {
    case "top":
      return {
        bg: "#8c2e21",
        color: "#ffefc2",
        border: "1px solid",
        borderColor: "#d4a96a",
      };
    case "repeat":
      return {
        bg: "nm.shu",
        color: "nm.paper",
        border: "1px solid",
        borderColor: "nm.shu",
      };
    case "revisit":
      return {
        bg: "nm.shuTint",
        color: "nm.shu",
        border: "1px solid",
        borderColor: "nm.shu",
      };
    case "near":
      return {
        bg: "nm.matchaTint",
        color: "nm.matchaDeep",
        border: "1px solid",
        borderColor: "nm.matcha",
      };
    case "good":
      return {
        bg: "nm.bg",
        color: "nm.inkSoft",
        border: "1px solid",
        borderColor: "nm.lineStrong",
      };
    case "base":
      return {
        bg: "transparent",
        color: "nm.inkBase",
        border: "1px solid",
        borderColor: "transparent",
      };
    case "other":
      return {
        bg: "transparent",
        color: "nm.inkMuted",
        border: "1px solid",
        borderColor: "transparent",
      };
  }
}

export function PreferenceGuideButton() {
  return (
    <PopoverRoot
      lazyMount
      unmountOnExit
      positioning={{ placement: "bottom-start" }}
    >
      <PopoverTrigger asChild>
        <Button
          variant="plain"
          size="xs"
          minW="28px"
          minH="28px"
          w="28px"
          h="28px"
          p="0"
          borderRadius="full"
          color="nm.inkMuted"
          _hover={{ color: "nm.shu", bg: "nm.bgSoft" }}
          aria-label="お気に入り度のめやす"
          title="お気に入り度のめやす"
        >
          <LuCircleHelp size={14} aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        w="332px"
        maxW="calc(100vw - 2rem)"
        bg="nm.paper"
        border="1px solid"
        borderColor="nm.lineStrong"
        borderRadius="nmMd"
        boxShadow="nmLg"
        zIndex={1500}
      >
        <PopoverHeader
          px="0.875rem"
          pt="0.75rem"
          pb="0.5rem"
          borderBottom="1px solid"
          borderColor="nm.lineFaint"
        >
          <PopoverTitle
            fontFamily="display"
            fontSize="0.875rem"
            fontWeight={700}
            color="nm.ink"
          >
            この地図のお気に入り度について
          </PopoverTitle>
        </PopoverHeader>
        <PopoverBody px="0.875rem" pt="0.75rem" pb="0.875rem">
          <Box
            fontSize="0.75rem"
            color="nm.inkSoft"
            lineHeight="1.5"
            mb="0.625rem"
          >
            {PREFERENCE_GUIDE_INTRO}
          </Box>
          <Box display="flex" flexDirection="column" gap="0.375rem">
            {PREFERENCE_GUIDE_ROWS.map((row) => (
              <Box
                key={row.key}
                display="grid"
                gridTemplateColumns="4.5rem 1fr"
                gap="0.5rem"
                alignItems="baseline"
                fontSize="0.75rem"
              >
                <Box
                  as="span"
                  display="inline-flex"
                  justifyContent="center"
                  px="0.375rem"
                  py="0.0625rem"
                  borderRadius="3px"
                  fontFamily="mono"
                  fontWeight={700}
                  fontSize="0.6875rem"
                  lineHeight="1.35"
                  {...preferenceBadgeStyles(row.key)}
                >
                  {row.label}
                </Box>
                <Box as="span" color="nm.inkSoft" lineHeight="1.45">
                  {row.description}
                </Box>
              </Box>
            ))}
          </Box>
        </PopoverBody>
      </PopoverContent>
    </PopoverRoot>
  );
}
