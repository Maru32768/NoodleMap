import { toaster } from "@/components/ui/toaster.tsx";
import { AddModal } from "@/features/admin/add-modal.tsx";
import { distanceM } from "@/features/map/lat-lng.ts";
import type { Shop, Tag } from "@/features/shops/api/use-shops.ts";
import type { components } from "@/generated/api.ts";
import { makeShop, makeTag } from "@/test/fixtures.ts";
import { renderWithProviders } from "@/test/render.tsx";
import { server } from "@/test/server.ts";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

type AddShopRequest = components["schemas"]["AddShopRequest"];

// The toaster store is global; clear it so one test's toast never leaks into the next.
afterEach(() => toaster.remove());

// Stands in for GooglePlaceFinder, whose WebGL map cannot render in jsdom.
function StubPlaceFinder({
  onSelect,
  onMapClick,
  pin,
}: {
  onSelect: (placeId: string) => void;
  onMapClick?: (latlng: { lat: number; lng: number }) => void;
  pin?: { lat: number; lng: number } | null;
}) {
  return (
    <div>
      <span data-testid="stub-pin">
        {pin ? `${pin.lat},${pin.lng}` : "none"}
      </span>
      <button type="button" onClick={() => onSelect("picked-place")}>
        場所を選ぶ
      </button>
      <button
        type="button"
        onClick={() => onMapClick?.({ lat: 35.6901234, lng: 139.7012346 })}
      >
        地図をクリック
      </button>
    </div>
  );
}

async function renderAddModal(
  addResponse: () => Response | Promise<Response>,
  tags: Tag[] = [],
  PlaceFinder: typeof StubPlaceFinder = StubPlaceFinder,
  existingShops: Shop[] = [],
) {
  server.use(
    http.get("/api/v1/shops", () => HttpResponse.json({ shops: existingShops })),
    http.get("/api/v1/tags", () => HttpResponse.json({ tags })),
    http.post("/api/v1/auth/shops", addResponse),
  );
  const onClose = vi.fn();
  renderWithProviders(
    <AddModal
      open
      onClose={onClose}
      initialLatLng={{ lat: 35.6812, lng: 139.7671 }}
      PlaceFinder={PlaceFinder}
    />,
  );
  await screen.findByRole("dialog");
  return { onClose };
}

function fieldErrorResponse(
  fieldErrors: components["schemas"]["AddShopFieldError"][],
) {
  return () =>
    HttpResponse.json(
      { type: "invalid_request", fieldErrors },
      { status: 400 },
    );
}

// The label is the input's previous sibling, as the e2e suite selects it.
function inputLabelled(label: string) {
  const input = screen.getByText(label).nextElementSibling;
  if (!(input instanceof HTMLInputElement)) {
    throw new Error(`no input after ${label}`);
  }
  return input;
}

async function chooseCategory(name: "ラーメン" | "うどん") {
  await userEvent.click(screen.getByRole("radio", { name }));
}

async function fillNameAndSave() {
  await chooseCategory("ラーメン");
  await userEvent.type(inputLabelled("店名"), "麺屋テスト");
  await userEvent.click(screen.getByRole("button", { name: "追加" }));
}

describe("AddModal", () => {
  it("focuses shop inputs from their visible labels", async () => {
    await renderAddModal(() => HttpResponse.json(makeShop()));
    for (const label of [
      "店名",
      "読み（ひらがな）",
      "住所",
      "Google Place ID",
      "緯度",
      "経度",
    ]) {
      const input = inputLabelled(label);
      await userEvent.click(screen.getByText(label));
      expect(input).toHaveFocus();
      expect(input).toHaveAccessibleName(new RegExp(`^${label}`));
    }
  });

  it("adds the shop and closes", async () => {
    const { onClose } = await renderAddModal(() =>
      HttpResponse.json(makeShop({ name: "麺屋テスト" })),
    );

    await fillNameAndSave();

    expect(await screen.findByText("店舗を追加しました")).toBeInTheDocument();
    expect(onClose).toHaveBeenCalled();
  });

  it("starts without a category and cannot be saved until one is chosen", async () => {
    const bodies: AddShopRequest[] = [];
    await renderAddModal(() => HttpResponse.json(makeShop()));
    server.use(
      http.post("/api/v1/auth/shops", async ({ request }) => {
        bodies.push((await request.json()) as AddShopRequest);
        return HttpResponse.json(makeShop());
      }),
    );
    const category = screen.getByRole("radiogroup", { name: "カテゴリ" });
    expect(category).toBeRequired();
    for (const option of within(category).getAllByRole("radio")) {
      expect(option).not.toBeChecked();
    }
    const add = screen.getByRole("button", { name: "追加" });
    await userEvent.type(inputLabelled("店名"), "うどん テスト");
    expect(add).toBeDisabled();

    await chooseCategory("うどん");
    expect(add).toBeEnabled();
    await userEvent.click(add);

    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0].category).toBe("udon");
  });

  it("sends a blank Google Place ID as empty and trims an entered one", async () => {
    const bodies: AddShopRequest[] = [];
    await renderAddModal(() => HttpResponse.json(makeShop()));
    server.use(
      http.post("/api/v1/auth/shops", async ({ request }) => {
        bodies.push((await request.json()) as AddShopRequest);
        return HttpResponse.json(makeShop());
      }),
    );

    // Pasted, as Place IDs are: typing would re-render the modal per key,
    // which dominates this test's time on a loaded machine.
    await userEvent.click(inputLabelled("Google Place ID"));
    await userEvent.paste("   ");
    await fillNameAndSave();
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0].googlePlaceId).toBe("");

    await userEvent.click(inputLabelled("Google Place ID"));
    await userEvent.paste(" ChIJ-typed ");
    await userEvent.click(screen.getByRole("button", { name: "追加" }));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1].googlePlaceId).toBe("ChIJ-typed");
  });

  it("omits an unset 気になる度 and sends a chosen one", async () => {
    const bodies: AddShopRequest[] = [];
    await renderAddModal(() => HttpResponse.json(makeShop()));
    server.use(
      http.post("/api/v1/auth/shops", async ({ request }) => {
        bodies.push((await request.json()) as AddShopRequest);
        return HttpResponse.json(makeShop());
      }),
    );

    await fillNameAndSave();
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).not.toHaveProperty("wishLevel");

    const wishLevel = screen.getByRole("radiogroup", { name: "気になる度" });
    expect(
      within(wishLevel).getByRole("radio", { name: "未設定" }),
    ).toBeChecked();
    await userEvent.click(
      within(wishLevel).getByRole("radio", { name: "ちょっと行きたい" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "追加" }));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1].wishLevel).toBe("low");
  });

  it("shows a duplicate Google Place ID under its input until it is edited", async () => {
    const { onClose } = await renderAddModal(
      fieldErrorResponse([{ field: "googlePlaceId", type: "duplicate" }]),
    );
    await userEvent.type(inputLabelled("Google Place ID"), "dup-place");

    await fillNameAndSave();

    const placeIdInput = inputLabelled("Google Place ID");
    expect(
      await screen.findByText("Google Place ID が他の店舗と重複しています"),
    ).toBeInTheDocument();
    expect(placeIdInput).toHaveAttribute("aria-invalid", "true");
    expect(placeIdInput).toHaveFocus();
    // Ark links the error text to the input once it has observed it.
    await waitFor(() =>
      expect(placeIdInput).toHaveAccessibleDescription(
        "Google Place ID が他の店舗と重複しています",
      ),
    );
    expect(screen.queryByText("店舗を追加できませんでした")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    await userEvent.type(placeIdInput, "2");

    expect(
      screen.queryByText("Google Place ID が他の店舗と重複しています"),
    ).toBeNull();
    expect(placeIdInput).not.toHaveAttribute("aria-invalid");
  });

  it("fills only Google Place ID when a place is picked and keeps typed fields", async () => {
    await renderAddModal(
      fieldErrorResponse([
        { field: "googlePlaceId", type: "duplicate" },
        { field: "name", type: "required" },
        { field: "category", type: "invalid_format" },
      ]),
    );
    await fillNameAndSave();
    expect(
      await screen.findByText("Google Place ID が他の店舗と重複しています"),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "場所を選ぶ" }));

    expect(inputLabelled("Google Place ID")).toHaveValue("picked-place");
    expect(inputLabelled("店名")).toHaveValue("麺屋テスト");
    expect(
      screen.queryByText("Google Place ID が他の店舗と重複しています"),
    ).toBeNull();
    // Place ID lookup only fills googlePlaceId, so other errors stay.
    expect(screen.getByText("入力してください")).toBeInTheDocument();
    expect(screen.getByText("形式が正しくありません")).toBeInTheDocument();
  });

  it("keeps the Place ID banner in step with the field after a hand edit", async () => {
    await renderAddModal(() => HttpResponse.json(makeShop()));

    await userEvent.click(screen.getByRole("button", { name: "場所を選ぶ" }));
    expect(screen.getByText("Place ID:picked-place")).toBeInTheDocument();

    const placeIdInput = inputLabelled("Google Place ID");
    await userEvent.clear(placeIdInput);
    await userEvent.paste("ChIJ-typed");
    expect(screen.getByText("Place ID:ChIJ-typed")).toBeInTheDocument();

    await userEvent.clear(placeIdInput);
    expect(screen.queryByText("Google Place IDを設定しました")).toBeNull();
  });

  it("geocodes the address via GSI, lets the admin switch candidates, and clears coordinate errors", async () => {
    await renderAddModal(
      fieldErrorResponse([
        { field: "lat", type: "out_of_range" },
        { field: "lng", type: "out_of_range" },
      ]),
    );
    server.use(
      http.get("/api/v1/auth/geocode", ({ request }) => {
        const q = new URL(request.url).searchParams.get("q");
        if (q === "東京都新宿区新宿3-1-1") {
          return HttpResponse.json({
            candidates: [
              {
                title: "東京都新宿区新宿三丁目1番1号",
                lat: 35.69,
                lng: 139.705,
              },
              { title: "東京都新宿区新宿三丁目1番", lat: 35.691, lng: 139.706 },
            ],
          });
        }
        return HttpResponse.json({ candidates: [] });
      }),
    );

    await fillNameAndSave();
    expect(await screen.findAllByText("範囲外の値です")).toHaveLength(2);

    await userEvent.type(inputLabelled("住所"), "東京都新宿区新宿3-1-1");
    await userEvent.click(
      screen.getByRole("button", { name: "住所から座標を取得" }),
    );

    expect(
      await screen.findByText(/^取得:東京都新宿区新宿三丁目1番1号\(/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", {
        name: "CSISシンプルジオコーディング実験を利用",
      }),
    ).toHaveAttribute("href", "https://geocode.csis.u-tokyo.ac.jp/");
    expect(inputLabelled("緯度")).toHaveValue(35.69);
    expect(inputLabelled("経度")).toHaveValue(139.705);
    expect(screen.queryByText("範囲外の値です")).toBeNull();

    await userEvent.click(
      screen.getByRole("button", { name: "東京都新宿区新宿三丁目1番" }),
    );
    expect(inputLabelled("緯度")).toHaveValue(35.691);
    expect(inputLabelled("経度")).toHaveValue(139.706);
  });

  it("shows a hint when geocoding returns no candidates and updates coordinates on map click", async () => {
    await renderAddModal(() => HttpResponse.json(makeShop()));
    server.use(
      http.get("/api/v1/auth/geocode", () =>
        HttpResponse.json({ candidates: [] }),
      ),
    );

    await userEvent.type(inputLabelled("住所"), "不明な住所");
    await userEvent.click(
      screen.getByRole("button", { name: "住所から座標を取得" }),
    );

    expect(
      await screen.findByText(/該当する住所が見つかりませんでした/),
    ).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole("button", { name: "地図をクリック" }),
    );
    expect(inputLabelled("緯度")).toHaveValue(35.690123);
    expect(inputLabelled("経度")).toHaveValue(139.701235);
  });

  it("drops a stale geocode response if the admin edits the address or clicks the map while loading", async () => {
    let resolveGeocode!: (res: Response) => void;
    await renderAddModal(() => HttpResponse.json(makeShop()));
    server.use(
      http.get(
        "/api/v1/auth/geocode",
        () =>
          new Promise<Response>((resolve) => {
            resolveGeocode = resolve;
          }),
      ),
    );

    await userEvent.type(inputLabelled("住所"), "東京都渋谷区1-1-1");
    await userEvent.click(
      screen.getByRole("button", { name: "住所から座標を取得" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "地図をクリック" }),
    );
    expect(inputLabelled("緯度")).toHaveValue(35.690123);

    resolveGeocode(
      HttpResponse.json({
        candidates: [{ title: "古い結果", lat: 34.0, lng: 135.0 }],
      }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "住所から座標を取得" }),
      ).toBeEnabled(),
    );
    expect(inputLabelled("緯度")).toHaveValue(35.690123);
    expect(inputLabelled("経度")).toHaveValue(139.701235);
  });

  it("distinguishes a zero coordinate from a missing one on the map and on save", async () => {
    const saved: AddShopRequest[] = [];
    await renderAddModal(() => HttpResponse.json(makeShop()));
    server.use(
      http.post("/api/v1/auth/shops", async ({ request }) => {
        saved.push((await request.json()) as AddShopRequest);
        return HttpResponse.json(makeShop({ lat: 0, lng: 0 }));
      }),
    );
    const add = screen.getByRole("button", { name: "追加" });
    const pin = screen.getByTestId("stub-pin");
    await chooseCategory("ラーメン");
    await userEvent.type(inputLabelled("店名"), "麺屋");
    for (const [label, expected] of [
      ["緯度", "0,139.7671"],
      ["経度", "0,0"],
    ]) {
      const field = inputLabelled(label);
      await userEvent.clear(field);
      expect(field).toHaveValue(null);
      expect(add).toBeDisabled();
      expect(pin).toHaveTextContent("none");
      await userEvent.type(field, "0");
      expect(field).toHaveValue(0);
      expect(add).toBeEnabled();
      expect(pin).toHaveTextContent(expected);
    }

    await userEvent.click(add);
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]).toMatchObject({ lat: 0, lng: 0 });
  });

  it("omits out-of-range coordinates from the map pin", async () => {
    await renderAddModal(() => HttpResponse.json(makeShop()));

    const latInput = inputLabelled("緯度");
    await userEvent.clear(latInput);
    await userEvent.type(latInput, "91");

    expect(screen.getByTestId("stub-pin")).toHaveTextContent("none");
  });

  it("clears a tag error when changing the category drops the tag", async () => {
    const shoyu = makeTag({ label: "醤油", category: "ramen" });
    await renderAddModal(
      fieldErrorResponse([{ field: "tagIds", type: "unknown" }]),
      [shoyu],
    );
    await userEvent.click(await screen.findByRole("button", { name: "醤油" }));
    await fillNameAndSave();
    expect(
      await screen.findByText(/^存在しないタグが含まれています/),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole("radio", { name: "うどん" }));

    expect(screen.queryByText(/^存在しないタグが含まれています/)).toBeNull();
  });

  it("keeps a tag the category hid on the way back, and drops it if left hidden", async () => {
    const shoyu = makeTag({ label: "醤油", category: "ramen" });
    const bodies: AddShopRequest[] = [];
    await renderAddModal(() => HttpResponse.json(makeShop()), [shoyu]);
    server.use(
      http.post("/api/v1/auth/shops", async ({ request }) => {
        bodies.push((await request.json()) as AddShopRequest);
        return HttpResponse.json(makeShop());
      }),
    );
    await userEvent.click(await screen.findByRole("button", { name: "醤油" }));

    await userEvent.click(screen.getByRole("radio", { name: "うどん" }));
    expect(screen.queryByRole("button", { name: "醤油" })).toBeNull();
    await userEvent.click(screen.getByRole("radio", { name: "ラーメン" }));
    await fillNameAndSave();
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0].tagIds).toEqual([shoyu.id]);

    await userEvent.click(screen.getByRole("radio", { name: "うどん" }));
    await userEvent.click(screen.getByRole("button", { name: "追加" }));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1].category).toBe("udon");
    expect(bodies[1].tagIds).toEqual([]);
  });

  it("clears old field errors when saving again", async () => {
    let calls = 0;
    await renderAddModal(() =>
      calls++ === 0
        ? fieldErrorResponse([{ field: "category", type: "invalid_format" }])()
        : HttpResponse.json({ type: "internal_error" }, { status: 500 }),
    );
    await fillNameAndSave();
    expect(
      await screen.findByText("形式が正しくありません"),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "追加" }));

    expect(
      await screen.findByText("店舗を追加できませんでした"),
    ).toBeInTheDocument();
    expect(screen.queryByText("形式が正しくありません")).toBeNull();
  });

  it("cannot be cancelled while saving", async () => {
    let respond!: () => void;
    const responded = new Promise<void>((resolve) => (respond = resolve));
    const { onClose } = await renderAddModal(async () => {
      await responded;
      return HttpResponse.json({ type: "internal_error" }, { status: 500 });
    });
    await fillNameAndSave();

    const cancel = screen.getByRole("button", { name: "キャンセル" });
    await waitFor(() => expect(cancel).toBeDisabled());
    respond();

    expect(
      await screen.findByText("店舗を追加できませんでした"),
    ).toBeInTheDocument();
    expect(cancel).toBeEnabled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("sends businessHours when set and omits them when unknown", async () => {
    const bodies: AddShopRequest[] = [];
    await renderAddModal(() => HttpResponse.json(makeShop()));
    server.use(
      http.post("/api/v1/auth/shops", async ({ request }) => {
        bodies.push((await request.json()) as AddShopRequest);
        return HttpResponse.json(makeShop());
      }),
    );

    await fillNameAndSave();
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).not.toHaveProperty("businessHours");

    const hours = screen.getByRole("radiogroup", { name: "営業時間の種類" });
    await userEvent.click(within(hours).getByRole("radio", { name: "不定休" }));
    await userEvent.type(
      screen.getByRole("textbox", { name: "営業時間の補足" }),
      "SNSで告知",
    );
    await userEvent.click(screen.getByRole("button", { name: "追加" }));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1].businessHours).toMatchObject({
      kind: "irregular",
      days: [],
      note: "SNSで告知",
    });
  });

  it("sends entered links, skips blank rows, and blocks invalid URLs before saving", async () => {
    const bodies: AddShopRequest[] = [];
    await renderAddModal(() => HttpResponse.json(makeShop()));
    server.use(
      http.post("/api/v1/auth/shops", async ({ request }) => {
        bodies.push((await request.json()) as AddShopRequest);
        return HttpResponse.json(makeShop());
      }),
    );

    await userEvent.click(
      screen.getByRole("button", { name: "＋ リンクを追加" }),
    );
    const row1 = screen.getByRole("group", { name: "リンク 1" });
    await userEvent.click(within(row1).getByRole("textbox", { name: "URL" }));
    await userEvent.paste("not-a-url");
    await fillNameAndSave();

    expect(
      await screen.findByText("リンク 1 の URL が正しくありません"),
    ).toBeInTheDocument();
    expect(bodies).toHaveLength(0);

    const urlInput = within(row1).getByRole("textbox", { name: "URL" });
    await userEvent.clear(urlInput);
    await userEvent.click(urlInput);
    await userEvent.paste("https://x.com/menya");
    expect(within(row1).getByRole("combobox", { name: "種類" })).toHaveValue(
      "twitter",
    );
    await userEvent.click(
      within(row1).getByRole("textbox", { name: "表示名（任意）" }),
    );
    await userEvent.paste("公式X");
    // Leave a second blank row: saving should drop it.
    await userEvent.click(
      screen.getByRole("button", { name: "＋ リンクを追加" }),
    );

    await userEvent.click(screen.getByRole("button", { name: "追加" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0].links).toEqual([
      { type: "twitter", url: "https://x.com/menya", label: "公式X" },
    ]);
  });

  it("shows server field errors for businessHours and links under their editors until edited", async () => {
    await renderAddModal(
      fieldErrorResponse([
        { field: "businessHours", type: "invalid_format" },
        { field: "links", type: "invalid_format" },
      ]),
    );

    await fillNameAndSave();

    expect(
      await screen.findByText(/^営業時間を確認してください/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/^リンクの内容を確認してください/),
    ).toBeInTheDocument();
    expect(screen.queryByText("店舗を追加できませんでした")).toBeNull();

    const hours = screen.getByRole("radiogroup", { name: "営業時間の種類" });
    await userEvent.click(within(hours).getByRole("radio", { name: "不定休" }));
    expect(screen.queryByText(/^営業時間を確認してください/)).toBeNull();

    await userEvent.click(
      screen.getByRole("button", { name: "＋ リンクを追加" }),
    );
    expect(screen.queryByText(/^リンクの内容を確認してください/)).toBeNull();
  });

  it("toasts a field error the form has no input for", async () => {
    await renderAddModal(
      fieldErrorResponse([{ field: "publicNote", type: "too_long" }]),
    );

    await fillNameAndSave();

    expect(
      await screen.findByText("店舗を追加できませんでした"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("2000文字以内で入力してください"),
    ).toBeInTheDocument();
  });

  it("toasts an error that belongs to no field", async () => {
    await renderAddModal(() =>
      HttpResponse.json({ type: "internal_error" }, { status: 500 }),
    );

    await fillNameAndSave();

    expect(
      await screen.findByText("店舗を追加できませんでした"),
    ).toBeInTheDocument();
  });

  it("auto-shifts initialLatLng and map clicks that overlap an existing shop and names the avoided shop", async () => {
    const existing = makeShop({
      name: "既にあるラーメン店",
      lat: 35.6812,
      lng: 139.7671,
    });
    const mapShop = makeShop({
      name: "地図上の既存店",
      lat: 35.690123,
      lng: 139.701235,
    });
    await renderAddModal(
      () => HttpResponse.json(makeShop()),
      [],
      StubPlaceFinder,
      [existing, mapShop],
    );

    expect(
      await screen.findByText(
        "｢既にあるラーメン店｣と重なるため、ピンを6mずらしました",
      ),
    ).toBeInTheDocument();
    const initialLat = Number((inputLabelled("緯度") as HTMLInputElement).value);
    const initialLng = Number((inputLabelled("経度") as HTMLInputElement).value);
    expect(
      distanceM({ lat: initialLat, lng: initialLng }, existing),
    ).toBeGreaterThanOrEqual(6);

    await userEvent.click(
      screen.getByRole("button", { name: "地図をクリック" }),
    );
    expect(
      await screen.findByText(
        "｢地図上の既存店｣と重なるため、ピンを6mずらしました",
      ),
    ).toBeInTheDocument();
    const clickedLat = Number((inputLabelled("緯度") as HTMLInputElement).value);
    const clickedLng = Number((inputLabelled("経度") as HTMLInputElement).value);
    expect(
      distanceM({ lat: clickedLat, lng: clickedLng }, mapShop),
    ).toBeGreaterThanOrEqual(6);
  });

  it("shows the coordinate-too-close field error when the server rejects lat/lng as duplicate", async () => {
    await renderAddModal(
      fieldErrorResponse([
        { field: "lat", type: "duplicate" },
        { field: "lng", type: "duplicate" },
      ]),
    );

    await fillNameAndSave();

    const errors = await screen.findAllByText(
      "5m以内に別の店があります。ピンを少し動かしてください",
    );
    expect(errors).toHaveLength(2);
    expect(inputLabelled("緯度")).toHaveAttribute("aria-invalid", "true");
    expect(inputLabelled("経度")).toHaveAttribute("aria-invalid", "true");

    await userEvent.type(inputLabelled("緯度"), "1");
    expect(
      screen.queryByText(
        "5m以内に別の店があります。ピンを少し動かしてください",
      ),
    ).toBeNull();
  });
});
