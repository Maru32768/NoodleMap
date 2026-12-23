import { UnderlineLink } from "@/components/underline-link.tsx";
import { MEAL_RECORDS_PATH, PRIVACY_PATH } from "@/utils/path.ts";
import { useIsPc } from "@/utils/use-is-pc.ts";
import { Button, chakra } from "@chakra-ui/react";
import { ReactNode } from "react";
import { LuArrowLeft, LuArrowRight, LuBookOpen } from "react-icons/lu";
import { Link, type Location, useLocation } from "react-router";

const ChakraLink = chakra(Link);

type SearchLocation = Pick<
  Location<unknown>,
  "pathname" | "search" | "hash" | "state"
>;

function searchLocationIn(state: unknown): SearchLocation | undefined {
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
    destination.pathname !== "/search" ||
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
  return location.pathname === "/search"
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

export function RecordVenueLink({
  venueId,
  children,
}: {
  venueId: string;
  children: ReactNode;
}) {
  const returnToSearch = useReturnToSearch();
  return (
    <Link
      to={`/venues/${encodeURIComponent(venueId)}`}
      state={{ returnToSearch }}
    >
      {children}
    </Link>
  );
}

/** Link to the privacy policy; 地図に戻る there returns to this map view. */
export function PrivacyPolicyLink() {
  const returnToSearch = useReturnToSearch();
  return (
    <UnderlineLink to={PRIVACY_PATH} state={{ returnToSearch }}>
      プライバシーポリシー
    </UnderlineLink>
  );
}

/** Row link to the 食べた記録 page; 地図に戻る there returns to this map view. */
export function MealRecordsPageLink() {
  const returnToSearch = useReturnToSearch();
  return (
    <ChakraLink
      to={MEAL_RECORDS_PATH}
      state={{ returnToSearch }}
      display="flex"
      alignItems="center"
      gap="0.5rem"
      px="0.75rem"
      py="0.5rem"
      rounded="nmMd"
      color="nm.ink"
      fontSize="0.8125rem"
      _hover={{ bg: "nm.bg" }}
    >
      <LuBookOpen aria-hidden="true" />
      食べた記録をすべて見る
      <LuArrowRight aria-hidden="true" style={{ marginLeft: "auto" }} />
    </ChakraLink>
  );
}

export function RecordShopLink({
  shopId,
  children,
}: {
  shopId: string;
  children: ReactNode;
}) {
  const location = useLocation();
  const source =
    location.pathname === "/search"
      ? location
      : searchLocationIn(location.state);
  const params = new URLSearchParams(source?.search);
  params.set("shop", shopId);
  return (
    <Link
      to={{ pathname: "/search", search: `?${params}`, hash: source?.hash }}
      state={
        restoresSearchCamera(source?.state)
          ? searchLocationIn(source?.state)?.state
          : source?.state
      }
    >
      {children}
    </Link>
  );
}

/** Where 地図に戻る leads: the map view this page was opened from, or the plain map. */
export function useBackToMapTarget() {
  const location = useLocation();
  const returnToSearch = searchLocationIn(location.state);
  return {
    to: returnToSearch ?? "/search",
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
