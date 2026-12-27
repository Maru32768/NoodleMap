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
const shops = [shop];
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
  const mapRef = { current: { panTo } };
  const handleMapViewChange = vi.fn();
  type Options = {
    active?: boolean;
    mapReady?: boolean;
    loaded?: boolean;
    partial?: boolean;
    zoom?: number;
  };
  function useHarness({
    active = true,
    mapReady = ready,
    loaded = true,
    partial = false,
    zoom = 11,
  }: Options) {
    const selection = useShopSelection({
      active,
      mapReady,
      mapRef,
      shops: loaded ? shops : undefined,
      partial,
      zoom,
      handleMapViewChange,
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
    handleMapViewChange,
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

it("keeps callbacks stable across URL changes and always replaces the latest query", async () => {
  const { current, update } = setup();
  const { select, clear, clearIfSelected } = current();
  await act(async () => select(shop.id));
  expect(current().location.search).toBe(selectedSearch);
  expect(current().selectedShop).toBe(shop);
  expect(current().navigationType).toBe("REPLACE");
  update({ zoom: 15 });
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

it("retains the pending click while hidden or loading, applies the latest zoom before panning and consumes it once", async () => {
  const { current, update, panTo, handleMapViewChange } = setup(
    undefined,
    null,
    false,
  );
  await act(async () =>
    current().select(shop.id, { source: "map", latlng: [36, 140] }),
  );
  update({ active: false, mapReady: true });
  update({ mapReady: true, loaded: false });
  expect(panTo).not.toHaveBeenCalled();
  expect(handleMapViewChange).not.toHaveBeenCalled();
  update({ mapReady: true, zoom: 15 });
  expect(handleMapViewChange).toHaveBeenCalledWith({
    center: [36, 140],
    zoom: 15,
  });
  expect(handleMapViewChange).toHaveBeenCalledBefore(panTo);
  expect(panTo).toHaveBeenCalledWith([36, 140], { animate: true });
  update({ mapReady: true, zoom: 16 });
  expect(panTo).toHaveBeenCalledOnce();
  await act(async () => {
    await current().navigate("/search" + selectedSearch);
  });
  expect(panTo).toHaveBeenLastCalledWith([35, 139], { animate: true });
});

it("restores a camera on initial mount and only pans on a new location key", async () => {
  const { current, panTo, handleMapViewChange } = setup(
    selectedSearch,
    restoreState,
  );
  expect(current().selectedShop).toBe(shop);
  expect(handleMapViewChange).not.toHaveBeenCalled();
  expect(panTo).not.toHaveBeenCalled();
  await act(async () => current().select(shop.id));
  expect(panTo).toHaveBeenCalledWith([35, 139], { animate: true });
  await act(async () => {
    await current().navigate("/search" + selectedSearch, {
      state: restoreState,
    });
  });
  expect(panTo).toHaveBeenCalledOnce();
});

it("jumps to an initial deep link without animation", () => {
  const { panTo } = setup(selectedSearch);
  expect(panTo).toHaveBeenCalledWith([35, 139], { animate: false });
});

it("removes only an invalid shop parameter while the map is loading", async () => {
  const { current, panTo } = setup("?q=ramen&shop=unknown", null, false);
  await waitFor(() => expect(current().location.search).toBe("?q=ramen"));
  expect(current().navigationType).toBe("REPLACE");
  expect(panTo).not.toHaveBeenCalled();
});
