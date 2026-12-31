import {
  searchLocationIn,
  shopHistory,
  useReturnToSearch,
} from "@/features/search/search-navigation.tsx";
import { MEAL_RECORDS_PATH, SEARCH_PATH, SHOP_PARAM } from "@/utils/path.ts";
import { chakra } from "@chakra-ui/react";
import { createContext, ReactNode, useContext, useState } from "react";
import { LuArrowRight, LuBookOpen } from "react-icons/lu";
import { Link, type LinkProps, useLocation, useMatch } from "react-router";

const ChakraLink = chakra(Link);
const LastMealRecordsTargetContext = createContext<string>(MEAL_RECORDS_PATH);

/**
 * Remembers the latest `/meal-records` query string and fragment across in-app navigation so
 * returning via the bottom 食べた記録 tab (or PC link) restores filters and map state.
 */
export function MealRecordsNavigationProvider({
  children,
}: {
  children: ReactNode;
}) {
  const { search, hash } = useLocation();
  const onList = !!useMatch(MEAL_RECORDS_PATH);
  const target = MEAL_RECORDS_PATH + search + hash;
  const [lastTarget, setLastTarget] = useState(
    onList ? target : MEAL_RECORDS_PATH,
  );
  if (onList && lastTarget !== target) {
    setLastTarget(target);
  }
  return (
    <LastMealRecordsTargetContext value={lastTarget}>
      {children}
    </LastMealRecordsTargetContext>
  );
}

export function useMealRecordsTarget(): LinkProps["to"] {
  return useContext(LastMealRecordsTargetContext);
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

/** Row link to the 食べた記録 page; 地図に戻る there returns to this map view. */
export function MealRecordsPageLink() {
  const returnToSearch = useReturnToSearch();
  const target = useMealRecordsTarget();
  return (
    <ChakraLink
      to={target}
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
  ...rest
}: {
  shopId: string;
  children: ReactNode;
} & Omit<LinkProps, "to" | "state" | "children">) {
  const location = useLocation();
  const onSearch = location.pathname === SEARCH_PATH;
  const source = onSearch ? location : searchLocationIn(location.state);
  const params = new URLSearchParams(source?.search);
  const sameShop =
    onSearch && params.get(SHOP_PARAM)?.toLowerCase() === shopId.toLowerCase();
  const { shopDepth, listDetent } = shopHistory(location.state);
  params.set(SHOP_PARAM, shopId);
  return (
    <Link
      {...rest}
      to={{ pathname: SEARCH_PATH, search: `?${params}`, hash: source?.hash }}
      replace={sameShop}
      state={
        onSearch
          ? { shopDepth: sameShop ? shopDepth : shopDepth + 1, listDetent }
          : undefined
      }
    >
      {children}
    </Link>
  );
}
