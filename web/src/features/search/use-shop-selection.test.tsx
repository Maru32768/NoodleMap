import { makeShop } from "@/test/fixtures.ts";
import { renderWithProviders } from "@/test/render.tsx";
import { act, waitFor } from "@testing-library/react";
import { createRef, useImperativeHandle } from "react";
import {
  MemoryRouter,
  useLocation,
  useNavigate,
  useNavigationType,
} from "react-router";
import { expect, it, vi } from "vitest";
import { useShopSelection } from "./use-shop-selection.ts";

const shop = makeShop({
  id: "aa11bb22-1111-4222-8333-444455556666",
  lat: 35,
  lng: 139,
});
const second = makeShop({ id: "bb11bb22-1111-4222-8333-444455556666" });
const shops = [shop, second];
const selectedSearch = "?q=ramen&shop=" + shop.id;
const restoreState = {
  restoreSearchCamera: true,
  returnToSearch: {
    pathname: "/search",
    search: selectedSearch,
    hash: "",
    state: null,
  },
};

function setup(search = "?q=ramen", state: unknown = null, ready = true) {
  const panTo = vi.fn();
  type Options = {
    active?: boolean;
    mapReady?: boolean;
    loaded?: boolean;
    partial?: boolean;
  };
  function useHarness({
    active = true,
    mapReady = ready,
    loaded = true,
    partial = false,
  }: Options) {
    const selection = useShopSelection({
      active,
      mapReady,
      onPan: panTo,
      shops: loaded ? shops : undefined,
      partial,
    });
    return {
      ...selection,
      location: useLocation(),
      navigationType: useNavigationType(),
      navigate: useNavigate(),
    };
  }
  const ref = createRef<ReturnType<typeof useHarness>>();
  function Harness(props: Options) {
    const value = useHarness(props);
    useImperativeHandle(ref, () => value);
    return null;
  }
  const tree = (props: Options) => (
    <MemoryRouter initialEntries={[{ pathname: "/search", search, state }]}>
      <Harness {...props} />
    </MemoryRouter>
  );
  const { rerender } = renderWithProviders(tree({}));
  return {
    current: () => ref.current!,
    panTo,
    update: (options: Options) => rerender(tree(options)),
  };
}

it("retains a missing selection during partial results but pans to readable rows", async () => {
  const { current, panTo, update } = setup();
  update({ partial: true });
  const missing = "?shop=missing&from=share";
  await act(async () => {
    await current().navigate(`/search${missing}#memo`);
  });
  expect(current().location).toMatchObject({ search: missing, hash: "#memo" });
  expect(panTo).not.toHaveBeenCalled();

  await act(async () => current().select(shop.id));
  expect(current().selectedShop).toBe(shop);
  expect(panTo).toHaveBeenCalledOnce();
  await act(async () => current().select("missing"));
  expect(current().selectedId).toBe("missing");
  update({ partial: false });
  await waitFor(() => expect(current().selectedId).toBeNull());
  expect(current().location).toMatchObject({
    search: "?from=share",
    hash: "#memo",
  });
});

it("pushes distinct shops, pops one at a time, and closes the whole stack after forward", async () => {
  const { current } = setup();
  const list = current().location.key;
  await act(async () => current().select(shop.id));
  const first = current().location.key;
  await act(async () => current().select(shop.id.toUpperCase()));
  expect(current().location.key).toBe(first);
  await act(async () => current().select(second.id));
  await act(async () => current().navigate(-1));
  expect(current().location.key).toBe(first);
  await act(async () => current().navigate(-1));
  expect(current().location.key).toBe(list);
  await act(async () => current().navigate(2));
  expect(current().selectedShop).toBe(second);
  await act(async () => current().clear());
  expect(current().location.key).toBe(list);
});

it.each([undefined, "2", -1, 1.5, Number.POSITIVE_INFINITY])(
  "does not pop an invalid history depth %s",
  async (shopDepth) => {
    const { current } = setup(selectedSearch, { shopDepth });
    await act(async () => current().clear());
    expect(current().location.search).toBe("?q=ramen");
    expect(current().navigationType).toBe("REPLACE");
  },
);

it("ignores repeated selections and close gestures until navigation commits", async () => {
  const { current } = setup();
  await act(async () => current().navigate("/search?list"));
  const key = current().location.key;
  await act(async () => {
    current().select(shop.id);
    current().select(shop.id);
  });
  await act(async () => {
    current().clear();
    current().clear();
    current().select(second.id);
  });
  expect(current().location.key).toBe(key);
  await act(async () => current().navigate(1));
  expect(current().selectedShop).toBe(shop);
  await act(async () => current().clear());
  expect(current().location.key).toBe(key);
  await act(async () => current().select(second.id));
  expect(current().selectedShop).toBe(second);
});

it("replaces further selections once the stack reaches 20 shops", async () => {
  const { current } = setup(selectedSearch, {
    shopDepth: 19,
    listDetent: "half",
  });
  await act(async () => current().select(second.id));
  expect(current().navigationType).toBe("PUSH");
  expect(current().location.state).toEqual({
    shopDepth: 20,
    listDetent: "half",
  });
  await act(async () => current().select(shop.id));
  expect(current().navigationType).toBe("REPLACE");
  expect(current().location.state).toEqual({
    shopDepth: 20,
    listDetent: "half",
  });
});

it("closes a stack rooted at a shared shop without leaving search", async () => {
  const { current } = setup(selectedSearch);
  await act(async () => current().select(second.id));
  await act(async () => current().clear());
  expect(current().location.search).toBe("?q=ramen");
  expect(current().navigationType).toBe("REPLACE");
  await act(async () => current().navigate(1));
  expect(current().selectedShop).toBe(second);
});

it("keeps callbacks stable across URL changes and replaces a deleted shop", async () => {
  const { current, update } = setup();
  const { select, clear, clearIfSelected } = current();
  await act(async () => select(shop.id));
  expect(current().location.search).toBe(selectedSearch);
  expect(current().selectedShop).toBe(shop);
  expect(current().navigationType).toBe("PUSH");
  update({ partial: true });
  expect(current().select).toBe(select);
  expect(current().clear).toBe(clear);
  expect(current().clearIfSelected).toBe(clearIfSelected);
  await act(async () => clearIfSelected("other"));
  expect(current().selectedId).toBe(shop.id);
  await act(async () => clearIfSelected(shop.id));
  expect(current().location.search).toBe("?q=ramen");
  expect(current().navigationType).toBe("REPLACE");
  await act(async () => {
    await current().navigate("/search?other=1");
  });
  await act(async () => select(shop.id));
  await act(async () => clear());
  expect(current().location.search).toBe("?other=1");
  expect(current().select).toBe(select);
});

it("matches uppercase IDs and preserves other parameters and the hash when changing selection", async () => {
  const { current, panTo } = setup();
  const other = "?q=ramen&q=shio&from=%2Fadmin";
  const hash = "#memo";
  await act(async () => {
    await current().navigate(
      `/search${other}&shop=${shop.id.toUpperCase()}&shop=ignored${hash}`,
    );
  });
  expect(current().selectedShop).toBe(shop);
  expect(current().selectedId).toBe(shop.id);
  const key = current().location.key;
  await act(async () => current().clearIfSelected("other"));
  expect(current().location.key).toBe(key);
  expect(panTo).toHaveBeenCalledOnce();

  await act(async () => current().clearIfSelected(shop.id.toUpperCase()));
  expect(current().location).toMatchObject({ search: other, hash });
  await act(async () => current().select(shop.id.toUpperCase()));
  expect(current().location).toMatchObject({
    search: `${other}&shop=${shop.id}`,
    hash,
  });
  await act(async () => current().clear());
  expect(current().location).toMatchObject({ search: other, hash });
  await act(async () => {
    await current().navigate(`/search${other}&shop=missing${hash}`);
  });
  await waitFor(() =>
    expect(current().location).toMatchObject({ search: other, hash }),
  );
});

it("retains a pending pin while hidden or loading and consumes it once", async () => {
  const { current, update, panTo } = setup(undefined, null, false);
  await act(async () =>
    current().select(shop.id, { source: "map", latlng: [36, 140] }),
  );
  update({ active: false, mapReady: true });
  update({ mapReady: true, loaded: false });
  expect(panTo).not.toHaveBeenCalled();
  update({ mapReady: true });
  expect(panTo).toHaveBeenCalledWith([35, 139], {
    animate: true,
    fromMap: true,
  });
  update({ mapReady: true, partial: true });
  expect(panTo).toHaveBeenCalledOnce();
  await act(async () => {
    await current().navigate("/search" + selectedSearch);
  });
  expect(panTo).toHaveBeenLastCalledWith([35, 139], {
    animate: true,
    fromMap: false,
  });
});

it("restores a camera on initial mount and recenters a repeated pick without pushing", async () => {
  const { current, panTo } = setup(selectedSearch, restoreState);
  expect(current().selectedShop).toBe(shop);
  expect(panTo).not.toHaveBeenCalled();
  await act(async () => current().select(shop.id));
  expect(panTo).toHaveBeenCalledWith([35, 139], {
    animate: true,
    fromMap: false,
  });
  await act(async () => {
    await current().navigate("/search" + selectedSearch, {
      state: restoreState,
    });
  });
  expect(panTo).toHaveBeenCalledOnce();
});

it("jumps to an initial deep link without animation", () => {
  const { panTo } = setup(selectedSearch);
  expect(panTo).toHaveBeenCalledWith([35, 139], {
    animate: false,
    fromMap: false,
  });
});

it("removes only an invalid shop parameter while the map is loading", async () => {
  const { current, panTo } = setup("?q=ramen&shop=unknown", null, false);
  await waitFor(() => expect(current().location.search).toBe("?q=ramen"));
  expect(current().navigationType).toBe("REPLACE");
  expect(panTo).not.toHaveBeenCalled();
});
