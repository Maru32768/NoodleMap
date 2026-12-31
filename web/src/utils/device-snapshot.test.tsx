import { toaster } from "@/components/ui/toaster.tsx";
import { useShops, useTags } from "@/features/shops/api/use-shops.ts";
import { makeShop, makeTag } from "@/test/fixtures.ts";
import { renderHookWithProviders } from "@/test/render.tsx";
import { server } from "@/test/server.ts";
import { deleteKv, readKv, writeKv } from "@/utils/device-store.ts";
import { act, screen, waitFor } from "@testing-library/react";
import "fake-indexeddb/auto";
import { delay, http, HttpResponse } from "msw";
import { afterEach, beforeEach, expect, it } from "vitest";

beforeEach(async () => {
  await deleteKv("snapshot:shops");
  await deleteKv("snapshot:tags");
});

afterEach(() => {
  toaster.remove();
});

function shopNames(result: { current: ReturnType<typeof useShops> }) {
  return result.current.shops?.map((shop) => shop.name);
}

function saveShopsSnapshot(name: string) {
  return writeKv(
    "snapshot:shops",
    new TextEncoder().encode(JSON.stringify({ shops: [makeShop({ name })] }))
      .buffer,
  );
}

function deferredShops(name: string) {
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  let requests = 0;
  server.use(
    http.get("/api/v1/shops", async () => {
      requests++;
      await released;
      return HttpResponse.json({ shops: [makeShop({ name })] });
    }),
  );
  return { release, requests: () => requests };
}

it("saves a loaded shop list for the next start", async () => {
  server.use(
    http.get("/api/v1/shops", () =>
      HttpResponse.json({ shops: [makeShop({ name: "今の店" })] }),
    ),
  );
  const { result } = renderHookWithProviders(() => useShops());
  await waitFor(() => expect(shopNames(result)).toEqual(["今の店"]));

  await waitFor(async () =>
    expect(
      (await readKv<ArrayBuffer>("snapshot:shops"))?.byteLength,
    ).toBeGreaterThan(0),
  );
});

it("shows the saved shop list before the network answers, then the fresh one", async () => {
  await saveShopsSnapshot("前回の店");
  const network = deferredShops("今の店");

  const { result } = renderHookWithProviders(() => useShops());

  await waitFor(() => expect(shopNames(result)).toEqual(["前回の店"]));
  network.release();
  await waitFor(() => expect(shopNames(result)).toEqual(["今の店"]));
  expect(network.requests()).toBe(1);
});

it("keeps the saved shop list and says so when the refresh fails", async () => {
  await saveShopsSnapshot("前回の店");
  server.use(
    http.get("/api/v1/shops", () =>
      HttpResponse.json({ type: "internal_error" }, { status: 500 }),
    ),
  );

  const { result } = renderHookWithProviders(() => useShops());

  await waitFor(() => expect(shopNames(result)).toEqual(["前回の店"]));
  expect(
    await screen.findByText("店舗一覧を読み込めませんでした"),
  ).toBeInTheDocument();
  expect(shopNames(result)).toEqual(["前回の店"]);
});

it("refetches instead of overwriting an edit made before the refresh arrived", async () => {
  await saveShopsSnapshot("前回の店");
  const network = deferredShops("今の店");
  const { result } = renderHookWithProviders(() => useShops());
  await waitFor(() => expect(shopNames(result)).toEqual(["前回の店"]));

  await act(async () => {
    await result.current.mutate(
      (current) => [...(current ?? []), makeShop({ name: "追加した店" })],
      false,
    );
  });
  network.release();

  await waitFor(() => expect(network.requests()).toBe(2));
  await waitFor(() => expect(shopNames(result)).toEqual(["今の店"]));
});

it("waits for the network when the saved list is unreadable", async () => {
  await writeKv("snapshot:shops", new TextEncoder().encode("{").buffer);
  server.use(
    http.get("/api/v1/shops", async () => {
      await delay(50);
      return HttpResponse.json({ shops: [makeShop({ name: "今の店" })] });
    }),
  );

  const { result } = renderHookWithProviders(() => useShops());

  expect(shopNames(result)).toBeUndefined();
  await waitFor(() => expect(shopNames(result)).toEqual(["今の店"]));
});

it("shows the saved tags without a toast when their refresh fails", async () => {
  const tag = makeTag();
  server.use(
    http.get("/api/v1/tags", () => HttpResponse.json({ tags: [tag] })),
  );
  const first = renderHookWithProviders(() => useTags());
  await waitFor(() => expect(first.result.current.tags).toEqual([tag]));
  await waitFor(async () =>
    expect(
      (await readKv<ArrayBuffer>("snapshot:tags"))?.byteLength,
    ).toBeGreaterThan(0),
  );
  first.unmount();
  server.use(
    http.get("/api/v1/tags", () =>
      HttpResponse.json({ type: "internal_error" }, { status: 500 }),
    ),
  );

  const { result } = renderHookWithProviders(() => useTags());

  await waitFor(() => expect(result.current.tags).toEqual([tag]));
  await delay(50);
  expect(screen.queryByText("タグ一覧を読み込めませんでした")).toBeNull();
});

it("marks the saved tags until the server answers, even when they did not change", async () => {
  const tag = makeTag();
  await writeKv(
    "snapshot:tags",
    new TextEncoder().encode(JSON.stringify({ tags: [tag] })).buffer,
  );
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  server.use(
    http.get("/api/v1/tags", async () => {
      await released;
      return HttpResponse.json({ tags: [tag] });
    }),
  );

  const { result } = renderHookWithProviders(() => useTags());

  await waitFor(() => expect(result.current.tags).toEqual([tag]));
  expect(result.current.fromSavedCopy).toBe(true);
  release();
  await waitFor(() => expect(result.current.fromSavedCopy).toBe(false));
  expect(result.current.tags).toEqual([tag]);
});

it("brings the fresh shop list in through SWR after the refresh fails", async () => {
  await saveShopsSnapshot("前回の店");
  let requests = 0;
  server.use(
    http.get("/api/v1/shops", () =>
      ++requests === 1
        ? HttpResponse.json({ type: "internal_error" }, { status: 500 })
        : HttpResponse.json({ shops: [makeShop({ name: "今の店" })] }),
    ),
  );

  const { result } = renderHookWithProviders(() => useShops());

  await waitFor(() => expect(shopNames(result)).toEqual(["今の店"]));
  expect(result.current.fromSavedCopy).toBe(false);
});

it("refreshes the saved tags once back online", async () => {
  const saved = makeTag({ label: "前回のタグ" });
  const fresh = makeTag({ label: "今のタグ" });
  await writeKv(
    "snapshot:tags",
    new TextEncoder().encode(JSON.stringify({ tags: [saved] })).buffer,
  );
  server.use(http.get("/api/v1/tags", () => HttpResponse.error()));
  const { result } = renderHookWithProviders(() => useTags());
  await waitFor(() => expect(result.current.tags).toEqual([saved]));
  await delay(50);

  server.use(
    http.get("/api/v1/tags", () => HttpResponse.json({ tags: [fresh] })),
  );
  window.dispatchEvent(new Event("online"));

  await waitFor(() => expect(result.current.tags).toEqual([fresh]));
});
