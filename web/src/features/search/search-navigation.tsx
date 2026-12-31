import { UnderlineLink } from "@/components/underline-link.tsx";
import { ABOUT_PATH, SEARCH_PATH, SETTINGS_PATH } from "@/utils/path.ts";
import { useIsPc } from "@/utils/use-is-pc.ts";
import { Button } from "@chakra-ui/react";
import { LuArrowLeft } from "react-icons/lu";
import { Link, type Location, useLocation } from "react-router";

type SearchLocation = Pick<
  Location<unknown>,
  "pathname" | "search" | "hash" | "state"
>;

export function searchLocationIn(state: unknown): SearchLocation | undefined {
  if (
    typeof state !== "object" ||
    state === null ||
    !("returnToSearch" in state)
  ) {
    return;
  }
  const destination = state.returnToSearch;
  if (
    typeof destination !== "object" ||
    destination === null ||
    !("pathname" in destination) ||
    destination.pathname !== SEARCH_PATH ||
    !("search" in destination) ||
    typeof destination.search !== "string" ||
    !("hash" in destination) ||
    typeof destination.hash !== "string" ||
    !("state" in destination)
  ) {
    return;
  }
  return {
    pathname: destination.pathname,
    search: destination.search,
    hash: destination.hash,
    state: destination.state,
  };
}

export function shopHistory(state: unknown): {
  shopDepth: number;
  listDetent?: "half" | "full";
} {
  if (!state || typeof state !== "object" || !("shopDepth" in state)) {
    return { shopDepth: 0 };
  }
  const depth = state.shopDepth;
  const detent = "listDetent" in state ? state.listDetent : undefined;
  return {
    shopDepth:
      typeof depth === "number" && Number.isSafeInteger(depth) && depth > 0
        ? depth
        : 0,
    listDetent: detent === "half" || detent === "full" ? detent : undefined,
  };
}

export function restoresSearchCamera(state: unknown): boolean {
  return (
    typeof state === "object" &&
    state !== null &&
    "restoreSearchCamera" in state &&
    state.restoreSearchCamera === true &&
    searchLocationIn(state) !== undefined
  );
}

// The search page to return to from a page opened here: this one, or the one this page was opened from.
export function useReturnToSearch(): SearchLocation | undefined {
  const location = useLocation();
  const state: unknown = location.state;
  return location.pathname === SEARCH_PATH
    ? {
        pathname: location.pathname,
        search: location.search,
        hash: location.hash,
        state: restoresSearchCamera(state)
          ? searchLocationIn(state)?.state
          : state,
      }
    : searchLocationIn(state);
}

/** Link to the about page; 地図に戻る there returns to this map view. */
export function AboutLink() {
  const returnToSearch = useReturnToSearch();
  return (
    <UnderlineLink
      to={ABOUT_PATH}
      state={{ returnToSearch }}
      position="relative"
      display="inline-flex"
      alignItems="center"
      alignSelf="stretch"
      // Phones only, and no further than the count bar of the list sheet it sits in: a larger
      // area would take taps from the rows and notices around it.
      _after={{
        content: '""',
        position: "absolute",
        display: { base: "block", md: "none" },
        top: "0",
        bottom: "-0.625rem",
        left: "-0.1875rem",
        right: "-0.875rem",
      }}
    >
      このサイトについて
    </UnderlineLink>
  );
}

/** Link to the settings page; 地図に戻る there returns to this map view. */
export function SettingsLink() {
  const returnToSearch = useReturnToSearch();
  return (
    <UnderlineLink to={SETTINGS_PATH} state={{ returnToSearch }}>
      設定
    </UnderlineLink>
  );
}

/** Where 地図に戻る leads: the map view this page was opened from, or the plain map. */
export function useBackToMapTarget() {
  const location = useLocation();
  const returnToSearch = searchLocationIn(location.state);
  return {
    to: returnToSearch ?? SEARCH_PATH,
    state: returnToSearch
      ? { returnToSearch, restoreSearchCamera: true }
      : undefined,
  };
}

/** 地図に戻る, PC only: on phones the footer's 地図 tab does the same. */
export function BackToMapLink() {
  const { to, state } = useBackToMapTarget();
  if (!useIsPc()) {
    return null;
  }
  return (
    <Button asChild variant="outline" size="sm" alignSelf="flex-start">
      <Link to={to} state={state}>
        <LuArrowLeft aria-hidden="true" />
        地図に戻る
      </Link>
    </Button>
  );
}
