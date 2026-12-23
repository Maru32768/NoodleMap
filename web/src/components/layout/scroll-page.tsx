import { Box, type BoxProps } from "@chakra-ui/react";
import { type ReactNode, useState } from "react";

const OUTER_PADDING = {
  narrow: {
    px: "16px",
    pt: "32px",
    pb: "calc(32px + var(--nm-footer-h))",
  },
  wide: {},
} as const;

const INNER_STYLE = {
  narrow: {
    maxW: "640px",
  },
  wide: {
    maxW: "1280px",
    p: { base: "20px", md: "40px" },
    pb: { base: "calc(20px + var(--nm-footer-h))", md: "40px" },
  },
} as const;

export interface ScrollPageProps {
  size?: "narrow" | "wide";
  contentProps?: BoxProps;
  children: ReactNode | ((scrollParent: HTMLElement | null) => ReactNode);
}

// #root has fixed viewport height with overflow: hidden, so non-map pages scroll here.
export function ScrollPage({
  size = "narrow",
  contentProps,
  children,
}: ScrollPageProps) {
  const [scrollParent, setScrollParent] = useState<HTMLElement | null>(null);

  return (
    <Box
      ref={setScrollParent}
      h="100%"
      overflowY="auto"
      bg="nm.bg"
      {...OUTER_PADDING[size]}
    >
      <Box mx="auto" {...INNER_STYLE[size]} {...contentProps}>
        {typeof children === "function" ? children(scrollParent) : children}
      </Box>
    </Box>
  );
}
