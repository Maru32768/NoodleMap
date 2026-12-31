import { LoadableButton } from "@/components/loadable-button.tsx";
import { Button } from "@/components/ui/button.tsx";
import { toaster } from "@/components/ui/toaster.tsx";
import { Shop } from "@/features/shops/api/use-shops.ts";
import { shopShareUrl } from "@/utils/path.ts";
import { toastError } from "@/utils/toast.ts";
import { Link } from "@chakra-ui/react";
import { LuExternalLink, LuSettings, LuShare2 } from "react-icons/lu";

export function buildGoogleMapsUrl(r: Shop) {
  const url = new URL("https://www.google.com/maps/search/");
  url.searchParams.set("api", "1");
  url.searchParams.set("query", `${r.name} ${r.address}`);
  if (r.googlePlaceId) {
    url.searchParams.set("query_place_id", r.googlePlaceId);
  }
  return url.toString();
}

// Native share sheet on touch devices; desktop browsers that expose
// navigator.share get a plain clipboard copy instead.
export async function shareShop(shop: Pick<Shop, "id" | "name">) {
  const url = shopShareUrl(shop.id);
  if (navigator.share && matchMedia("(pointer: coarse)").matches) {
    try {
      await navigator.share({ title: shop.name, url });
    } catch (e) {
      // Cancelling the share sheet rejects with AbortError. Other failures do
      // not fall back to the clipboard: user activation is gone by now.
      if (!(e instanceof DOMException && e.name === "AbortError")) {
        toastError({ title: "共有できませんでした" });
      }
    }
    return;
  }
  try {
    await navigator.clipboard.writeText(url);
    toaster.success({ description: "URLをコピーしました" });
  } catch {
    toastError({ title: "URLをコピーできませんでした" });
  }
}

export const shopHeaderButtonProps = {
  position: "relative",
  w: "30px",
  h: "30px",
  minW: "30px",
  minH: "30px",
  p: "0",
  borderRadius: "full",
  bg: "nm.bg",
  display: "grid",
  placeItems: "center",
  flexShrink: 0,
  css: {
    // 44px areas that tile leftward from 14px past the last button, so up to three buttons
    // 8px apart never overlap. Chakra Button carries a 1px transparent border: offsets are from
    // the 28px padding box.
    "&::after": {
      content: '""',
      position: "absolute",
      top: "-1px",
      bottom: "-15px",
      left: "-1px",
      right: "-15px",
    },
    "&:nth-last-of-type(2)::after": {
      left: "-7px",
      right: "-9px",
    },
    "&:nth-last-of-type(3)::after": {
      left: "-13px",
      right: "-3px",
    },
  },
} as const;

export function ShopActions({
  shop,
  onAdminClick,
}: {
  shop: Pick<Shop, "id" | "name">;
  onAdminClick?: () => void;
}) {
  return (
    <>
      <LoadableButton
        {...shopHeaderButtonProps}
        variant="ghost"
        onClick={() => shareShop(shop)}
        aria-label="共有"
      >
        <LuShare2 aria-hidden="true" />
      </LoadableButton>
      {onAdminClick && (
        <Button
          {...shopHeaderButtonProps}
          variant="ghost"
          onClick={onAdminClick}
          aria-label="編集"
        >
          <LuSettings aria-hidden="true" />
        </Button>
      )}
    </>
  );
}

export function ShopAddressLink({
  address,
  mapsUrl,
}: {
  address: string;
  mapsUrl: string;
}) {
  return (
    <Link
      href={mapsUrl}
      target="_blank"
      rel="noopener noreferrer"
      color="#2563eb"
      textDecoration="underline"
      textDecorationColor="rgba(37, 99, 235, 0.42)"
      textUnderlineOffset="0.1875rem"
      display="inline-flex"
      alignItems="center"
      gap="0.25rem"
      _hover={{
        color: "#1d4ed8",
        textDecorationColor: "currentColor",
      }}
    >
      {address.trim() || "Google Maps"}
      <LuExternalLink aria-hidden="true" size={12} />
    </Link>
  );
}
