import { useCurrentUser } from "@/features/auth/use-current-user.ts";
import { useReturnToSearch } from "@/features/search/search-navigation.tsx";
import { ACCOUNT_PATH, ADMIN_ACCOUNT_PATH, ADMIN_PATH } from "@/utils/path.ts";
import { chakra } from "@chakra-ui/react";
import { LuUser } from "react-icons/lu";
import { Link, useLocation } from "react-router";

const ChakraLink = chakra(Link);

/** Icon link to マイページ; renders nothing for guests. 地図に戻る there returns to this map view; from /admin it stays under /admin/ scope. */
export function AccountLink() {
  const currentUser = useCurrentUser();
  const returnToSearch = useReturnToSearch();
  const { pathname } = useLocation();
  if (currentUser.type === "guest") {
    return null;
  }

  const target = pathname.startsWith(ADMIN_PATH)
    ? ADMIN_ACCOUNT_PATH
    : ACCOUNT_PATH;

  return (
    <ChakraLink
      to={target}
      state={target === ACCOUNT_PATH ? { returnToSearch } : undefined}
      display="grid"
      placeItems="center"
      w="34px"
      h="34px"
      rounded="full"
      color="nm.ink"
      flexShrink={0}
      _hover={{ bg: "nm.bg" }}
      aria-label="マイページ"
      title="マイページ"
    >
      <LuUser aria-hidden="true" />
    </ChakraLink>
  );
}
