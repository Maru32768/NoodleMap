import { toaster } from "@/components/ui/toaster.tsx";
import { CurrentUserProvider } from "@/features/auth/use-current-user.ts";
import { ShopEditModal } from "@/features/shops/shop-edit-modal.tsx";
import type { components } from "@/generated/api.ts";
import { readyDialog } from "@/test/dialog.ts";
import { makeShop } from "@/test/fixtures.ts";
import { renderWithProviders } from "@/test/render.tsx";
import { server } from "@/test/server.ts";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

type MealRecord = components["schemas"]["MealRecord"];
type MealRecordInput = components["schemas"]["MealRecordInput"];

afterEach(() => {
  toaster.remove();
  vi.useRealTimers();
});

const shop = makeShop({
  name: "中華そば 青葉",
  eaten: true,
  mealRecordCount: 1,
});

const mealRecord: MealRecord = {
  id: "00000000-0000-4000-8000-0000000000b1",
  eatenOn: "2026-09-30",
  shops: [shop],
  menuItems: [{ name: "中華そば", isLimited: false, price: 950 }],
  totalPrice: 950,
  rate: 70,
  publicNote: "あっさり",
  privateNote: "次は大盛り",
  images: [],
};

function savedMeal(body: MealRecordInput, id: string = crypto.randomUUID()) {
  return HttpResponse.json({
    id,
    ...body,
    shops: body.shopIds.map((id) => ({ id, name: id })),
    menuItems: (body.menuItems ?? []).map((item) => ({
      ...item,
      isLimited: item.isLimited ?? false,
    })),
    images: [],
    venue: body.venueName
      ? { id: crypto.randomUUID(), name: body.venueName }
      : undefined,
  });
}

// Renders the edit modal on 食べた記録 and records the API traffic.
async function renderMealRecords({
  target = shop,
  mealRecords = [mealRecord],
  saveResponse = savedMeal,
  deleteResponse = () => new HttpResponse(null, { status: 204 }),
  representativeResponse = () => new HttpResponse(null, { status: 204 }),
}: {
  target?: typeof shop;
  mealRecords?: MealRecord[];
  saveResponse?: (
    body: MealRecordInput,
    id?: string,
  ) => Response | Promise<Response>;
  deleteResponse?: () => Response;
  representativeResponse?: () => Response | Promise<Response>;
} = {}) {
  const posted: MealRecordInput[] = [];
  const put: MealRecordInput[] = [];
  const deleted: string[] = [];
  const fetched = { mealRecords: 0, shops: 0 };
  let representativeMealRecordId = target.representativeMealRecordId;
  let rate = target.rate;
  const shopSaves: unknown[] = [];
  const representatives: components["schemas"]["SetRepresentativeMealRecordRequest"][] =
    [];
  const rates: components["schemas"]["SetShopRateRequest"][] = [];
  // Swappable so a test can fail a later refetch.
  let mealRecordsResponse = () => HttpResponse.json({ mealRecords });
  server.use(
    http.get("/api/v1/venues", () => HttpResponse.json({ venues: [] })),
    http.get("/api/v1/shops", () => {
      fetched.shops++;
      return HttpResponse.json({
        shops: [{ ...target, representativeMealRecordId, rate }],
      });
    }),
    http.get("/api/v1/tags", () => HttpResponse.json({ tags: [] })),
    http.get(`/api/v1/shops/${target.id}/meal-records`, () => {
      fetched.mealRecords++;
      return mealRecordsResponse();
    }),
    http.post("/api/v1/auth/meal-records", async ({ request }) => {
      const body = (await request.json()) as MealRecordInput;
      posted.push(body);
      if (body.rateShopIds?.includes(target.id)) {
        rate = body.rate;
      }
      return saveResponse(body);
    }),
    http.put(
      "/api/v1/auth/meal-records/:mealRecordId",
      async ({ request, params }) => {
        const body = (await request.json()) as MealRecordInput;
        put.push(body);
        return saveResponse(body, String(params.mealRecordId));
      },
    ),
    http.put(`/api/v1/auth/shops/${target.id}`, async ({ request }) => {
      shopSaves.push(await request.json());
      return HttpResponse.json({ ...target, representativeMealRecordId, rate });
    }),
    http.delete("/api/v1/auth/meal-records/:mealRecordId", ({ params }) => {
      deleted.push(params.mealRecordId as string);
      return deleteResponse();
    }),
    http.put(`/api/v1/auth/shops/${target.id}/rate`, async ({ request }) => {
      rates.push(
        (await request.json()) as components["schemas"]["SetShopRateRequest"],
      );
      return new HttpResponse(null, { status: 204 });
    }),
    http.put(
      `/api/v1/auth/shops/${target.id}/representative-meal-record`,
      async ({ request }) => {
        const body =
          (await request.json()) as components["schemas"]["SetRepresentativeMealRecordRequest"];
        representatives.push(body);
        const response = await representativeResponse();
        if (response.ok) {
          representativeMealRecordId = body.mealRecordId;
        }
        return response;
      },
    ),
  );
  const onClose = vi.fn();
  const onDeleted = vi.fn();
  renderWithProviders(
    <CurrentUserProvider
      value={{ type: "admin", id: "admin", email: "admin@example.test" }}
    >
      <ShopEditModal
        shop={target}
        open
        initialTab="mealRecord"
        onClose={onClose}
        onDeleted={onDeleted}
      />
    </CurrentUserProvider>,
  );
  await readyDialog(await screen.findByRole("dialog"));
  return {
    onDeleted,
    representatives,
    rates,
    posted,
    put,
    deleted,
    fetched,
    onClose,
    shopSaves,
    failMealRecordsRefetch: () => {
      mealRecordsResponse = () =>
        HttpResponse.json({ type: "internal_error" }, { status: 500 });
    },
  };
}

const form = () => screen.getByRole("group", { name: /食べた記録/ });
const save = () =>
  userEvent.click(
    within(form()).getByRole("button", { name: "食べた記録を保存" }),
  );

describe("MealRecordEditor", () => {
  it("selects an older record as representative and resets to automatic selection through the API", async () => {
    const limited = {
      ...mealRecord,
      id: crypto.randomUUID(),
      menuItems: [{ name: "限定そば", isLimited: true }],
    };
    const { representatives, fetched } = await renderMealRecords({
      mealRecords: [limited, mealRecord],
    });
    const list = await screen.findByRole("list", { name: "食べた記録" });
    const regular = within(list)
      .getAllByRole("listitem")
      .find((entry) => entry.textContent?.includes("中華そば"))!;
    const select = within(regular).getByRole("button", { name: "代表にする" });
    await waitFor(() => expect(select).toBeEnabled());
    const reads = fetched.shops;
    await userEvent.click(select);
    expect(await within(regular).findByText("代表に選択中")).toBeVisible();
    expect(representatives).toEqual([{ mealRecordId: mealRecord.id }]);
    expect(fetched.shops).toBeGreaterThan(reads);
    await userEvent.click(
      screen.getByRole("button", { name: "自動選択に戻す" }),
    );
    await waitFor(() =>
      expect(screen.queryByText("代表に選択中")).not.toBeInTheDocument(),
    );
    expect(representatives).toEqual([{ mealRecordId: mealRecord.id }, {}]);
  });

  it.each([200, 202, 206])(
    "keeps the representative on an unconfirmed HTTP %i reset",
    async (status) => {
      const { representatives } = await renderMealRecords({
        target: { ...shop, representativeMealRecordId: mealRecord.id },
        representativeResponse: () => HttpResponse.json({}, { status }),
      });
      await userEvent.click(
        await screen.findByRole("button", { name: "自動選択に戻す" }),
      );

      expect(
        await screen.findByText(`HTTP ${status} · INVALID_RESPONSE`),
      ).toBeVisible();
      expect(screen.getByText("代表に選択中")).toBeVisible();
      expect(representatives).toEqual([{}]);
      expect(
        screen.queryByText("代表写真を自動選択に戻しました"),
      ).not.toBeInTheDocument();
    },
  );

  it("retains the representative selection when the API rejects a reset", async () => {
    await renderMealRecords({
      target: { ...shop, representativeMealRecordId: mealRecord.id },
      representativeResponse: () =>
        HttpResponse.json({ type: "not_found" }, { status: 404 }),
    });
    const reset = await screen.findByRole("button", { name: "自動選択に戻す" });
    await userEvent.click(reset);
    expect(
      await screen.findByText("代表の食べた記録を変更できませんでした"),
    ).toBeVisible();
    expect(screen.getByText("代表に選択中")).toBeVisible();
  });

  it("lists the shop's meal records with both notes", async () => {
    await renderMealRecords();

    const list = await screen.findByRole("list", { name: "食べた記録" });
    const entry = within(list).getByRole("listitem");
    expect(entry).toHaveTextContent("2026/9/30");
    expect(entry).toHaveTextContent("¥950");
    expect(within(entry).getByText("メモ（公開）")).toBeInTheDocument();
    expect(within(entry).getByText("次は大盛り")).toBeInTheDocument();
  });

  it("records a meal record dated today in Japan and refetches the meal records and shops", async () => {
    // 2026-10-22 16:00 UTC is already 10/23 in Japan.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-22T16:00:00Z"));
    const { posted, fetched } = await renderMealRecords();
    await screen.findByRole("list", { name: "食べた記録" });
    const before = { ...fetched };

    await userEvent.click(
      screen.getByRole("button", { name: "食べた記録を追加" }),
    );
    expect(within(form()).getByLabelText("食べた日")).toHaveValue("2026-10-23");
    await userEvent.type(
      within(form()).getByRole("textbox", { name: "メニュー名" }),
      "限定煮干し",
    );
    await userEvent.click(within(form()).getByRole("checkbox"));
    await userEvent.type(
      within(form()).getByRole("spinbutton", { name: "価格" }),
      "1200",
    );
    await userEvent.type(
      within(form()).getByRole("spinbutton", { name: "お気に入り度" }),
      "85",
    );
    await save();

    expect(
      await screen.findByText("食べた記録を保存しました"),
    ).toBeInTheDocument();
    expect(posted).toEqual([
      {
        eatenOn: "2026-10-23",
        shopIds: [shop.id],
        menuItems: [{ name: "限定煮干し", isLimited: true, price: 1200 }],
        rate: 85,
      },
    ]);
    await waitFor(() => {
      expect(fetched.mealRecords).toBeGreaterThan(before.mealRecords);
      expect(fetched.shops).toBeGreaterThan(before.shops);
    });
    expect(screen.queryByRole("group", { name: /食べた記録/ })).toBeNull();
  });

  it("rates the shop from a plain record of it unless unticked", async () => {
    const { posted } = await renderMealRecords({ mealRecords: [] });
    const reflect = () =>
      within(form()).getByRole("checkbox", {
        name: "店舗のお気に入り度にも反映",
      });

    await userEvent.click(
      await screen.findByRole("button", { name: "食べた記録を追加" }),
    );
    await userEvent.type(
      within(form()).getByRole("spinbutton", { name: "お気に入り度" }),
      "90",
    );
    expect(reflect()).toBeChecked();
    await save();
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({ rate: 90, rateShopIds: [shop.id] });

    await userEvent.click(
      await screen.findByRole("button", { name: "食べた記録を追加" }),
    );
    await userEvent.type(
      within(form()).getByRole("spinbutton", { name: "お気に入り度" }),
      "60",
    );
    await userEvent.click(reflect());
    await save();
    await waitFor(() => expect(posted).toHaveLength(2));
    expect(posted[1].rateShopIds).toBeUndefined();
  });

  it("keeps rating the shop from the record whose rate it has", async () => {
    const { put } = await renderMealRecords({
      target: { ...shop, rate: mealRecord.rate },
    });

    await userEvent.click(
      await screen.findByRole("button", { name: "食べた記録を編集" }),
    );
    const rate = within(form()).getByRole("spinbutton", {
      name: "お気に入り度",
    });
    await userEvent.clear(rate);
    await userEvent.type(rate, "75");
    await save();

    await waitFor(() => expect(put).toHaveLength(1));
    expect(put[0]).toMatchObject({ rate: 75, rateShopIds: [shop.id] });
  });

  it("omits a cleared date and a blank rate (日付不明, 未設定)", async () => {
    const { posted } = await renderMealRecords({ mealRecords: [] });

    await userEvent.click(
      await screen.findByRole("button", { name: "食べた記録を追加" }),
    );
    await userEvent.clear(within(form()).getByLabelText("食べた日"));
    await save();

    await waitFor(() => expect(posted).toHaveLength(1));
    // The empty menu row is dropped too.
    expect(posted[0]).toEqual({ shopIds: [shop.id] });
  });

  it("shows server field errors under their inputs and keeps the form open", async () => {
    await renderMealRecords({
      saveResponse: () =>
        HttpResponse.json(
          {
            type: "invalid_request",
            fieldErrors: [
              { field: "rate", type: "out_of_range" },
              { field: "eatenOn", type: "out_of_range" },
            ],
          },
          { status: 400 },
        ),
    });

    await userEvent.click(
      await screen.findByRole("button", { name: "食べた記録を追加" }),
    );
    await userEvent.type(
      within(form()).getByRole("spinbutton", { name: "お気に入り度" }),
      "85",
    );
    await save();

    const rate = await within(form()).findByRole("spinbutton", {
      name: "お気に入り度",
      description: "0〜100の範囲で入力してください",
    });
    expect(rate).toHaveAttribute("aria-invalid", "true");
    expect(
      within(form()).getByText("明日以前の日付を入力してください"),
    ).toBeInTheDocument();
    expect(screen.queryByText("食べた記録を保存しました")).toBeNull();

    // Editing a field clears only its own error.
    await userEvent.clear(rate);
    expect(rate).not.toHaveAttribute("aria-invalid");
    expect(
      within(form()).getByText("明日以前の日付を入力してください"),
    ).toBeInTheDocument();
  });

  it("toasts an error that belongs to no field", async () => {
    await renderMealRecords({
      saveResponse: () =>
        HttpResponse.json({ type: "internal_error" }, { status: 500 }),
    });

    await userEvent.click(
      await screen.findByRole("button", { name: "食べた記録を追加" }),
    );
    await save();

    expect(
      await screen.findByText("食べた記録を保存できませんでした"),
    ).toBeInTheDocument();
    expect(form()).toBeInTheDocument();
  });

  it("edits a meal record starting from its values", async () => {
    const { put } = await renderMealRecords();

    await userEvent.click(
      await screen.findByRole("button", { name: "食べた記録を編集" }),
    );
    const notes = within(form()).getByRole("textbox", {
      name: "メモ（自分用）",
    });
    expect(notes).toHaveValue("次は大盛り");
    await userEvent.clear(notes);
    await save();

    await waitFor(() => expect(put).toHaveLength(1));
    expect(put[0]).toEqual({
      eatenOn: "2026-09-30",
      shopIds: [shop.id],
      menuItems: [{ name: "中華そば", isLimited: false, price: 950 }],
      rate: 70,
      publicNote: "あっさり",
    });
  });

  it("records several menu items in the order arranged, dropping blank rows", async () => {
    const { posted } = await renderMealRecords({ mealRecords: [] });

    await userEvent.click(
      await screen.findByRole("button", { name: "食べた記録を追加" }),
    );
    const row = (n: number) =>
      within(form()).getByRole("group", { name: `メニュー ${n}` });
    const addRow = () =>
      userEvent.click(
        within(form()).getByRole("button", { name: "＋ メニューを追加" }),
      );

    await userEvent.type(
      within(row(1)).getByRole("textbox", { name: "メニュー名" }),
      "替え玉",
    );
    await userEvent.type(
      within(row(1)).getByRole("spinbutton", { name: "価格" }),
      "150",
    );
    await addRow();
    await userEvent.type(
      within(row(2)).getByRole("textbox", { name: "メニュー名" }),
      "限定煮干しそば",
    );
    await userEvent.click(
      within(row(2)).getByRole("checkbox", { name: "限定" }),
    );
    await userEvent.type(
      within(row(2)).getByRole("spinbutton", { name: "価格" }),
      "1200",
    );
    await addRow();
    await userEvent.type(
      within(row(3)).getByRole("textbox", { name: "メニュー名" }),
      "味玉",
    );
    await addRow();
    expect(within(form()).getByText("¥1,350")).toBeInTheDocument();

    // The noodles first; the extra 味玉 row goes, the blank last row is dropped.
    await userEvent.click(within(row(2)).getByRole("button", { name: "上へ" }));
    await userEvent.click(
      within(row(3)).getByRole("button", { name: "メニューを削除" }),
    );
    await save();

    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0].menuItems).toEqual([
      { name: "限定煮干しそば", isLimited: true, price: 1200 },
      { name: "替え玉", isLimited: false, price: 150 },
    ]);
  });

  it("blocks saving a menu price without a name", async () => {
    const { posted } = await renderMealRecords({ mealRecords: [] });

    await userEvent.click(
      await screen.findByRole("button", { name: "食べた記録を追加" }),
    );
    await userEvent.type(
      within(form()).getByRole("spinbutton", { name: "価格" }),
      "900",
    );
    await save();

    const name = await within(form()).findByRole("textbox", {
      name: "メニュー名",
      description: "メニュー名を入力してください",
    });
    expect(name).toHaveAttribute("aria-invalid", "true");
    expect(posted).toHaveLength(0);

    // Typing the name clears its error.
    await userEvent.type(name, "つけ麺");
    expect(name).not.toHaveAttribute("aria-invalid");
  });

  it("blocks saving a 限定 menu item without a name", async () => {
    const { posted } = await renderMealRecords({ mealRecords: [] });

    await userEvent.click(
      await screen.findByRole("button", { name: "食べた記録を追加" }),
    );
    await userEvent.click(
      within(form()).getByRole("checkbox", { name: "限定" }),
    );
    await save();

    expect(
      await within(form()).findByRole("textbox", {
        name: "メニュー名",
        description: "メニュー名を入力してください",
      }),
    ).toHaveAttribute("aria-invalid", "true");
    expect(posted).toHaveLength(0);
  });

  it("does not count adding and removing a blank menu row as unsaved", async () => {
    const { onClose } = await renderMealRecords();

    await userEvent.click(
      await screen.findByRole("button", { name: "食べた記録を編集" }),
    );
    await userEvent.click(
      within(form()).getByRole("button", { name: "＋ メニューを追加" }),
    );
    await userEvent.click(
      within(
        within(form()).getByRole("group", { name: "メニュー 2" }),
      ).getByRole("button", { name: "メニューを削除" }),
    );
    // A blank row left behind is no change either.
    await userEvent.click(
      within(form()).getByRole("button", { name: "＋ メニューを追加" }),
    );
    await userEvent.keyboard("{Escape}");

    expect(onClose).toHaveBeenCalled();
    expect(
      screen.queryByText("保存していない入力があります。破棄しますか？"),
    ).toBeNull();
  });

  it("names the menu item a server error is about, and tells too many items apart", async () => {
    let fieldErrors = [
      {
        field: "menuItems",
        type: "out_of_range",
        message: "menuItems[1].price",
      },
    ];
    await renderMealRecords({
      mealRecords: [],
      saveResponse: () =>
        HttpResponse.json(
          { type: "invalid_request", fieldErrors },
          { status: 400 },
        ),
    });

    await userEvent.click(
      await screen.findByRole("button", { name: "食べた記録を追加" }),
    );
    await userEvent.type(
      within(form()).getByRole("textbox", { name: "メニュー名" }),
      "つけ麺",
    );
    await save();
    expect(
      await within(form()).findByText(
        "メニュー 2 の価格は0〜10,000,000の範囲で入力してください",
      ),
    ).toBeInTheDocument();

    fieldErrors = [
      {
        field: "menuItems",
        type: "out_of_range",
        message: "at most 10 menu items",
      },
    ];
    await save();
    expect(
      await within(form()).findByText("メニューは10品まで記録できます"),
    ).toBeInTheDocument();
  });

  it("allows at most 10 menu items", async () => {
    await renderMealRecords({ mealRecords: [] });

    await userEvent.click(
      await screen.findByRole("button", { name: "食べた記録を追加" }),
    );
    const add = within(form()).getByRole("button", {
      name: "＋ メニューを追加",
    });
    for (let i = 1; i < 10; i++) {
      await userEvent.click(add);
    }
    expect(
      within(form()).getAllByRole("textbox", { name: "メニュー名" }),
    ).toHaveLength(10);
    expect(add).toBeDisabled();
  });

  it("shows a server error on the menu items under the list", async () => {
    await renderMealRecords({
      mealRecords: [],
      saveResponse: () =>
        HttpResponse.json(
          {
            type: "invalid_request",
            fieldErrors: [
              {
                field: "menuItems",
                type: "too_long",
                message: "menuItems[0].name",
              },
            ],
          },
          { status: 400 },
        ),
    });

    await userEvent.click(
      await screen.findByRole("button", { name: "食べた記録を追加" }),
    );
    await userEvent.type(
      within(form()).getByRole("textbox", { name: "メニュー名" }),
      "つけ麺",
    );
    await save();

    expect(
      await within(form()).findByText(
        "メニュー 1 のメニュー名は200文字以内で入力してください",
      ),
    ).toBeInTheDocument();
  });

  it("deletes a meal record after confirmation", async () => {
    const { deleted } = await renderMealRecords();

    await userEvent.click(
      await screen.findByRole("button", { name: "食べた記録を削除" }),
    );
    const message = await screen.findByText(
      "2026/9/30の食べた記録を削除しますか？紐づいているすべての店舗からこの記録が削除されます。この操作は取り消せません。",
    );
    await userEvent.click(
      within(await readyDialog(message)).getByRole("button", { name: "削除" }),
    );

    expect(
      await screen.findByText("食べた記録を削除しました"),
    ).toBeInTheDocument();
    expect(deleted).toEqual([mealRecord.id]);
  });

  it("blocks a non-integer or out-of-range price before saving", async () => {
    const { posted } = await renderMealRecords({ mealRecords: [] });

    await userEvent.click(
      await screen.findByRole("button", { name: "食べた記録を追加" }),
    );
    const price = within(form()).getByRole("spinbutton", { name: "価格" });
    await userEvent.type(price, "1.5");
    await save();
    expect(
      await within(form()).findByRole("spinbutton", {
        name: "価格",
        description: "価格は整数で入力してください",
      }),
    ).toHaveAttribute("aria-invalid", "true");

    await userEvent.clear(price);
    await userEvent.type(price, "20000000");
    await save();
    expect(
      await within(form()).findByText(
        "価格は0〜10,000,000の範囲で入力してください",
      ),
    ).toBeInTheDocument();
    expect(posted).toHaveLength(0);
  });

  it("closes the form and says so when the edited meal record was deleted elsewhere", async () => {
    await renderMealRecords({
      saveResponse: () =>
        HttpResponse.json({ type: "not_found" }, { status: 404 }),
    });

    await userEvent.click(
      await screen.findByRole("button", { name: "食べた記録を編集" }),
    );
    await save();

    expect(
      await screen.findByText("この食べた記録はすでに削除されています"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: /食べた記録/ })).toBeNull();
  });

  it("says so when the meal record to delete was already deleted", async () => {
    await renderMealRecords({
      deleteResponse: () =>
        HttpResponse.json({ type: "not_found" }, { status: 404 }),
    });

    await userEvent.click(
      await screen.findByRole("button", { name: "食べた記録を削除" }),
    );
    const message = await screen.findByText(/の食べた記録を削除しますか/);
    await userEvent.click(
      within(await readyDialog(message)).getByRole("button", { name: "削除" }),
    );

    expect(
      await screen.findByText("この食べた記録はすでに削除されています"),
    ).toBeInTheDocument();
    expect(screen.queryByText("食べた記録を削除しました")).toBeNull();
  });

  it("keeps showing the cached meal records when a refetch fails", async () => {
    const { failMealRecordsRefetch } = await renderMealRecords();
    await screen.findByRole("list", { name: "食べた記録" });
    failMealRecordsRefetch();

    await userEvent.click(
      screen.getByRole("button", { name: "食べた記録を編集" }),
    );
    await save();

    expect(
      await screen.findByText(
        "食べた記録を更新できませんでした。表示は前回の内容です",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "食べた記録" })).toHaveTextContent(
      "中華そば",
    );
    expect(screen.getByRole("button", { name: "再試行" })).toBeInTheDocument();
  });

  it("asks before closing with an unsaved meal record draft", async () => {
    const { onClose } = await renderMealRecords();

    await userEvent.click(
      await screen.findByRole("button", { name: "食べた記録を追加" }),
    );
    await userEvent.type(
      within(form()).getByRole("textbox", { name: "メニュー名" }),
      "つけ麺",
    );
    await userEvent.keyboard("{Escape}");

    await readyDialog(
      await screen.findByText("保存していない入力があります。破棄しますか？"),
    );
    expect(onClose).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "入力に戻る" }));
    expect(
      within(form()).getByRole("textbox", { name: "メニュー名" }),
    ).toHaveValue("つけ麺");

    await userEvent.keyboard("{Escape}");
    const discard = await screen.findByRole("button", { name: "破棄する" });
    await readyDialog(discard);
    await userEvent.click(discard);
    expect(onClose).toHaveBeenCalled();
  });

  it("closes the modal when adding finds the shop deleted elsewhere", async () => {
    const { onClose, onDeleted } = await renderMealRecords({
      saveResponse: () =>
        HttpResponse.json({ type: "not_found" }, { status: 404 }),
    });

    await userEvent.click(
      await screen.findByRole("button", { name: "食べた記録を追加" }),
    );
    await save();

    expect(
      await screen.findByText("この店舗はすでに削除されています"),
    ).toBeInTheDocument();
    expect(onDeleted).toHaveBeenCalledWith(shop.id);
    expect(onClose).toHaveBeenCalled();
    expect(
      screen.queryByText("この食べた記録はすでに削除されています"),
    ).toBeNull();
  });

  it("blocks saving a number the browser could not parse", async () => {
    const { posted } = await renderMealRecords({ mealRecords: [] });

    await userEvent.click(
      await screen.findByRole("button", { name: "食べた記録を追加" }),
    );
    // jsdom cannot hold unparsable text in a number input; fake what a browser reports.
    const price = within(form()).getByRole("spinbutton", { name: "価格" });
    Object.defineProperty(price, "validity", { value: { badInput: true } });
    await save();

    expect(
      await within(form()).findByText("価格は整数で入力してください"),
    ).toBeInTheDocument();
    expect(posted).toHaveLength(0);
  });

  it("locks closing the modal while a meal record save is in flight", async () => {
    let respond!: () => void;
    const responded = new Promise<void>((resolve) => (respond = resolve));
    const { onClose, posted } = await renderMealRecords({
      saveResponse: async (body) => {
        await responded;
        return savedMeal(body);
      },
    });

    await userEvent.click(
      await screen.findByRole("button", { name: "食べた記録を追加" }),
    );
    await save();
    await waitFor(() => expect(posted).toHaveLength(1));

    await userEvent.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();

    respond();
    await screen.findByText("食べた記録を保存しました");
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalled();
  });

  it("shows only 閉じる in the footer on 食べた記録, and neither tabs nor footer over a form", async () => {
    const { onClose } = await renderMealRecords();

    const close = await screen.findByRole("button", { name: "閉じる" });
    expect(screen.queryByRole("button", { name: "保存" })).toBeNull();
    expect(screen.queryByRole("button", { name: "削除" })).toBeNull();
    expect(screen.queryByRole("button", { name: "キャンセル" })).toBeNull();

    await userEvent.click(
      screen.getByRole("button", { name: "食べた記録を追加" }),
    );
    expect(
      screen.getByRole("heading", { name: "食べた記録を追加" }),
    ).toBeInTheDocument();
    expect(close).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "店舗情報" })).toBeNull();
    // The form's own action row is all that is left.
    expect(screen.getAllByRole("button", { name: "キャンセル" })).toHaveLength(
      1,
    );

    await userEvent.click(
      within(form()).getByRole("button", { name: "キャンセル" }),
    );
    expect(
      await screen.findByRole("button", { name: "店舗情報" }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "閉じる" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("does not overwrite a rate a record reflected while the modal was open", async () => {
    const { rates, shopSaves } = await renderMealRecords({
      target: { ...shop, rate: 40 },
      mealRecords: [],
    });

    await userEvent.click(
      await screen.findByRole("button", { name: "食べた記録を追加" }),
    );
    await userEvent.type(
      within(form()).getByRole("spinbutton", { name: "お気に入り度" }),
      "90",
    );
    await save();
    await screen.findByText("食べた記録を保存しました");

    await userEvent.click(screen.getByRole("button", { name: "店舗情報" }));
    expect(
      screen.getByRole("spinbutton", { name: "店舗のお気に入り度" }),
    ).toHaveValue(90);
    await userEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(shopSaves).toHaveLength(1));
    expect(await screen.findByText("保存しました")).toBeInTheDocument();
    expect(rates).toEqual([]);
  });

  it("asks when closing from 食べた記録 would lose edited shop info, and 入力に戻る returns to it", async () => {
    const { onClose } = await renderMealRecords();
    await userEvent.click(
      await screen.findByRole("button", { name: "店舗情報" }),
    );
    await userEvent.type(screen.getByDisplayValue(shop.name), "本店");
    await userEvent.click(screen.getByRole("button", { name: "食べた記録" }));

    await userEvent.click(
      await screen.findByRole("button", { name: "閉じる" }),
    );
    await readyDialog(
      await screen.findByText("保存していない入力があります。破棄しますか？"),
    );
    expect(onClose).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "入力に戻る" }));
    expect(
      await screen.findByDisplayValue(`${shop.name}本店`),
    ).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});
