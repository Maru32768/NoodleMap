import { toaster } from "@/components/ui/toaster.tsx";
import { distanceM } from "@/features/map/lat-lng.ts";
import { Shop, Tag } from "@/features/shops/api/use-shops.ts";
import { ShopEditModal } from "@/features/shops/shop-edit-modal.tsx";
import type { components } from "@/generated/api.ts";
import { readyDialog } from "@/test/dialog.ts";
import { makeShop, makeTag } from "@/test/fixtures.ts";
import { renderWithProviders } from "@/test/render.tsx";
import { server } from "@/test/server.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import dayjs from "dayjs";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

type UpdateShopRequest = components["schemas"]["UpdateShopRequest"];

// The toaster store is global; clear it so one test's toast never leaks into the next.
afterEach(() => toaster.remove());

// No meal records: a shop with any cannot be deleted.
const shop = makeShop({ name: "中華そば 青葉", eaten: false });

async function renderModal(deleteResponse: () => Response) {
  server.use(
    http.get("/api/v1/shops", () => HttpResponse.json({ shops: [shop] })),
    http.get("/api/v1/tags", () => HttpResponse.json({ tags: [] })),
    http.delete(`/api/v1/auth/shops/${shop.id}`, deleteResponse),
  );
  const onClose = vi.fn();
  const onDeleted = vi.fn();
  renderWithProviders(
    <ShopEditModal shop={shop} open onClose={onClose} onDeleted={onDeleted} />,
  );
  await readyDialog(await screen.findByRole("dialog"));
  return { onClose, onDeleted };
}

// Renders the modal for `target` and records each PUT body it saves.
async function renderEditor(
  target: Shop,
  {
    saveResponse = () => HttpResponse.json(target),
    initialTab,
    tags = [],
    otherShops = [],
    rateResponse = () => new HttpResponse(null, { status: 204 }),
  }: {
    saveResponse?: () => Response | Promise<Response>;
    initialTab?: "info" | "mealRecord";
    tags?: Tag[];
    otherShops?: Shop[];
    rateResponse?: () => Response;
  } = {},
) {
  const requests: UpdateShopRequest[] = [];
  const rates: components["schemas"]["SetShopRateRequest"][] = [];
  server.use(
    http.get("/api/v1/shops", () =>
      HttpResponse.json({ shops: [target, ...otherShops] }),
    ),
    http.get("/api/v1/tags", () => HttpResponse.json({ tags })),
    http.get(`/api/v1/shops/${target.id}/meal-records`, () =>
      HttpResponse.json({ mealRecords: [] }),
    ),
    http.put(`/api/v1/auth/shops/${target.id}`, async ({ request }) => {
      requests.push((await request.json()) as UpdateShopRequest);
      return saveResponse();
    }),
    http.put(`/api/v1/auth/shops/${target.id}/rate`, async ({ request }) => {
      rates.push(
        (await request.json()) as components["schemas"]["SetShopRateRequest"],
      );
      return rateResponse();
    }),
  );
  const onClose = vi.fn();
  const onDeleted = vi.fn();
  const modal = (shop: Shop) => (
    <ShopEditModal
      shop={shop}
      open
      initialTab={initialTab}
      onClose={onClose}
      onDeleted={onDeleted}
    />
  );
  const { rerender } = renderWithProviders(modal(target));
  await readyDialog(await screen.findByRole("dialog"));
  return {
    requests,
    rates,
    onClose,
    onDeleted,
    rerender: (shop: Shop) => rerender(modal(shop)),
  };
}

function fieldErrorResponse(
  fieldErrors: components["schemas"]["UpdateShopFieldError"][],
) {
  return () =>
    HttpResponse.json(
      { type: "invalid_request", fieldErrors },
      { status: 400 },
    );
}

async function confirmDelete() {
  await userEvent.click(screen.getByRole("button", { name: "削除" }));
  const message = await screen.findByText(
    "「中華そば 青葉」を削除しますか？この操作は取り消せません。",
  );
  const confirmDialog = await readyDialog(message);
  await userEvent.click(
    within(confirmDialog).getByRole("button", { name: "削除" }),
  );
}

describe("ShopEditModal delete", () => {
  it("deletes the shop after confirmation and closes", async () => {
    const { onClose, onDeleted } = await renderModal(
      () => new HttpResponse(null, { status: 204 }),
    );

    await confirmDelete();

    expect(await screen.findByText("店舗を削除しました")).toBeInTheDocument();
    expect(onDeleted).toHaveBeenCalledWith(shop.id);
    expect(onClose).toHaveBeenCalled();
  });

  it("treats an already deleted shop as deleted", async () => {
    const { onClose, onDeleted } = await renderModal(() =>
      HttpResponse.json({ type: "not_found" }, { status: 404 }),
    );

    await confirmDelete();

    expect(await screen.findByText("店舗を削除しました")).toBeInTheDocument();
    expect(onDeleted).toHaveBeenCalledWith(shop.id);
    expect(onClose).toHaveBeenCalled();
  });

  it("toasts the API error and stays open when deletion fails", async () => {
    const { onClose, onDeleted } = await renderModal(() =>
      HttpResponse.json({ type: "permission_denied" }, { status: 403 }),
    );

    await confirmDelete();

    expect(
      await screen.findByText("店舗を削除できませんでした"),
    ).toBeInTheDocument();
    await waitFor(() => expect(onClose).not.toHaveBeenCalled());
    expect(onDeleted).not.toHaveBeenCalled();
  });
});

describe("ShopEditModal save", () => {
  it("saves and closes", async () => {
    const { requests, onClose } = await renderEditor(
      makeShop({ name: "麺屋" }),
    );

    await userEvent.click(screen.getByRole("button", { name: "保存" }));

    expect(await screen.findByText("保存しました")).toBeInTheDocument();
    expect(onClose).toHaveBeenCalled();
    expect(requests[0]).toMatchObject({ name: "麺屋" });
  });

  it("shows a field error under its input", async () => {
    const { onClose } = await renderEditor(makeShop(), {
      saveResponse: fieldErrorResponse([
        { field: "nameKana", type: "too_long" },
        { field: "googlePlaceId", type: "duplicate" },
      ]),
    });

    await userEvent.click(screen.getByRole("button", { name: "保存" }));

    const kana = await screen.findByRole("textbox", {
      description: "100文字以内で入力してください",
    });
    expect(kana).toHaveAttribute("aria-invalid", "true");
    expect(kana).toHaveFocus();
    expect(
      screen.getByRole("textbox", {
        description: "Google Place ID が他の店舗と重複しています",
      }),
    ).toHaveAttribute("aria-invalid", "true");
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByText("店舗を更新できませんでした")).toBeNull();

    // Editing the field clears only its own error.
    await userEvent.type(kana, "あ");

    expect(screen.queryByText("100文字以内で入力してください")).toBeNull();
    expect(kana).not.toHaveAttribute("aria-invalid");
    expect(
      screen.getByText("Google Place ID が他の店舗と重複しています"),
    ).toBeInTheDocument();
  });

  it("keeps an unsupported wish level when saving other fields", async () => {
    const shop = makeShop({ eaten: false, wishLevel: "future" as never });
    const { requests, onClose } = await renderEditor(shop);
    expect(
      screen.getByText("現在の気になる度を確認できないため変更できません"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("radiogroup", { name: "気になる度" })).toBeNull();
    await userEvent.type(screen.getByLabelText("公開メモ"), "つけ麺");
    await userEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(requests[0]).toMatchObject({ publicNote: "つけ麺" });
    expect(requests[0]).not.toHaveProperty("wishLevel");
  });

  it("holds a changed wish level when a refresh returns an unsupported value", async () => {
    const shop = makeShop({ eaten: false, wishLevel: "low" });
    const { requests, rerender } = await renderEditor(shop);
    await userEvent.click(screen.getByRole("radio", { name: "絶対行きたい" }));
    rerender(makeShop({ ...shop, wishLevel: "future" as never }));
    await userEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(
      await screen.findByText(
        "気になる度が更新されたため、店舗を開き直してください",
      ),
    ).toBeInTheDocument();
    expect(requests).toHaveLength(0);
    expect(screen.getByRole("radio", { name: "絶対行きたい" })).toBeChecked();
  });

  it("shows a 気になる度 error on its group", async () => {
    await renderEditor(makeShop({ eaten: false }), {
      saveResponse: fieldErrorResponse([
        { field: "wishLevel", type: "invalid_format" },
      ]),
    });

    await userEvent.click(screen.getByRole("button", { name: "保存" }));

    const group = await screen.findByRole("radiogroup", {
      name: "気になる度",
      description: "形式が正しくありません",
    });
    expect(group).toHaveAttribute("aria-invalid", "true");
    // The group's Tab stop takes focus, as an invalid input would.
    expect(within(group).getByRole("radio", { name: "未設定" })).toHaveFocus();
  });

  it("toasts an error that belongs to no field", async () => {
    const { onClose } = await renderEditor(makeShop(), {
      saveResponse: () =>
        HttpResponse.json({ type: "internal_error" }, { status: 500 }),
    });

    await userEvent.click(screen.getByRole("button", { name: "保存" }));

    expect(
      await screen.findByText("店舗を更新できませんでした"),
    ).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("treats a shop deleted elsewhere as deleted and closes", async () => {
    const target = makeShop();
    const { onClose, onDeleted } = await renderEditor(target, {
      saveResponse: () =>
        HttpResponse.json({ type: "not_found" }, { status: 404 }),
    });

    await userEvent.click(screen.getByRole("button", { name: "保存" }));

    expect(
      await screen.findByText("この店舗はすでに削除されています"),
    ).toBeInTheDocument();
    expect(onDeleted).toHaveBeenCalledWith(target.id);
    expect(onClose).toHaveBeenCalled();
  });

  it("toasts a field error that has no input on screen", async () => {
    await renderEditor(makeShop({ eaten: false }), {
      saveResponse: fieldErrorResponse([
        { field: "rate", type: "out_of_range" },
        // A field from a newer server.
        { field: "mealRecords", type: "required" } as unknown as {
          field: "name";
          type: "required";
        },
      ]),
    });

    await userEvent.click(screen.getByRole("button", { name: "保存" }));

    // One toast per error.
    expect(await screen.findByText("範囲外の値です")).toBeInTheDocument();
    expect(await screen.findByText("入力してください")).toBeInTheDocument();
    expect(screen.getAllByText("店舗を更新できませんでした")).toHaveLength(2);
  });

  it("cannot be cancelled while saving", async () => {
    let respond!: () => void;
    const responded = new Promise<void>((resolve) => (respond = resolve));
    const { onClose } = await renderEditor(makeShop(), {
      saveResponse: async () => {
        await responded;
        return HttpResponse.json({ type: "internal_error" }, { status: 500 });
      },
    });

    await userEvent.click(screen.getByRole("button", { name: "保存" }));
    const cancel = screen.getByRole("button", { name: "キャンセル" });
    await waitFor(() => expect(cancel).toBeDisabled());
    respond();

    expect(
      await screen.findByText("店舗を更新できませんでした"),
    ).toBeInTheDocument();
    expect(cancel).toBeEnabled();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("ShopEditModal links", () => {
  it("adds a link with the type inferred from the URL and saves it", async () => {
    const { requests } = await renderEditor(
      makeShop({
        links: [{ type: "official", url: "https://aoba.example/" }],
      }),
    );

    await userEvent.click(
      screen.getByRole("button", { name: "＋ リンクを追加" }),
    );
    const row = screen.getByRole("group", { name: "リンク 2" });
    // Pasted like a copied URL: typing it would re-render the modal per key,
    // which dominates this test's time on a loaded machine. The next test
    // types one.
    await userEvent.click(within(row).getByRole("textbox", { name: "URL" }));
    await userEvent.paste("https://www.instagram.com/aoba");
    expect(within(row).getByRole("combobox", { name: "種類" })).toHaveValue(
      "instagram",
    );
    await userEvent.type(
      within(row).getByRole("textbox", { name: "表示名（任意）" }),
      "インスタ",
    );
    // An empty row is dropped on save.
    await userEvent.click(
      screen.getByRole("button", { name: "＋ リンクを追加" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0].links).toEqual([
      { type: "official", url: "https://aoba.example/" },
      {
        type: "instagram",
        label: "インスタ",
        url: "https://www.instagram.com/aoba",
      },
    ]);
  });

  it("re-infers the link type on every key while a URL is typed", async () => {
    await renderEditor(makeShop());

    await userEvent.click(
      screen.getByRole("button", { name: "＋ リンクを追加" }),
    );
    const row = screen.getByRole("group", { name: "リンク 1" });
    const url = within(row).getByRole("textbox", { name: "URL" });
    const type = within(row).getByRole("combobox", { name: "種類" });
    // "http://x.co" is still another site; the last key makes it x.com.
    await userEvent.type(url, "http://x.co");
    expect(type).toHaveValue("other");
    await userEvent.type(url, "m");
    expect(type).toHaveValue("twitter");
  });

  it("blocks saving a link that has a label but no URL", async () => {
    const { requests } = await renderEditor(makeShop());

    await userEvent.click(
      screen.getByRole("button", { name: "＋ リンクを追加" }),
    );
    await userEvent.type(
      screen.getByRole("textbox", { name: "表示名（任意）" }),
      "公式",
    );
    await userEvent.click(screen.getByRole("button", { name: "保存" }));

    expect(
      await screen.findByText("リンク 1 の URL が未入力です"),
    ).toBeInTheDocument();
    expect(requests).toHaveLength(0);
  });

  it("blocks saving an invalid URL and says which link", async () => {
    const { requests } = await renderEditor(
      makeShop({
        links: [{ type: "official", url: "https://aoba.example/" }],
      }),
    );

    await userEvent.click(
      screen.getByRole("button", { name: "＋ リンクを追加" }),
    );
    await userEvent.click(
      within(screen.getByRole("group", { name: "リンク 2" })).getByRole(
        "textbox",
        { name: "URL" },
      ),
    );
    await userEvent.paste("javascript:alert(1)");
    await userEvent.click(screen.getByRole("button", { name: "保存" }));

    expect(
      await screen.findByText("リンク 2 の URL が正しくありません"),
    ).toBeInTheDocument();
    expect(requests).toHaveLength(0);
  });

  it("shows a server links error under the links", async () => {
    await renderEditor(makeShop(), {
      saveResponse: fieldErrorResponse([
        { field: "links", type: "invalid_format" },
      ]),
    });

    await userEvent.click(screen.getByRole("button", { name: "保存" }));

    expect(
      await screen.findByText(/^リンクの内容を確認してください/),
    ).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole("button", { name: "＋ リンクを追加" }),
    );

    expect(screen.queryByText(/^リンクの内容を確認してください/)).toBeNull();
  });

  it("keeps optional fields out of unrelated updates but always sends stored lifecycle dates", async () => {
    const { requests } = await renderEditor(
      makeShop({
        nameKana: "めんや",
        googlePlaceId: "place-1",
        publicNote: "味噌",
        openedAt: "2024-05-01",
        closedAt: "2026-06-01",
        temporaryClosure: { startsOn: "2025-01-01", reopensOn: "2025-02-01" },
      }),
    );
    await userEvent.type(screen.getByDisplayValue("めんや"), "さん");
    await userEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toMatchObject({
      nameKana: "めんやさん",
      openedAt: "2024-05-01",
      closedAt: "2026-06-01",
    });
    expect(requests[0]).not.toHaveProperty("publicNote");
    expect(requests[0]).not.toHaveProperty("googlePlaceId");
    expect(requests[0]).not.toHaveProperty("temporaryClosure");
  });

  it("focuses a blank shop name without sending any edits until corrected", async () => {
    const user = userEvent.setup();
    const { requests } = await renderEditor(makeShop({ name: "麺屋" }));
    const name = screen.getByDisplayValue("麺屋");
    expect(name).toHaveAccessibleName(/^店名/);
    const save = screen.getByRole("button", { name: "保存" });
    await user.clear(name);
    await user.paste(" \uFEFF\u3000");
    await user.click(save);
    await waitFor(() => expect(name).toHaveFocus());
    expect(name).toHaveAccessibleDescription("入力してください");
    expect(requests).toHaveLength(0);

    await user.clear(name);
    await user.type(name, "新しい店名");
    expect(name).not.toHaveAttribute("aria-invalid");
    await user.click(save);
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0].name).toBe("新しい店名");
  });

  it("sends a blank reading only when explicitly cleared", async () => {
    const { requests } = await renderEditor(makeShop({ nameKana: "めんや" }));
    await userEvent.clear(screen.getByDisplayValue("めんや"));
    await userEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0].nameKana).toBe("");
  });

  it("trims the Google Place ID it sends", async () => {
    const { requests } = await renderEditor(
      makeShop({ googlePlaceId: "place-1" }),
    );
    const input = screen.getByDisplayValue("place-1");

    await userEvent.clear(input);
    await userEvent.type(input, " place-2 ");
    await userEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0].googlePlaceId).toBe("place-2");
  });

  it("saves a shop that has no Google Place ID", async () => {
    const { requests, onClose } = await renderEditor(
      makeShop({ name: "手入力の店", googlePlaceId: undefined }),
    );

    await userEvent.click(screen.getByRole("button", { name: "保存" }));

    expect(await screen.findByText("保存しました")).toBeInTheDocument();
    expect(onClose).toHaveBeenCalled();
    expect(requests[0].name).toBe("手入力の店");
    expect(requests[0]).not.toHaveProperty("googlePlaceId");
    expect(requests[0]).not.toHaveProperty("nameKana");
  });

  it("sends a blank Google Place ID to clear an existing one", async () => {
    const { requests } = await renderEditor(
      makeShop({ googlePlaceId: "place-1" }),
    );

    await userEvent.clear(screen.getByDisplayValue("place-1"));
    await userEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0].googlePlaceId).toBe("");
  });

  it("keeps the stored 臨時休業 by omitting it when unchanged", async () => {
    const { requests } = await renderEditor(
      makeShop({
        temporaryClosure: { startsOn: "2026-11-10", reopensOn: "2026-11-20" },
      }),
    );

    await userEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).not.toHaveProperty("temporaryClosure");
  });

  it("sends a 再開日 left without a 開始日, so the server refuses it instead of clearing the closure", async () => {
    const { requests } = await renderEditor(
      makeShop({
        temporaryClosure: { startsOn: "2026-11-10", reopensOn: "2026-11-20" },
      }),
    );

    await userEvent.clear(screen.getByDisplayValue("2026-11-10"));
    await userEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0].temporaryClosure).toEqual({ reopensOn: "2026-11-20" });
  });

  it("sends no start after 休業をクリア so the server clears it", async () => {
    const { requests } = await renderEditor(
      makeShop({ temporaryClosure: { startsOn: "2026-11-10" } }),
    );

    await userEvent.click(screen.getByRole("button", { name: "休業をクリア" }));
    expect(
      screen.queryByRole("button", { name: "休業をクリア" }),
    ).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0].temporaryClosure).toEqual({});
  });

  it("omits untouched 営業時間 so the stored value, 確認日 included, is kept", async () => {
    const businessHours = {
      kind: "irregular" as const,
      days: [],
      note: "日曜のみ",
      checkedOn: "2025-01-05",
    };
    const { requests } = await renderEditor(makeShop({ businessHours }));

    await userEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).not.toHaveProperty("businessHours");
  });

  it("builds a weekly schedule and stamps today's 確認日", async () => {
    const { requests } = await renderEditor(makeShop());

    await userEvent.click(screen.getByRole("radio", { name: "通常" }));
    await userEvent.click(
      screen.getByRole("button", { name: "月 に時間帯を追加" }),
    );
    await userEvent.type(screen.getByLabelText("月 時間帯1 開始"), "11:00");
    await userEvent.type(screen.getByLabelText("月 時間帯1 終了"), "26:00");
    await userEvent.click(
      screen.getByRole("button", { name: "月曜の時間を火〜金にコピー" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "水曜の休む週: 第2" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(requests).toHaveLength(1));
    const hours = requests[0].businessHours;
    const period = [{ opensAt: "11:00", closesAt: "26:00" }];
    expect(hours?.kind).toBe("weekly");
    expect(hours?.checkedOn).toBe(dayjs().format("YYYY-MM-DD"));
    expect(hours?.days).toEqual([
      { day: "mon", periods: period },
      { day: "tue", periods: period },
      { day: "wed", periods: period, closedWeeks: [2] },
      { day: "thu", periods: period },
      { day: "fri", periods: period },
      { day: "sat", periods: [] },
      { day: "sun", periods: [] },
    ]);
  });

  it("gives the week and the 確認日 back after a click away from 通常, and pads a one-digit hour", async () => {
    const { requests } = await renderEditor(makeShop());

    await userEvent.click(screen.getByRole("radio", { name: "通常" }));
    await userEvent.click(
      screen.getByRole("button", { name: "月 に時間帯を追加" }),
    );
    await userEvent.type(screen.getByLabelText("月 時間帯1 開始"), "9:00");
    await userEvent.type(screen.getByLabelText("月 時間帯1 終了"), "15:00");
    fireEvent.change(screen.getByLabelText("営業時間の確認日"), {
      target: { value: "2026-10-01" },
    });
    await userEvent.click(screen.getByRole("radio", { name: "不定休" }));
    await userEvent.click(screen.getByRole("radio", { name: "不明" }));
    await userEvent.click(screen.getByRole("radio", { name: "通常" }));
    await userEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0].businessHours?.days?.[0]).toEqual({
      day: "mon",
      periods: [{ opensAt: "09:00", closesAt: "15:00" }],
    });
    expect(requests[0].businessHours?.checkedOn).toBe("2026-10-01");
  });

  it("sends nothing for the hours after a click to 不明 and back", async () => {
    const { requests } = await renderEditor(
      makeShop({
        businessHours: {
          kind: "weekly",
          days: [
            { day: "mon", periods: [{ opensAt: "11:00", closesAt: "15:00" }] },
          ],
          checkedOn: "2025-01-05",
        },
      }),
    );

    await userEvent.click(screen.getByRole("radio", { name: "不明" }));
    await userEvent.click(screen.getByRole("radio", { name: "通常" }));
    await userEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).not.toHaveProperty("businessHours");
  });

  it("sends no kind after choosing 不明 so the server clears the hours", async () => {
    const { requests } = await renderEditor(
      makeShop({ businessHours: { kind: "irregular", days: [] } }),
    );

    await userEvent.click(screen.getByRole("radio", { name: "不明" }));
    await userEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0].businessHours).toEqual({});
  });

  it("preserves links refreshed while editing unrelated shop fields", async () => {
    const target = makeShop({
      name: "変更前",
      links: [{ type: "official", url: "https://old.example/" }],
    });
    const { requests, rerender } = await renderEditor(target);
    const name = screen.getByDisplayValue("変更前");
    await userEvent.clear(name);
    await userEvent.type(name, "変更後");
    rerender(
      makeShop({
        ...target,
        links: [{ type: "official", url: "https://new.example/" }],
      }),
    );
    await userEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0].name).toBe("変更後");
    expect(requests[0]).not.toHaveProperty("links");
  });

  it("still sends an empty replacement after explicitly removing the last link", async () => {
    const { requests } = await renderEditor(
      makeShop({
        links: [{ type: "official", url: "https://shop.example/" }],
      }),
    );
    await userEvent.click(screen.getByRole("button", { name: "リンクを削除" }));
    await userEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0].links).toEqual([]);
  });

  it("keeps an edited link in the form when a refresh loses the stored links", async () => {
    const target = makeShop({
      links: [{ type: "official", url: "https://old.example/" }],
    });
    const { requests, rerender } = await renderEditor(target);
    const url = screen.getByRole("textbox", { name: "URL" });
    await userEvent.clear(url);
    await userEvent.click(url);
    await userEvent.paste("https://changed.example/");
    rerender(makeShop({ ...target, links: undefined }));
    await userEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(
      await screen.findByText("現在のリンクを確認できないため変更できません"),
    ).toBeInTheDocument();
    expect(requests).toHaveLength(0);
    expect(url).toHaveValue("https://changed.example/");
  });

  it.each([
    { type: "tiktok", url: "https://shop.example/new" },
    { type: "other", url: "https:menu" },
  ])("does not replace a partial set of editable links (%j)", async (link) => {
    const { requests, onClose } = await renderEditor(
      makeShop({
        links: [
          { type: "official", url: "https://shop.example/" },
          { ...link, type: link.type as never },
        ],
      }),
    );
    expect(screen.queryByRole("textbox", { name: "URL" })).toBeNull();
    expect(
      screen.getByText("現在のリンクを確認できないため変更できません"),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(requests[0]).not.toHaveProperty("links");
  });

  it("omits links for a shop cached without them so saving keeps them", async () => {
    const { requests } = await renderEditor(makeShop({ links: undefined }));
    expect(
      screen.queryByRole("button", { name: "＋ リンクを追加" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("現在のリンクを確認できないため変更できません"),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).not.toHaveProperty("links");
  });
});

describe("ShopEditModal 気になる度", () => {
  const wishLevel = () =>
    screen.getByRole("radiogroup", { name: "気になる度" });
  const wishOption = (name: string) =>
    within(wishLevel()).getByRole("radio", { name });

  it("omits 気になる度 when unchanged so the stored value is kept", async () => {
    const { requests } = await renderEditor(
      makeShop({ eaten: false, wishLevel: "medium" }),
    );

    expect(wishOption("行きたい")).toBeChecked();
    expect(
      within(wishLevel()).getAllByRole("radio", { checked: true }),
    ).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).not.toHaveProperty("wishLevel");
    expect(requests[0]).not.toHaveProperty("eaten");
    expect(requests[0]).not.toHaveProperty("rate");
  });

  it("sends the chosen 気になる度", async () => {
    const { requests } = await renderEditor(makeShop({ eaten: false }));

    await userEvent.click(wishOption("絶対行きたい"));
    await userEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0].wishLevel).toBe("high");
  });

  it("sends an empty string to clear 気になる度", async () => {
    const { requests } = await renderEditor(
      makeShop({ eaten: false, wishLevel: "high" }),
    );

    await userEvent.click(wishOption("未設定"));
    await userEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0].wishLevel).toBe("");
  });
});

describe("ShopEditModal 公開メモ", () => {
  const note = () => screen.getByRole("textbox", { name: "公開メモ" });

  it("accepts 2000 code points without silently shortening a longer note", async () => {
    const { requests } = await renderEditor(makeShop());
    const user = userEvent.setup();
    const save = screen.getByRole("button", { name: "保存" });
    const value = "味".repeat(1999) + "🍜";
    await user.click(note());
    await user.paste(value + "余");
    expect(note()).toHaveValue(value + "余");
    await user.click(save);
    await waitFor(() => expect(note()).toHaveFocus());
    expect(note()).toHaveAccessibleDescription(
      /2000文字以内で入力してください/,
    );
    expect(requests).toHaveLength(0);

    await user.clear(note());
    await user.paste(` ${value}\u3000`);
    await user.click(save);
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0].publicNote).toBe(value);
  });

  it("sends the edited 公開メモ, trimmed", async () => {
    const { requests } = await renderEditor(
      makeShop({ publicNote: "味噌がおすすめ" }),
    );

    expect(note()).toHaveValue("味噌がおすすめ");
    await userEvent.clear(note());
    await userEvent.type(note(), " 塩がおすすめ{Enter}大盛り無料 ");
    await userEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0].publicNote).toBe("塩がおすすめ\n大盛り無料");
  });

  it("sends an empty string to clear the 公開メモ", async () => {
    const { requests } = await renderEditor(
      makeShop({ publicNote: "味噌がおすすめ" }),
    );

    await userEvent.clear(note());
    await userEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0].publicNote).toBe("");
  });

  it("shows a too long error under the 公開メモ", async () => {
    await renderEditor(makeShop(), {
      saveResponse: fieldErrorResponse([
        { field: "publicNote", type: "too_long" },
      ]),
    });

    await userEvent.click(screen.getByRole("button", { name: "保存" }));

    expect(
      await screen.findByRole("textbox", {
        name: "公開メモ",
        description: /2000文字以内で入力してください/,
      }),
    ).toHaveAttribute("aria-invalid", "true");
    expect(screen.queryByText("店舗を更新できませんでした")).toBeNull();
  });
});

describe("ShopEditModal 気になる度 keyboard", () => {
  it("moves the choice with arrow keys from the one Tab stop", async () => {
    const { requests } = await renderEditor(
      makeShop({ eaten: false, wishLevel: "low" }),
    );
    const group = screen.getByRole("radiogroup", { name: "気になる度" });
    const radios = within(group).getAllByRole("radio");
    const [unset, low, medium, high] = radios;
    expect(radios.map((r) => r.textContent)).toEqual([
      "未設定",
      "ちょっと行きたい",
      "行きたい",
      "絶対行きたい",
    ]);
    // Only the chosen option is in the Tab order.
    expect(radios.map((r) => r.tabIndex)).toEqual([-1, 0, -1, -1]);

    low.focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(medium).toHaveFocus();
    expect(medium).toBeChecked();
    // A modified arrow is left to the browser.
    await userEvent.keyboard("{Shift>}{ArrowRight}{/Shift}");
    expect(medium).toHaveFocus();
    expect(medium).toBeChecked();

    await userEvent.keyboard("{End}");
    expect(high).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}");
    // Wraps around.
    expect(unset).toHaveFocus();
    expect(unset).toBeChecked();
    await userEvent.keyboard("{ArrowLeft}");
    expect(high).toHaveFocus();
    await userEvent.keyboard("{Home}{End}");
    expect(within(group).getAllByRole("radio", { checked: true })).toEqual([
      high,
    ]);

    await userEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0].wishLevel).toBe("high");
  });
});

describe("ShopEditModal カテゴリ and tags", () => {
  const iekei = makeTag({ label: "家系", slug: "iekei", category: "ramen" });

  it("keeps a tag that the category hid on the way back", async () => {
    const { requests } = await renderEditor(
      makeShop({ category: "ramen", tags: [iekei] }),
      { tags: [iekei] },
    );
    await screen.findByRole("button", { name: "家系" });

    screen.getByRole("radio", { name: "ラーメン" }).focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(screen.getByRole("radio", { name: "うどん" })).toBeChecked();
    expect(screen.queryByRole("button", { name: "家系" })).toBeNull();
    await userEvent.keyboard("{ArrowLeft}");
    expect(screen.getByRole("button", { name: "家系" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0].tagIds).toEqual([iekei.id]);
  });

  it("drops a tag that does not fit the category when saving", async () => {
    const { requests } = await renderEditor(
      makeShop({ category: "ramen", tags: [iekei] }),
      { tags: [iekei] },
    );
    await screen.findByRole("button", { name: "家系" });

    await userEvent.click(screen.getByRole("radio", { name: "うどん" }));
    await userEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0].category).toBe("udon");
    expect(requests[0].tagIds).toEqual([]);
  });
});

describe("ShopEditModal 気になる度 across a refresh", () => {
  it("keeps omitting an untouched 気になる度 when the shop prop changes", async () => {
    const before = makeShop({ eaten: false, wishLevel: "medium" });
    const { requests, rerender } = await renderEditor(before);

    // A refetch brings a newer 気になる度 while the modal is open.
    rerender({ ...before, wishLevel: "high" });
    await userEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).not.toHaveProperty("wishLevel");
  });
});

describe("ShopEditModal 店舗のお気に入り度", () => {
  const rateInput = () =>
    screen.getByRole("spinbutton", { name: "店舗のお気に入り度" });
  const save = () =>
    userEvent.click(screen.getByRole("button", { name: "保存" }));

  it("saves an edited rate with 保存, after the shop", async () => {
    const { requests, rates, onClose } = await renderEditor(
      makeShop({ rate: 40 }),
    );
    expect(rateInput()).toHaveValue(40);

    await userEvent.clear(rateInput());
    await userEvent.type(rateInput(), "95");
    await save();

    expect(await screen.findByText("保存しました")).toBeInTheDocument();
    expect(requests).toHaveLength(1);
    expect(rates).toEqual([{ rate: 95 }]);
    expect(onClose).toHaveBeenCalled();
  });

  it("clears the rate when left blank", async () => {
    const { rates } = await renderEditor(makeShop({ rate: 40 }));

    await userEvent.clear(rateInput());
    await save();

    await waitFor(() => expect(rates).toEqual([{}]));
  });

  it("sends no rate when it was not changed", async () => {
    const { rates } = await renderEditor(makeShop({ rate: 40 }));

    // Touched, but back to what is saved.
    await userEvent.type(rateInput(), "1");
    await userEvent.type(rateInput(), "{Backspace}");
    await save();

    expect(await screen.findByText("保存しました")).toBeInTheDocument();
    expect(rates).toEqual([]);
  });

  it("refuses a rate out of range without any request", async () => {
    const { requests, rates, onClose } = await renderEditor(makeShop());

    await userEvent.clear(rateInput());
    await userEvent.type(rateInput(), "101");
    await save();

    const input = await screen.findByRole("spinbutton", {
      name: "店舗のお気に入り度",
      description: "0〜100の範囲で入力してください",
    });
    expect(input).toHaveFocus();
    expect(requests).toEqual([]);
    expect(rates).toEqual([]);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("refuses a number the browser could not parse", async () => {
    const { requests } = await renderEditor(makeShop({ rate: 40 }));

    // jsdom cannot hold unparsable text in a number input; fake what a browser reports.
    Object.defineProperty(rateInput(), "validity", {
      value: { badInput: true },
    });
    await save();

    expect(
      await screen.findByText("数値で入力してください"),
    ).toBeInTheDocument();
    expect(requests).toEqual([]);
  });

  it.each([200, 202, 206])(
    "keeps a rate edit open on an unconfirmed HTTP %i",
    async (status) => {
      const { rates, onClose } = await renderEditor(makeShop({ rate: 40 }), {
        rateResponse: () => HttpResponse.json({}, { status }),
      });
      await userEvent.clear(rateInput());
      await userEvent.type(rateInput(), "95");
      await save();

      expect(
        await screen.findByText(`HTTP ${status} · INVALID_RESPONSE`),
      ).toBeVisible();
      expect(rateInput()).toHaveValue(95);
      expect(rates).toEqual([{ rate: 95 }]);
      expect(onClose).not.toHaveBeenCalled();
      expect(screen.queryByText("保存しました")).not.toBeInTheDocument();
    },
  );

  it("stays open when the rate fails, and saving again converges", async () => {
    let response = () =>
      HttpResponse.json({ type: "internal_error" }, { status: 500 });
    const { rates, onClose } = await renderEditor(makeShop({ rate: 40 }), {
      rateResponse: () => response(),
    });

    await userEvent.clear(rateInput());
    await userEvent.type(rateInput(), "95");
    await save();

    expect(
      await screen.findByText("店舗のお気に入り度を保存できませんでした"),
    ).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    response = () =>
      new HttpResponse(null, { status: 204 }) as ReturnType<typeof response>;
    await save();

    expect(await screen.findByText("保存しました")).toBeInTheDocument();
    expect(rates).toEqual([{ rate: 95 }, { rate: 95 }]);
    expect(onClose).toHaveBeenCalled();
  });

  it("updates wishLevel and businessHours baselines after shop PUT succeeds even when rate fails", async () => {
    let rateResponse = () =>
      HttpResponse.json({ type: "internal_error" }, { status: 500 });
    const initialHours = { kind: "irregular" as const, days: [] };
    const { requests, rates, onClose } = await renderEditor(
      makeShop({ rate: 40, wishLevel: "low", businessHours: initialHours }),
      { rateResponse: () => rateResponse() },
    );

    await userEvent.click(screen.getByRole("radio", { name: "絶対行きたい" }));
    await userEvent.click(screen.getByRole("radio", { name: "不明" }));
    await userEvent.clear(rateInput());
    await userEvent.type(rateInput(), "95");
    await save();

    expect(
      await screen.findByText("店舗のお気に入り度を保存できませんでした"),
    ).toBeInTheDocument();
    expect(requests[0].wishLevel).toBe("high");
    expect(requests[0].businessHours).toEqual({});

    await userEvent.click(
      screen.getByRole("radio", { name: "ちょっと行きたい" }),
    );
    rateResponse = () =>
      new HttpResponse(null, { status: 204 }) as ReturnType<
        typeof rateResponse
      >;
    await save();

    expect(await screen.findByText("保存しました")).toBeInTheDocument();
    expect(requests[1].wishLevel).toBe("low");
    expect(requests[1]).not.toHaveProperty("businessHours");
    expect(rates).toEqual([{ rate: 95 }, { rate: 95 }]);
    expect(onClose).toHaveBeenCalled();
  });

  it("preserves publicNote edits typed while shop PUT is in flight when rate fails", async () => {
    let releasePut = () => {};
    const putHeld = new Promise<void>((resolve) => {
      releasePut = resolve;
    });
    let putReached = () => {};
    const reachedPut = new Promise<void>((resolve) => {
      putReached = resolve;
    });
    const shop = makeShop({ name: "麺屋", rate: 40, publicNote: "旧メモ" });
    const { onClose } = await renderEditor(shop, {
      rateResponse: () =>
        HttpResponse.json({ type: "internal_error" }, { status: 500 }),
    });
    server.use(
      http.put(`/api/v1/auth/shops/${shop.id}`, async () => {
        putReached();
        await putHeld;
        return HttpResponse.json(shop);
      }),
    );

    await userEvent.clear(rateInput());
    await userEvent.type(rateInput(), "95");
    await save();
    await reachedPut;

    const noteInput = screen.getByDisplayValue("旧メモ");
    await userEvent.type(noteInput, "追記");
    releasePut();

    expect(
      await screen.findByText("店舗のお気に入り度を保存できませんでした"),
    ).toBeInTheDocument();
    expect(noteInput).toHaveValue("旧メモ追記");
    await userEvent.keyboard("{Escape}");
    expect(
      await screen.findByText("保存していない入力があります。破棄しますか？"),
    ).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("ShopEditModal closing", () => {
  it("closes without asking from 店舗情報's キャンセル, even with edits", async () => {
    const { onClose } = await renderEditor(makeShop({ name: "麺屋" }));

    await userEvent.type(screen.getByDisplayValue("麺屋"), "本店");
    await userEvent.click(screen.getByRole("button", { name: "キャンセル" }));

    expect(onClose).toHaveBeenCalled();
    expect(
      screen.queryByText("保存していない入力があります。破棄しますか？"),
    ).toBeNull();
  });

  it("asks on Esc with edited shop info; 破棄する closes", async () => {
    const { onClose } = await renderEditor(makeShop({ name: "麺屋" }));

    await userEvent.type(screen.getByDisplayValue("麺屋"), "本店");
    await userEvent.keyboard("{Escape}");
    await readyDialog(
      await screen.findByText("保存していない入力があります。破棄しますか？"),
    );
    expect(onClose).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "破棄する" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("does not ask on Esc without edits", async () => {
    const { onClose } = await renderEditor(makeShop());

    await userEvent.keyboard("{Escape}");

    expect(onClose).toHaveBeenCalled();
  });
});

describe("ShopEditModal shop with meal records", () => {
  it("disables 削除 and says why", async () => {
    await renderEditor(makeShop({ eaten: true, mealRecordCount: 2 }));

    expect(screen.getByRole("button", { name: "削除" })).toBeDisabled();
    expect(
      screen.getByText("食べた記録がある店舗は削除できません"),
    ).toBeInTheDocument();
  });
});

describe("ShopEditModal long-press copy", () => {
  afterEach(() => {
    Reflect.deleteProperty(navigator, "clipboard");
    vi.restoreAllMocks();
  });

  it("copies the shop name when the modal title is long-pressed", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    await renderEditor(makeShop({ name: "麺屋 ロングプレス" }));

    const title = screen.getByText("麺屋 ロングプレス");
    fireEvent.pointerDown(title, {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
    });

    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith("麺屋 ロングプレス"),
    );
    expect(await screen.findByText("店名をコピーしました")).toBeInTheDocument();
  });

  it("does not copy the fallback label when the shop has no name", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    await renderEditor(makeShop({ name: "" }));

    const title = screen.getByText("(名称未設定)");
    expect(title).not.toHaveAttribute("title");
    fireEvent.pointerDown(title, {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
    });
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(writeText).not.toHaveBeenCalled();
  });
});

describe("ShopEditModal geocode", () => {
  it.each([
    [200, { candidates: [{ title: "規格外", lat: 95, lng: 0 }] }],
    [200, { candidates: [{ title: " ", lat: 89, lng: 10 }] }],
    [200, { candidates: [{ title: "先頭", lat: 0, lng: 0 }, null] }],
    [200, { candidates: [{ title: "古い", lat: "0", lng: 135 }] }],
    [200, { candidates: {} }],
    [206, { candidates: [{ title: "部分", lat: 5, lng: 10 }] }],
    [204, undefined],
  ] as const)(
    "keeps manual coordinates on invalid geocode %i %#",
    async (status, body) => {
      const { requests } = await renderEditor(
        makeShop({ address: "東京都渋谷区", lat: 35.65, lng: 139.69 }),
      );
      server.use(
        http.get("/api/v1/auth/geocode", () =>
          body === undefined
            ? new HttpResponse(null, { status })
            : HttpResponse.json(body, { status }),
        ),
      );

      await userEvent.click(
        screen.getByRole("button", { name: "住所から座標を取得" }),
      );
      expect(
        await screen.findByText(`HTTP ${status} · INVALID_RESPONSE`),
      ).toBeInTheDocument();
      expect(screen.queryByText(/^取得:/)).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "保存" }));
      await waitFor(() => expect(requests).toHaveLength(1));
      expect(requests[0]).toMatchObject({ lat: 35.65, lng: 139.69 });
    },
  );

  it("updates coordinates from GSI geocode and sends them on save", async () => {
    const { requests } = await renderEditor(
      makeShop({ address: "東京都渋谷区道玄坂1-1-1", lat: 35.65, lng: 139.69 }),
    );
    server.use(
      http.get("/api/v1/auth/geocode", () =>
        HttpResponse.json({
          candidates: [
            {
              title: "東京都渋谷区道玄坂一丁目1番1号",
              lat: 35.6581,
              lng: 139.7002,
            },
          ],
        }),
      ),
    );

    await userEvent.click(
      screen.getByRole("button", { name: "住所から座標を取得" }),
    );
    expect(
      await screen.findByText(/^取得:東京都渋谷区道玄坂一丁目1番1号\(/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", {
        name: "CSISシンプルジオコーディング実験を利用",
      }),
    ).toHaveAttribute("href", "https://geocode.csis.u-tokyo.ac.jp/");

    await userEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0].lat).toBe(35.6581);
    expect(requests[0].lng).toBe(139.7002);
  });

  it("keeps unchanged overlapping coordinates when editing other fields, and auto-shifts when geocoding onto another shop", async () => {
    const target = makeShop({
      name: "編集対象店",
      address: "東京都渋谷区道玄坂1-1-1",
      lat: 35.65,
      lng: 139.69,
    });
    const legacyOverlap = makeShop({
      name: "既存の同居店",
      lat: 35.65,
      lng: 139.69,
    });
    const geocodeNeighbor = makeShop({
      name: "移転先の隣店",
      lat: 35.6581,
      lng: 139.7002,
    });
    const { requests } = await renderEditor(target, {
      otherShops: [legacyOverlap, geocodeNeighbor],
    });
    server.use(
      http.get("/api/v1/auth/geocode", () =>
        HttpResponse.json({
          candidates: [
            {
              title: "東京都渋谷区道玄坂一丁目1番1号",
              lat: 35.6581,
              lng: 139.7002,
            },
          ],
        }),
      ),
    );

    // Editing name without touching coordinates keeps the original coordinates intact.
    await userEvent.type(screen.getByDisplayValue("編集対象店"), "2");
    await userEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0].lat).toBe(35.65);
    expect(requests[0].lng).toBe(139.69);

    // Geocoding onto another shop auto-shifts to >= 6 m away and shows the avoided shop name.
    await userEvent.click(
      screen.getByRole("button", { name: "住所から座標を取得" }),
    );
    expect(
      await screen.findByText(
        "｢移転先の隣店｣と重なるため、ピンを6mずらしました",
      ),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(
      distanceM(
        { lat: requests[1].lat, lng: requests[1].lng },
        geocodeNeighbor,
      ),
    ).toBeGreaterThanOrEqual(6);
  });

  const typedOnto = async (neighbor: Shop) => {
    const lat = screen.getByRole("spinbutton", { name: /緯度/ });
    const lng = screen.getByRole("spinbutton", { name: /経度/ });
    await userEvent.clear(lat);
    await userEvent.type(lat, String(neighbor.lat));
    await userEvent.click(lng);
    await userEvent.clear(lng);
    await userEvent.type(lng, String(neighbor.lng));
    return { lat, lng };
  };

  it("shifts hand-typed coordinates only once focus has left both inputs", async () => {
    const target = makeShop({ name: "編集対象店", lat: 35.65, lng: 139.69 });
    const neighbor = makeShop({ name: "隣の店", lat: 35.6581, lng: 139.7002 });
    await renderEditor(target, { otherShops: [neighbor] });

    const { lat, lng } = await typedOnto(neighbor);
    expect(lat).toHaveValue(neighbor.lat);
    expect(screen.queryByText(/ピンを6mずらしました/)).not.toBeInTheDocument();

    await userEvent.tab();

    expect(
      await screen.findByText("｢隣の店｣と重なるため、ピンを6mずらしました"),
    ).toBeInTheDocument();
    expect(
      distanceM(
        { lat: Number(lat.getAttribute("value")), lng: Number(lng.getAttribute("value")) },
        neighbor,
      ),
    ).toBeGreaterThanOrEqual(6);
  });

  it("shifts coordinates still overlapping at save and says so in a toast", async () => {
    const target = makeShop({ name: "編集対象店", lat: 35.65, lng: 139.69 });
    const neighbor = makeShop({ name: "隣の店", lat: 35.6581, lng: 139.7002 });
    const { requests } = await renderEditor(target, { otherShops: [neighbor] });
    const toast = vi.spyOn(toaster, "create");

    await typedOnto(neighbor);
    // fireEvent leaves focus in the input, as pressing Enter there does: no blur runs before the save.
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(
      distanceM({ lat: requests[0].lat, lng: requests[0].lng }, neighbor),
    ).toBeGreaterThanOrEqual(6);
    expect(toast).toHaveBeenCalledWith({
      type: "info",
      title: "｢隣の店｣と重なるため、ピンを6mずらしました",
    });
  });
});
