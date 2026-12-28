import { toaster } from "@/components/ui/toaster.tsx";
import { MealRecordDraft } from "@/features/meal-records/api/use-meal-record-drafts.ts";
import { MealRecord } from "@/features/meal-records/api/use-meal-records.ts";
import { MealRecordForm } from "@/features/meal-records/meal-record-form.tsx";
import { makeShop } from "@/test/fixtures.ts";
import { renderWithProviders } from "@/test/render.tsx";
import { server } from "@/test/server.ts";
import { apiOk } from "@/utils/request.ts";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  toaster.remove();
});

describe("record associations", () => {
  it("preserves every existing shop and venue when suggestions cannot load", async () => {
    const a = makeShop({ name: "A" });
    const b = makeShop({ name: "B" });
    const mealRecord: MealRecord = {
      id: crypto.randomUUID(),
      shops: [a, b],
      venue: { id: crypto.randomUUID(), name: "ラーメンWalkerキッチン" },
      menuItems: [],
      images: [],
    };
    server.use(
      http.get("/api/v1/shops", () =>
        HttpResponse.json({ type: "internal_error" }, { status: 500 }),
      ),
      http.get("/api/v1/venues", () =>
        HttpResponse.json({ type: "internal_error" }, { status: 500 }),
      ),
    );
    const save = vi.fn(async () => apiOk(mealRecord));
    renderWithProviders(
      <MealRecordForm
        scope={{ kind: "shop", shopId: a.id }}
        mealRecord={mealRecord}
        onSave={save}
        onSaved={() => {}}
        onCancel={() => {}}
      />,
    );
    await screen.findByText(/店舗一覧を読み込めませんでした/);
    await screen.findByText(/出店先の候補を読み込めませんでした/);
    expect(screen.getByLabelText("提供した店舗")).toBeDisabled();
    await userEvent.type(
      screen.getByRole("textbox", { name: "メモ（公開）" }),
      "残す",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "食べた記録を保存" }),
    );
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        shopIds: [a.id, b.id],
        venueName: mealRecord.venue?.name,
        publicNote: "残す",
      }),
      undefined,
    );
  });

  it("allows removing the preselected shop", async () => {
    const a = makeShop({ name: "A" });
    const b = makeShop({ name: "B" });
    server.use(
      http.get("/api/v1/shops", () => HttpResponse.json({ shops: [a, b] })),
      http.get("/api/v1/venues", () => HttpResponse.json({ venues: [] })),
      http.get("/api/v1/shops/:id/meal-records", () =>
        HttpResponse.json({ mealRecords: [] }),
      ),
    );
    const save = vi.fn(async () => null);
    renderWithProviders(
      <MealRecordForm
        scope={{ kind: "shop", shopId: a.id }}
        onSave={save}
        onSaved={() => {}}
        onCancel={() => {}}
      />,
    );
    const select = screen.getByLabelText("提供した店舗");
    await waitFor(() => expect(select).toBeEnabled());
    await userEvent.type(select, "B");
    await userEvent.click(screen.getByRole("option", { name: "B" }));
    await userEvent.click(screen.getByRole("button", { name: "Remove A" }));
    await userEvent.click(
      screen.getByRole("button", { name: "食べた記録を保存" }),
    );
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ shopIds: [b.id] }),
      undefined,
    );
  });

  it("saves a record without shops only when it names a venue", async () => {
    const a = makeShop({ name: "A" });
    server.use(
      http.get("/api/v1/shops", () => HttpResponse.json({ shops: [a] })),
      http.get("/api/v1/venues", () => HttpResponse.json({ venues: [] })),
      http.get("/api/v1/shops/:id/meal-records", () =>
        HttpResponse.json({ mealRecords: [] }),
      ),
    );
    const save = vi.fn(async () => null);
    renderWithProviders(
      <MealRecordForm
        scope={{ kind: "shop", shopId: a.id }}
        onSave={save}
        onSaved={() => {}}
        onCancel={() => {}}
      />,
    );
    const select = screen.getByLabelText("提供した店舗");
    await waitFor(() => expect(select).toBeEnabled());
    await userEvent.click(screen.getByRole("button", { name: "Remove A" }));
    const saveButton = screen.getByRole("button", { name: "食べた記録を保存" });
    await userEvent.click(saveButton);
    expect(save).not.toHaveBeenCalled();
    expect(await screen.findByText("入力してください")).toBeInTheDocument();
    await userEvent.type(
      screen.getByLabelText("催事・出店先"),
      "日本ご当地ラーメン総選挙",
    );
    await userEvent.click(saveButton);
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        shopIds: [],
        venueName: "日本ご当地ラーメン総選挙",
      }),
      undefined,
    );
  });

  it("suggests past menus from the selected shops and surfaces their past venues first", async () => {
    const user = userEvent.setup();
    const a = makeShop({ name: "青葉", mealRecordCount: 2 });
    const b = makeShop({ name: "蔦", mealRecordCount: 1 });
    const venueId = crypto.randomUUID();
    const sharedCollab: MealRecord = {
      id: crypto.randomUUID(),
      eatenOn: "2026-05-01",
      shops: [a, b],
      venue: { id: venueId, name: "ラーメンWalkerキッチン" },
      menuItems: [{ name: "コラボ限定そば", isLimited: true, price: 1500 }],
      images: [],
    };
    const aRecord: MealRecord = {
      id: crypto.randomUUID(),
      eatenOn: "2026-06-01",
      shops: [a],
      menuItems: [
        { name: "特製中華そば", isLimited: false, price: 1200 },
        { name: "味玉", isLimited: false, price: 150 },
      ],
      images: [],
    };
    const bRecord: MealRecord = {
      id: crypto.randomUUID(),
      eatenOn: "2026-04-01",
      shops: [b],
      menuItems: [{ name: "醤油Soba", isLimited: false, price: 1300 }],
      images: [],
    };
    server.use(
      http.get("/api/v1/shops", () => HttpResponse.json({ shops: [a, b] })),
      http.get("/api/v1/venues", () =>
        HttpResponse.json({
          venues: [
            { id: crypto.randomUUID(), name: "新宿地下ラーメン" },
            { id: venueId, name: "ラーメンWalkerキッチン" },
          ],
        }),
      ),
      http.get(`/api/v1/shops/${a.id}/meal-records`, () =>
        HttpResponse.json({ mealRecords: [aRecord, sharedCollab] }),
      ),
      http.get(`/api/v1/shops/${b.id}/meal-records`, () =>
        HttpResponse.json({ mealRecords: [sharedCollab, bRecord] }),
      ),
    );
    const save = vi.fn(async () => null);
    renderWithProviders(
      <MealRecordForm
        scope={{ kind: "shop", shopId: a.id }}
        onSave={save}
        onSaved={() => {}}
        onCancel={() => {}}
      />,
    );

    const tray = await screen.findByRole("group", {
      name: "過去のメニュー候補",
    });
    await user.click(
      within(tray).getByRole("button", { name: /特製中華そば/ }),
    );
    await user.click(within(tray).getByRole("button", { name: /味玉/ }));

    // Adding a second shop merges its past menus too.
    const select = screen.getByLabelText("提供した店舗");
    await waitFor(() => expect(select).toBeEnabled());
    await user.type(select, "蔦");
    await user.click(screen.getByRole("option", { name: "蔦" }));
    expect(
      await within(tray).findByRole("button", { name: /醤油Soba/ }),
    ).toBeInTheDocument();

    // Tapping 候補 surfaces the shop's past venue first and selects it in one tap.
    await user.click(screen.getByRole("button", { name: "候補" }));
    const listbox = screen.getByRole("listbox", {
      name: "催事・出店先の候補",
    });
    const options = within(listbox).getAllByRole("option");
    expect(options[0]).toHaveTextContent("ラーメンWalkerキッチン");
    await user.click(options[0]);

    await user.click(screen.getByRole("button", { name: "食べた記録を保存" }));
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        shopIds: [a.id, b.id],
        venueName: "ラーメンWalkerキッチン",
        menuItems: [
          { name: "特製中華そば", isLimited: false, price: 1200 },
          { name: "味玉", isLimited: false, price: 150 },
        ],
      }),
      undefined,
    );
  });

  it("marks the form dirty when toggling 店舗のお気に入り度への反映", async () => {
    const a = makeShop({ name: "A", rate: 80 });
    const mealRecord: MealRecord = {
      id: crypto.randomUUID(),
      eatenOn: "2026-06-01",
      shops: [a],
      rate: 80,
      menuItems: [],
      images: [],
    };
    server.use(
      http.get("/api/v1/shops", () => HttpResponse.json({ shops: [a] })),
      http.get("/api/v1/venues", () => HttpResponse.json({ venues: [] })),
      http.get(`/api/v1/shops/${a.id}/meal-records`, () =>
        HttpResponse.json({ mealRecords: [mealRecord] }),
      ),
    );
    const onDirtyChange = vi.fn();
    renderWithProviders(
      <MealRecordForm
        scope={{ kind: "shop", shopId: a.id }}
        mealRecord={mealRecord}
        onSave={vi.fn(async () => null)}
        onSaved={() => {}}
        onCancel={() => {}}
        onDirtyChange={onDirtyChange}
      />,
    );

    const checkbox = await screen.findByRole("checkbox", {
      name: "店舗のお気に入り度にも反映",
    });
    await waitFor(() => expect(checkbox).toBeChecked());
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);

    await userEvent.click(checkbox);
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);

    await userEvent.click(checkbox);
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
  });

  it("ignores checkbox toggle order when computing dirty for collaborating shops", async () => {
    const a = makeShop({ name: "甲", rate: 80 });
    const b = makeShop({ name: "乙", rate: 80 });
    const mealRecord: MealRecord = {
      id: crypto.randomUUID(),
      eatenOn: "2026-06-01",
      shops: [a, b],
      rate: 80,
      menuItems: [],
      images: [],
    };
    server.use(
      http.get("/api/v1/shops", () => HttpResponse.json({ shops: [a, b] })),
      http.get("/api/v1/venues", () => HttpResponse.json({ venues: [] })),
      http.get("/api/v1/shops/:id/meal-records", () =>
        HttpResponse.json({ mealRecords: [mealRecord] }),
      ),
    );
    const onDirtyChange = vi.fn();
    renderWithProviders(
      <MealRecordForm
        scope={{ kind: "shop", shopId: a.id }}
        mealRecord={mealRecord}
        onSave={vi.fn(async () => null)}
        onSaved={() => {}}
        onCancel={() => {}}
        onDirtyChange={onDirtyChange}
      />,
    );

    const boxA = await screen.findByRole("checkbox", {
      name: "甲のお気に入り度にも反映",
    });
    const boxB = await screen.findByRole("checkbox", {
      name: "乙のお気に入り度にも反映",
    });
    await waitFor(() => {
      expect(boxA).toBeChecked();
      expect(boxB).toBeChecked();
    });
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);

    await userEvent.click(boxA);
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);

    await userEvent.click(boxA);
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
  });

  it("retries with the same rateShopIds after a partial image failure", async () => {
    const a = makeShop({ name: "甲", rate: 80 });
    const img = {
      id: crypto.randomUUID(),
      url: "https://img.example/1.jpg",
      width: 100,
      height: 100,
    };
    const withRate: MealRecord = {
      id: crypto.randomUUID(),
      eatenOn: "2026-06-01",
      shops: [a],
      rate: 80,
      menuItems: [],
      images: [img],
    };
    server.use(
      http.get("/api/v1/shops", () => HttpResponse.json({ shops: [a] })),
      http.get("/api/v1/venues", () => HttpResponse.json({ venues: [] })),
      http.get(`/api/v1/shops/${a.id}/meal-records`, () =>
        HttpResponse.json({ mealRecords: [withRate] }),
      ),
      http.delete(`/api/v1/auth/meal-record-images/${img.id}`, () =>
        HttpResponse.json({ type: "internal_error" }, { status: 500 }),
      ),
    );
    const saveWithRate = vi.fn(async () => apiOk(withRate));
    const onSaved = vi.fn();
    renderWithProviders(
      <MealRecordForm
        scope={{ kind: "shop", shopId: a.id }}
        mealRecord={withRate}
        onSave={saveWithRate}
        onSaved={onSaved}
        onCancel={() => {}}
      />,
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "画像 1 を削除" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "食べた記録を保存" }),
    );
    expect(
      await screen.findByText("画像の一部を保存できませんでした"),
    ).toBeInTheDocument();
    server.use(
      http.delete(
        `/api/v1/auth/meal-record-images/${img.id}`,
        () => new HttpResponse(null, { status: 204 }),
      ),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "食べた記録を保存" }),
    );
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith("publish"));
    expect(saveWithRate).toHaveBeenLastCalledWith(
      expect.objectContaining({ rateShopIds: [a.id] }),
      withRate.id,
    );
  });

  it("keeps rate auto-selection when the first photo upload fails before a rate is set", async () => {
    const a = makeShop({ name: "甲", rate: 80 });
    server.use(
      http.get("/api/v1/shops", () => HttpResponse.json({ shops: [a] })),
      http.get("/api/v1/venues", () => HttpResponse.json({ venues: [] })),
    );

    const createdBlank: MealRecord = {
      id: crypto.randomUUID(),
      eatenOn: "2026-06-01",
      shops: [a],
      menuItems: [],
      images: [],
    };
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = () => "blob:preview-1";
    URL.revokeObjectURL = () => {};
    try {
      server.use(
        http.get(`/api/v1/shops/${a.id}/meal-records`, () =>
          HttpResponse.json({ mealRecords: [] }),
        ),
        http.post(`/api/v1/auth/meal-records/${createdBlank.id}/images`, () =>
          HttpResponse.json({ type: "internal_error" }, { status: 500 }),
        ),
      );
      const saveBlank = vi.fn(async () => apiOk(createdBlank));
      renderWithProviders(
        <MealRecordForm
          scope={{ kind: "shop", shopId: a.id }}
          onSave={saveBlank}
          onSaved={() => {}}
          onCancel={() => {}}
        />,
      );
      const fileInput = screen.getByLabelText("追加する画像ファイル");
      await userEvent.upload(
        fileInput,
        new File([new Uint8Array([0xff, 0xd8, 0xff])], "a.jpg", {
          type: "image/jpeg",
        }),
      );
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "食べた記録を保存" }),
        ).toBeEnabled(),
      );
      await userEvent.click(
        screen.getByRole("button", { name: "食べた記録を保存" }),
      );
      expect(
        await screen.findByText("画像の一部を保存できませんでした"),
      ).toBeInTheDocument();
      await userEvent.type(screen.getByLabelText("お気に入り度"), "90");
      expect(
        screen.getByRole("checkbox", { name: "店舗のお気に入り度にも反映" }),
      ).toBeChecked();
    } finally {
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    }
  });

  it("saves a shop-less draft and reports mode=draft via onSaved", async () => {
    const a = makeShop({ name: "甲" });
    const savedDraft: MealRecordDraft = {
      id: "draft-1",
      eatenOn: "2026-06-02",
      shops: [],
      rateShopIds: [],
      menuItems: [],
      images: [],
      privateNote: "あとで書く",
    };
    server.use(
      http.get("/api/v1/shops", () => HttpResponse.json({ shops: [a] })),
      http.get("/api/v1/venues", () => HttpResponse.json({ venues: [] })),
    );
    const onSaveDraft = vi.fn(async () => apiOk(savedDraft));
    const onSaved = vi.fn();
    renderWithProviders(
      <MealRecordForm
        scope={{ kind: "all" }}
        onSave={vi.fn(async () =>
          apiOk({ id: "unused", shops: [], menuItems: [], images: [] }),
        )}
        onSaveDraft={onSaveDraft}
        onSaved={onSaved}
        onCancel={() => {}}
      />,
    );
    await userEvent.type(
      screen.getByRole("textbox", { name: "メモ（自分用）" }),
      "あとで書く",
    );
    await userEvent.click(screen.getByRole("button", { name: "下書き保存" }));
    await waitFor(() => expect(onSaveDraft).toHaveBeenCalledTimes(1));
    expect(onSaveDraft).toHaveBeenCalledWith(
      expect.objectContaining({
        shopIds: [],
        privateNote: "あとで書く",
      }),
      undefined,
    );
    expect(onSaved).toHaveBeenCalledWith("draft");
  });

  it("saves and publishes an existing draft in order, auto-syncing rate to its shop", async () => {
    const a = makeShop({ name: "甲", rate: undefined });
    const draft: MealRecordDraft = {
      id: "draft-2",
      eatenOn: "2026-06-03",
      shops: [a],
      rate: 90,
      rateShopIds: [a.id],
      menuItems: [{ name: "醤油らぁ麺", isLimited: false, price: 1100 }],
      images: [],
    };
    const published: MealRecord = {
      id: crypto.randomUUID(),
      eatenOn: "2026-06-03",
      shops: [a],
      rate: 90,
      menuItems: [{ name: "醤油らぁ麺", isLimited: false, price: 1100 }],
      images: [],
    };
    server.use(
      http.get("/api/v1/shops", () => HttpResponse.json({ shops: [a] })),
      http.get("/api/v1/venues", () => HttpResponse.json({ venues: [] })),
      http.get(`/api/v1/shops/${a.id}/meal-records`, () =>
        HttpResponse.json({ mealRecords: [] }),
      ),
    );
    const callOrder: string[] = [];
    const onSaveDraft = vi.fn(async () => {
      callOrder.push("saveDraft");
      return apiOk(draft);
    });
    const onPublishDraft = vi.fn(async () => {
      callOrder.push("publishDraft");
      return apiOk(published);
    });
    const onSaved = vi.fn();
    renderWithProviders(
      <MealRecordForm
        scope={{ kind: "all" }}
        draftRecord={draft}
        onSave={vi.fn(async () => apiOk(published))}
        onSaveDraft={onSaveDraft}
        onPublishDraft={onPublishDraft}
        onSaved={onSaved}
        onCancel={() => {}}
      />,
    );
    expect(
      screen.getByRole("checkbox", { name: "店舗のお気に入り度にも反映" }),
    ).toBeChecked();
    await userEvent.click(screen.getByRole("button", { name: "公開する" }));
    await waitFor(() => expect(onPublishDraft).toHaveBeenCalledTimes(1));
    expect(callOrder).toEqual(["saveDraft", "publishDraft"]);
    expect(onSaveDraft).toHaveBeenCalledWith(
      expect.objectContaining({
        shopIds: [a.id],
        rate: 90,
        rateShopIds: [a.id],
      }),
      draft.id,
    );
    expect(onPublishDraft).toHaveBeenCalledWith(draft.id);
    expect(onSaved).toHaveBeenCalledWith("publish");
  });

  it("filters shops by reading (nameKana), normalized kana/width, and multi-token queries", async () => {
    const user = userEvent.setup();
    const hechikan = makeShop({
      id: "00000000-0000-4000-8000-00000000a111",
      name: "丿貫 福富町本店",
      nameKana: "へちかん ふくとみちょうほんてん",
    });
    const itto = makeShop({
      id: "00000000-0000-4000-8000-00000000b222",
      name: "麺屋 一燈",
      nameKana: "めんや いっとう",
    });
    const totonoe = makeShop({
      id: "00000000-0000-4000-8000-00000000c333",
      name: "ramen club トトノエ",
      nameKana: undefined,
    });
    server.use(
      http.get("/api/v1/shops", () =>
        HttpResponse.json({ shops: [hechikan, itto, totonoe] }),
      ),
      http.get("/api/v1/venues", () => HttpResponse.json({ venues: [] })),
      http.get("/api/v1/shops/:id/meal-records", () =>
        HttpResponse.json({ mealRecords: [] }),
      ),
    );
    const save = vi.fn(async () => null);
    renderWithProviders(
      <MealRecordForm
        scope={{ kind: "all" }}
        onSave={save}
        onSaved={() => {}}
        onCancel={() => {}}
      />,
    );

    const select = screen.getByLabelText("提供した店舗");
    await waitFor(() => expect(select).toBeEnabled());

    // Hiragana reading matches kanji shop name.
    await user.type(select, "へちかん");
    expect(
      screen.getByRole("option", { name: hechikan.name }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("option", { name: itto.name }),
    ).not.toBeInTheDocument();

    // Katakana and half-width kana normalize to hiragana when matching reading.
    await user.clear(select);
    await user.type(select, "ｲｯﾄｳ");
    expect(screen.getByRole("option", { name: itto.name })).toBeInTheDocument();
    expect(
      screen.queryByRole("option", { name: hechikan.name }),
    ).not.toBeInTheDocument();

    // Multi-token query with full-width space matches across name and reading.
    await user.clear(select);
    await user.type(select, "めんや\u3000一燈");
    expect(screen.getByRole("option", { name: itto.name })).toBeInTheDocument();

    // A single token does not span name and reading boundaries.
    await user.clear(select);
    await user.type(select, "燈め");
    expect(screen.getByText("該当する店舗がありません")).toBeInTheDocument();

    // Full-width ASCII and katakana/hiragana normalize on shop names without nameKana.
    await user.clear(select);
    await user.type(select, "\uFF32\uFF21\uFF2D\uFF25\uFF2E ととのえ");
    expect(
      screen.getByRole("option", { name: totonoe.name }),
    ).toBeInTheDocument();

    // Missing nameKana does not match "undefined", and shop UUID is not matched.
    await user.clear(select);
    await user.type(select, "undefined");
    expect(screen.getByText("該当する店舗がありません")).toBeInTheDocument();
    await user.clear(select);
    await user.type(select, hechikan.id);
    expect(screen.getByText("該当する店舗がありません")).toBeInTheDocument();

    // Selecting a shop found via its reading saves that shop's id.
    await user.clear(select);
    await user.type(select, "ヘチカン");
    await user.click(screen.getByRole("option", { name: hechikan.name }));
    await user.click(screen.getByRole("button", { name: "食べた記録を保存" }));
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ shopIds: [hechikan.id] }),
      undefined,
    );
  });

  it("keeps reading lookup for shops preloaded from an existing meal record", async () => {
    const user = userEvent.setup();
    const itto = makeShop({
      id: "00000000-0000-4000-8000-00000000d444",
      name: "麺屋 一燈",
      nameKana: "めんや いっとう",
    });
    const mealRecord: MealRecord = {
      id: "00000000-0000-4000-8000-00000000e555",
      eatenOn: "2026-06-01",
      // API MealRecordShop carries only id and name; reading comes from /api/v1/shops.
      shops: [{ id: itto.id, name: itto.name }],
      menuItems: [],
      images: [],
    };
    server.use(
      http.get("/api/v1/shops", () => HttpResponse.json({ shops: [itto] })),
      http.get("/api/v1/venues", () => HttpResponse.json({ venues: [] })),
      http.get(`/api/v1/shops/${itto.id}/meal-records`, () =>
        HttpResponse.json({ mealRecords: [mealRecord] }),
      ),
    );
    renderWithProviders(
      <MealRecordForm
        scope={{ kind: "all" }}
        mealRecord={mealRecord}
        onSave={vi.fn(async () => null)}
        onSaved={() => {}}
        onCancel={() => {}}
      />,
    );

    const select = screen.getByLabelText("提供した店舗");
    await waitFor(() => expect(select).toBeEnabled());
    await user.click(
      screen.getByRole("button", { name: `Remove ${itto.name}` }),
    );
    await user.type(select, "いっとう");
    expect(screen.getByRole("option", { name: itto.name })).toBeInTheDocument();
  });

  it("ignores Latin accents without conflating Japanese dakuten or handakuten", async () => {
    const user = userEvent.setup();
    const laden = makeShop({
      id: "00000000-0000-4000-8000-00000000f666",
      name: "Zweiter Läden",
      nameKana: undefined,
    });
    const kuche = makeShop({
      id: "00000000-0000-4000-8000-00000000a777",
      name: "KÜCHE",
      nameKana: undefined,
    });
    const dakuten = makeShop({
      id: "00000000-0000-4000-8000-00000000b888",
      name: "麺屋 雅",
      nameKana: "がっつりぱんゔ",
    });
    server.use(
      http.get("/api/v1/shops", () =>
        HttpResponse.json({ shops: [laden, kuche, dakuten] }),
      ),
      http.get("/api/v1/venues", () => HttpResponse.json({ venues: [] })),
      http.get("/api/v1/shops/:id/meal-records", () =>
        HttpResponse.json({ mealRecords: [] }),
      ),
    );
    renderWithProviders(
      <MealRecordForm
        scope={{ kind: "all" }}
        onSave={vi.fn(async () => null)}
        onSaved={() => {}}
        onCancel={() => {}}
      />,
    );

    const select = screen.getByLabelText("提供した店舗");
    await waitFor(() => expect(select).toBeEnabled());

    await user.type(select, "laden");
    expect(
      screen.getByRole("option", { name: laden.name }),
    ).toBeInTheDocument();

    await user.clear(select);
    await user.type(select, "kuche");
    expect(
      screen.getByRole("option", { name: kuche.name }),
    ).toBeInTheDocument();

    await user.clear(select);
    await user.type(select, "küche");
    expect(
      screen.getByRole("option", { name: kuche.name }),
    ).toBeInTheDocument();

    await user.clear(select);
    await user.type(select, "かっつり");
    expect(
      screen.queryByRole("option", { name: dakuten.name }),
    ).not.toBeInTheDocument();

    await user.clear(select);
    await user.type(select, "はん");
    expect(
      screen.queryByRole("option", { name: dakuten.name }),
    ).not.toBeInTheDocument();

    await user.clear(select);
    await user.type(select, "う");
    expect(
      screen.queryByRole("option", { name: dakuten.name }),
    ).not.toBeInTheDocument();

    await user.clear(select);
    await user.type(select, "がっつり");
    expect(
      screen.getByRole("option", { name: dakuten.name }),
    ).toBeInTheDocument();
  });
});
