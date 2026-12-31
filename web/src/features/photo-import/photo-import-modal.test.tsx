import { PhotoImportModal } from "@/features/photo-import/photo-import-modal.tsx";
import { Shop, useShops } from "@/features/shops/api/use-shops.ts";
import type { components } from "@/generated/api.ts";
import { ExifSpec, withExif } from "@/test/exif-jpeg.ts";
import { makeShop } from "@/test/fixtures.ts";
import { fakeMealRecordServer } from "@/test/meal-record-server.ts";
import { renderWithProviders } from "@/test/render.tsx";
import { server } from "@/test/server.ts";
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import { VirtuosoMockContext } from "react-virtuoso";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Alone in its block, so its photos auto-pick it.
const ALONE = makeShop({ name: "麺屋 ひとり", lat: 35.7, lng: 139.7 });
// Two shops about 11 m apart: their photos always need the admin.
const NEIGHBOR_A = makeShop({ name: "中華そば 甲", lat: 35.68, lng: 139.76 });
const NEIGHBOR_B = makeShop({ name: "らーめん 乙", lat: 35.6801, lng: 139.76 });
const SHOPS = [ALONE, NEIGHBOR_A, NEIGHBOR_B];

const BARE_JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
const photo = (name: string, at: string, lat: number, lng: number) =>
  new File(
    [
      withExif(BARE_JPEG, {
        dateTimeOriginal: at,
        offsetTimeOriginal: "+09:00",
        gps: { lat, lng },
      } satisfies ExifSpec),
    ],
    name,
    { type: "image/jpeg" },
  );

const PHOTOS = [
  photo("alone-1.jpg", "2023:04:01 12:00:00", 35.7, 139.7),
  photo("alone-2.jpg", "2023:04:01 12:05:00", 35.7, 139.7),
  photo("neighbors.jpg", "2023:04:02 19:00:00", 35.68, 139.76),
  photo("far.jpg", "2023:04:03 09:00:00", 35.6, 139.6),
];

function renderModal() {
  const onClose = vi.fn();
  const onShopsChanged = vi.fn();
  renderWithProviders(
    <VirtuosoMockContext.Provider
      value={{ viewportHeight: 2000, itemHeight: 200 }}
    >
      <PhotoImportModal
        shops={SHOPS}
        open
        onClose={onClose}
        onShopsChanged={onShopsChanged}
      />
    </VirtuosoMockContext.Provider>,
  );
  return { onClose, onShopsChanged };
}

// Stands in for GooglePlaceFinder, whose WebGL map cannot render in jsdom: offers one place id where it was opened.
function StubPlaceFinder({
  onSelect,
  near,
}: {
  onSelect: (placeId: string) => void;
  near?: { lat: number; lng: number };
}) {
  return (
    <button
      type="button"
      disabled={!near}
      onClick={() => onSelect("new-place")}
    >
      {near?.lat.toFixed(4)},{near?.lng.toFixed(4)} の店を選ぶ
    </button>
  );
}

// Like the admin page: shops come from useShops, whose list a saved shop joins.
function LiveShopsModal() {
  const { shops } = useShops();
  return shops ? (
    <PhotoImportModal
      shops={shops}
      open
      onClose={() => {}}
      onShopsChanged={() => {}}
      PlaceFinder={StubPlaceFinder}
    />
  ) : null;
}

async function selectPhotos(user: ReturnType<typeof userEvent.setup>) {
  await user.upload(await screen.findByLabelText("写真を選ぶ"), PHOTOS);
  await screen.findByText(/件の記録を作成/);
}

describe("PhotoImportModal", () => {
  // jsdom has no object URLs; thumbnails need one per photo.
  beforeEach(() => {
    URL.createObjectURL = () => "blob:thumbnail";
    URL.revokeObjectURL = () => {};
  });
  afterEach(() => {
    // Unmount first: a thumbnail still loading would otherwise reach Node's
    // own createObjectURL, which rejects jsdom's File.
    cleanup();
    Reflect.deleteProperty(URL, "createObjectURL");
    Reflect.deleteProperty(URL, "revokeObjectURL");
  });

  it("asks about a photo between two shops, then imports what was decided", async () => {
    const user = userEvent.setup();
    const fake = fakeMealRecordServer();
    const { onClose, onShopsChanged } = renderModal();

    await selectPhotos(user);

    expect(
      screen.getByText(
        "1 件の記録を作成 / 0 件の日付不明ログに日付を付ける / 0 件に画像を追加 / 0 件は取り込み済み / 要確認 1 件は取り込まれません",
      ),
    ).toBeInTheDocument();
    const candidates = await screen.findByRole("radiogroup", {
      name: "店舗の候補",
    });
    expect(
      within(candidates)
        .getAllByRole("radio")
        .map((r) => r.textContent),
    ).toEqual(["中華そば 甲 0m", "らーめん 乙 11m"]);

    await user.click(
      within(candidates).getByRole("radio", { name: /中華そば 甲/ }),
    );
    await screen.findByText(/^2 件の記録を作成/);
    await user.click(screen.getByRole("button", { name: "取り込む" }));

    await screen.findByText("取り込みが完了しました");
    // The admin's pick runs first; the far photo never becomes a mealRecord.
    expect(fake.log).toEqual([
      "create 2023-04-02",
      "image 1",
      "create 2023-04-01",
      "image 1",
      "image 2",
    ]);
    expect(fake.mealRecordsOf(NEIGHBOR_A.id)).toHaveLength(1);
    expect(fake.mealRecordsOf(ALONE.id)).toHaveLength(1);

    // The finished screen still holds the review, so Esc keeps it open.
    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();
    await user.click(
      screen.getByRole("button", { name: "ダイアログを閉じる" }),
    );
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onShopsChanged).toHaveBeenCalledTimes(1);
  });

  it("stays open on Esc during the review and closes from its × button", async () => {
    const user = userEvent.setup();
    fakeMealRecordServer();
    const { onClose } = renderModal();
    await selectPhotos(user);
    await screen.findByRole("button", { name: "取り込む" });

    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();
    await user.click(
      screen.getByRole("button", { name: "ダイアログを閉じる" }),
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("moves a photo of a meal record still to be made", async () => {
    // A URL per file, so the thumbnails tell which photo sits where.
    URL.createObjectURL = (file) => `blob:${(file as File).name}`;
    const user = userEvent.setup();
    fakeMealRecordServer();
    renderModal();
    await selectPhotos(user);
    await user.click(screen.getByRole("radio", { name: /取り込み予定/ }));
    const row = await screen.findByRole("group", { name: /^2023-04-01 / });
    const order = () =>
      // alt="" leaves the thumbnails out of the accessibility tree.
      [...row.querySelectorAll("img")].map((img) => img.getAttribute("src"));
    await waitFor(() =>
      expect(order()).toEqual(["blob:alone-1.jpg", "blob:alone-2.jpg"]),
    );
    expect(
      within(row).getByRole("button", { name: "写真1を前に移動" }),
    ).toBeDisabled();

    await user.click(
      within(row).getByRole("button", { name: "写真1を後ろに移動" }),
    );

    await waitFor(() =>
      expect(order()).toEqual(["blob:alone-2.jpg", "blob:alone-1.jpg"]),
    );
  });

  it("creates a meal record with the details written for it", async () => {
    const user = userEvent.setup();
    const fake = fakeMealRecordServer();
    server.use(
      http.get("/api/v1/venues", () => HttpResponse.json({ venues: [] })),
    );
    renderModal();
    await selectPhotos(user);
    await user.click(screen.getByRole("radio", { name: /取り込み予定/ }));

    const row = await screen.findByRole("group", { name: /^2023-04-01 / });
    await user.click(within(row).getByRole("button", { name: "記録の内容" }));
    const form = await screen.findByRole("group", {
      name: "取り込む食べた記録の内容",
    });
    expect(
      within(form).queryByRole("combobox", { name: "提供した店舗" }),
    ).not.toBeInTheDocument();
    expect(within(form).queryByLabelText("食べた日")).not.toBeInTheDocument();
    await user.type(within(form).getByLabelText("お気に入り度"), "80");
    await user.type(within(form).getByLabelText("メモ（公開）"), "濃厚");
    await user.click(
      within(form).getByRole("button", { name: "この内容にする" }),
    );
    expect(row).toHaveTextContent("お気に入り度 80 / メモあり");

    await user.click(screen.getByRole("button", { name: "取り込む" }));
    await screen.findByText("取り込みが完了しました");
    expect(fake.mealRecordsOf(ALONE.id)).toMatchObject([
      { eatenOn: "2023-04-01", rate: 80, publicNote: "濃厚" },
    ]);
  });

  it("asks for each filename photo's shop and imports the filename date once for the same shop", async () => {
    const user = userEvent.setup();
    const fake = fakeMealRecordServer();
    renderModal();
    const files = ["first_2019-08-03.JPG", "second_2019-08-03.JPG"].map(
      (name) => new File([BARE_JPEG], name, { type: "image/jpeg" }),
    );
    await user.upload(await screen.findByLabelText("写真を選ぶ"), files);
    await screen.findByText(/要確認 2 件/);
    const rows = await screen.findAllByRole("group", { name: /^2019-08-03 / });
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row).not.toHaveTextContent("00:00");
      expect(row).toHaveTextContent("ファイル名から補完");
      expect(row).toHaveTextContent("要確認");
      expect(within(row).queryByRole("radiogroup")).not.toBeInTheDocument();
      await user.click(within(row).getByRole("button", { name: "店舗を検索" }));
      await user.type(
        within(row).getByRole("textbox", { name: "店舗を検索" }),
        "ひとり",
      );
      await user.click(
        within(row).getByRole("button", { name: /麺屋 ひとり/ }),
      );
    }
    await screen.findByText(/^1 件の記録を作成/);
    await user.click(screen.getByRole("button", { name: "取り込む" }));
    await screen.findByText("取り込みが完了しました");
    expect(fake.log).toEqual(["create 2019-08-03", "image 1", "image 2"]);
    expect(fake.mealRecordsOf(ALONE.id)).toEqual([
      expect.objectContaining({
        eatenOn: "2019-08-03",
        images: expect.any(Array),
      }),
    ]);
    expect(fake.mealRecordsOf(ALONE.id)[0].images).toHaveLength(2);
  });

  it("starts from photos pasted into the dialog", async () => {
    fakeMealRecordServer();
    renderModal();
    await screen.findByLabelText("写真を選ぶ");

    fireEvent.paste(document, { clipboardData: { files: PHOTOS } });

    await screen.findByText(/^1 件の記録を作成/);
  });

  it("adds dropped photos of another shop, keeping what the admin chose and ignoring a photo dropped twice", async () => {
    const user = userEvent.setup();
    const fake = fakeMealRecordServer();
    renderModal();
    await selectPhotos(user);
    // The shop candidates render after the summary.
    await user.click(await screen.findByRole("radio", { name: /中華そば 甲/ }));
    const summary = await screen.findByText(/^2 件の記録を作成/);

    fireEvent.drop(summary, {
      dataTransfer: {
        types: ["Files"],
        files: [
          PHOTOS[0],
          photo("alone-later.jpg", "2023:04:05 12:00:00", 35.7, 139.7),
        ],
      },
    });

    await screen.findByText(/^3 件の記録を作成/);
    await user.click(screen.getByRole("button", { name: "取り込む" }));
    await screen.findByText("取り込みが完了しました");
    expect(fake.log).toEqual([
      "create 2023-04-02",
      "image 1",
      "create 2023-04-01",
      "image 1",
      "image 2",
      "create 2023-04-05",
      "image 1",
    ]);
  });

  it("shows a photo far from every shop as skipped and leaves a photo out when excluded", async () => {
    const user = userEvent.setup();
    const fake = fakeMealRecordServer();
    renderModal();
    await selectPhotos(user);

    await user.click(screen.getByRole("radio", { name: "スキップ (1)" }));
    expect(screen.getAllByRole("group", { name: /2023-04-03/ })).toHaveLength(
      1,
    );

    await user.click(screen.getByRole("radio", { name: /取り込み予定/ }));
    const alone = screen.getByRole("group", { name: /2023-04-01/ });
    await user.click(
      within(alone).getByRole("button", { name: "写真2を取り込む" }),
    );
    expect(
      within(alone).getByRole("button", { name: "写真2を取り込む" }),
    ).toHaveAttribute("aria-pressed", "false");
    await user.click(screen.getByRole("button", { name: "取り込む" }));

    await screen.findByText("取り込みが完了しました");
    expect(fake.log).toEqual(["create 2023-04-01", "image 1"]);
  });

  it("keeps a pasted venue intact and requires a correction above 100 code points", async () => {
    const user = userEvent.setup();
    fakeMealRecordServer();
    renderModal();
    await selectPhotos(user);
    await user.click(screen.getByRole("radio", { name: "スキップ (1)" }));
    const far = within(screen.getByRole("group", { name: /2023-04-03/ }));
    await user.click(
      far.getByRole("button", { name: "店舗なし（催事・出店先）" }),
    );
    const venue = far.getByRole("combobox", { name: "催事・出店先" });
    const pick = far.getByRole("button", { name: "この出店先にする" });
    const name = "場".repeat(99) + "🍜";
    await user.click(venue);
    await user.paste(name + "余");
    expect(venue).toHaveValue(name + "余");
    expect(venue).toHaveAccessibleDescription("100文字以内で入力してください");
    expect(pick).toBeDisabled();
    await user.clear(venue);
    await user.paste("\u001c \u001f");
    expect(pick).toBeDisabled();
    await user.clear(venue);
    await user.paste(` \u001c${name}\u001f\u3000`);
    expect(pick).toBeEnabled();
    await user.click(pick);
    await user.click(
      await screen.findByRole("radio", { name: /取り込み予定 \(2\)/ }),
    );
    expect(screen.getByRole("group", { name: /2023-04-03/ })).toHaveTextContent(
      `店舗なし · ${name}`,
    );
  });

  it("imports a photo far from every shop as a meal record without a shop at the venue the admin names", async () => {
    const user = userEvent.setup();
    const fake = fakeMealRecordServer();
    renderModal();
    await selectPhotos(user);

    await user.click(screen.getByRole("radio", { name: "スキップ (1)" }));
    const far = screen.getByRole("group", { name: /2023-04-03/ });
    await user.click(
      within(far).getByRole("button", { name: "店舗なし（催事・出店先）" }),
    );
    await user.type(
      within(far).getByRole("combobox", { name: "催事・出店先" }),
      " 日本ご当地ラーメン総選挙 ",
    );
    await user.click(
      within(far).getByRole("button", { name: "この出店先にする" }),
    );

    await user.click(
      await screen.findByRole("radio", { name: /取り込み予定 \(2\)/ }),
    );
    const booth = screen.getByRole("group", { name: /2023-04-03/ });
    expect(booth).toHaveTextContent("店舗なし · 日本ご当地ラーメン総選挙");
    await user.click(within(booth).getByRole("button", { name: "記録の内容" }));
    const form = await screen.findByRole("group", {
      name: "取り込む食べた記録の内容",
    });
    expect(within(form).getByLabelText("催事・出店先")).toHaveAttribute(
      "readonly",
    );
    await user.type(
      within(form).getByLabelText("メモ（公開）"),
      "酒田ラーメン",
    );
    await user.click(
      within(form).getByRole("button", { name: "この内容にする" }),
    );
    await user.click(screen.getByRole("button", { name: "取り込む" }));

    await screen.findByText("取り込みが完了しました");
    expect(fake.mealRecordsOf("venue:日本ご当地ラーメン総選挙")).toMatchObject([
      {
        shops: [],
        venue: { name: "日本ご当地ラーメン総選挙" },
        eatenOn: "2023-04-03",
        publicNote: "酒田ラーメン",
        images: [{}],
      },
    ]);
  });

  it("shows the venue's meal record of that day as already imported", async () => {
    const user = userEvent.setup();
    const venue = {
      id: "00000000-0000-4000-8000-0000000000ff",
      name: "大つけ麺博",
    };
    const imageId = crypto.randomUUID();
    const fake = fakeMealRecordServer({
      "venue:大つけ麺博": [
        {
          id: "00000000-0000-4000-8000-0000000000fe",
          eatenOn: "2023-04-03",
          shops: [],
          venue,
          menuItems: [],
          images: [
            {
              id: imageId,
              url: "https://img.example/1.jpg",
              width: 1,
              height: 1,
            },
          ],
        },
      ],
    });
    renderModal();
    await selectPhotos(user);

    await user.click(screen.getByRole("radio", { name: "スキップ (1)" }));
    const far = screen.getByRole("group", { name: /2023-04-03/ });
    await user.click(
      within(far).getByRole("button", { name: "店舗なし（催事・出店先）" }),
    );
    await user.type(
      within(far).getByRole("combobox", { name: "催事・出店先" }),
      "大つけ麺博",
    );
    await user.click(
      within(far).getByRole("button", { name: "この出店先にする" }),
    );

    await user.click(
      await screen.findByRole("radio", { name: /取り込み済み \(1\)/ }),
    );
    await user.click(screen.getByRole("button", { name: "取り込む" }));
    await screen.findByText("取り込みが完了しました");
    expect(fake.log).not.toContain("create 2023-04-03");
    expect(fake.mealRecordsOf("venue:大つけ麺博")).toMatchObject([
      { images: [{ id: imageId }] },
    ]);
  });

  it("adds the shop of a photo far from every shop, at the photo's position, and imports to it", async () => {
    const user = userEvent.setup();
    const fake = fakeMealRecordServer();
    const added: components["schemas"]["AddShopRequest"][] = [];
    const created: Shop[] = [];
    server.use(
      http.get("/api/v1/shops", () => HttpResponse.json({ shops: SHOPS })),
      http.get("/api/v1/tags", () => HttpResponse.json({ tags: [] })),
      http.post("/api/v1/auth/shops", async ({ request }) => {
        const body = (await request.json()) as (typeof added)[number];
        added.push(body);
        const shop = makeShop({
          name: body.name,
          lat: body.lat,
          lng: body.lng,
          eaten: false,
        });
        created.push(shop);
        return HttpResponse.json(shop);
      }),
    );
    renderWithProviders(
      <VirtuosoMockContext.Provider
        value={{ viewportHeight: 2000, itemHeight: 200 }}
      >
        <LiveShopsModal />
      </VirtuosoMockContext.Provider>,
    );
    await selectPhotos(user);

    await user.click(screen.getByRole("radio", { name: "スキップ (1)" }));
    const far = screen.getByRole("group", { name: /2023-04-03/ });
    await user.click(
      within(far).getByRole("button", { name: "この場所の店を追加" }),
    );

    // The dialogs have no accessible name; the add form is the one under its title.
    const addDialog = (await screen.findByText("新しい店舗を追加")).closest(
      "[role=dialog]",
    ) as HTMLElement;
    await user.click(
      within(addDialog).getByRole("button", {
        name: "35.6000,139.6000 の店を選ぶ",
      }),
    );
    const nameInput = within(addDialog).getByText("店名").nextElementSibling;
    if (!(nameInput instanceof HTMLInputElement)) {
      throw new Error("no name input");
    }
    await user.type(nameInput, "麺処 しんき");
    await user.click(
      within(addDialog).getByRole("radio", { name: "ラーメン" }),
    );
    await user.click(within(addDialog).getByRole("button", { name: "追加" }));

    await waitFor(() =>
      expect(screen.queryByText("新しい店舗を追加")).toBeNull(),
    );
    expect(added).toMatchObject([
      {
        name: "麺処 しんき",
        googlePlaceId: "new-place",
        // EXIF stores GPS as rationals, so the photo's position comes back within a hair.
        lat: expect.closeTo(35.6, 6),
        lng: expect.closeTo(139.6, 6),
      },
    ]);
    await screen.findByText(/^2 件の記録を作成/);
    await user.click(screen.getByRole("button", { name: "取り込む" }));

    await screen.findByText("取り込みが完了しました");
    expect(fake.mealRecordsOf(created[0].id)).toMatchObject([
      { eatenOn: "2023-04-03" },
    ]);
  });

  it("reads the records of a shop picked by search, so its record of that day is added to without new details", async () => {
    const user = userEvent.setup();
    fakeMealRecordServer({
      [ALONE.id]: [
        {
          id: "00000000-0000-4000-8000-0000000000fd",
          eatenOn: "2019-08-03",
          shops: [{ id: ALONE.id, name: ALONE.name }],
          menuItems: [],
          images: [],
        },
      ],
    });
    renderModal();
    await user.upload(await screen.findByLabelText("写真を選ぶ"), [
      new File([BARE_JPEG], "first_2019-08-03.JPG", { type: "image/jpeg" }),
    ]);
    const row = await screen.findByRole("group", { name: /^2019-08-03 / });
    await user.click(within(row).getByRole("button", { name: "店舗を検索" }));
    await user.type(
      within(row).getByRole("textbox", { name: "店舗を検索" }),
      "ひとり",
    );
    await user.click(within(row).getByRole("button", { name: /麺屋 ひとり/ }));

    await screen.findByText(/^0 件の記録を作成 .* 1 件に画像を追加/);
    await user.click(screen.getByRole("radio", { name: /取り込み予定/ }));
    const picked = await screen.findByRole("group", { name: /^2019-08-03 / });
    expect(picked).toHaveTextContent("既存の記録 (画像0枚)");
    expect(
      within(picked).queryByRole("button", { name: "記録の内容" }),
    ).toBeNull();
  });

  it("keeps 記録の内容 open on Esc once written, and an unticked お気に入り度 reflection when opened again", async () => {
    const user = userEvent.setup();
    fakeMealRecordServer();
    server.use(
      http.get("/api/v1/venues", () => HttpResponse.json({ venues: [] })),
    );
    renderModal();
    await selectPhotos(user);
    await user.click(screen.getByRole("radio", { name: /取り込み予定/ }));
    const row = await screen.findByRole("group", { name: /^2023-04-01 / });
    const open = async () => {
      await user.click(within(row).getByRole("button", { name: "記録の内容" }));
      return screen.findByRole("group", { name: "取り込む食べた記録の内容" });
    };
    const reflect = (form: HTMLElement) =>
      within(form).getByRole("checkbox", {
        name: "店舗のお気に入り度にも反映",
      });

    let form = await open();
    await user.type(within(form).getByLabelText("お気に入り度"), "80");
    await user.click(reflect(form));
    await user.keyboard("{Escape}");
    expect(form).toBeInTheDocument();
    await user.click(
      within(form).getByRole("button", { name: "この内容にする" }),
    );

    form = await open();
    expect(reflect(form)).not.toBeChecked();
  });

  it("keeps a choice made while a venue's records are still being read", async () => {
    const user = userEvent.setup();
    const venue = {
      id: "00000000-0000-4000-8000-0000000000ff",
      name: "大つけ麺博",
    };
    fakeMealRecordServer({
      "venue:大つけ麺博": [
        {
          id: "00000000-0000-4000-8000-0000000000fe",
          eatenOn: "2023-04-03",
          shops: [],
          venue,
          menuItems: [],
          images: [],
        },
      ],
    });
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let read = false;
    server.use(
      http.get("/api/v1/venues/:venueId/meal-records", async () => {
        await held;
        read = true;
        return undefined;
      }),
    );
    renderModal();
    await selectPhotos(user);
    await user.click(screen.getByRole("radio", { name: /すべて/ }));
    const far = screen.getByRole("group", { name: /2023-04-03/ });
    await user.click(
      within(far).getByRole("button", { name: "店舗なし（催事・出店先）" }),
    );
    await user.type(
      within(far).getByRole("combobox", { name: "催事・出店先" }),
      "大つけ麺博",
    );
    await user.click(
      within(far).getByRole("button", { name: "この出店先にする" }),
    );
    await user.click(within(far).getByRole("button", { name: "スキップ" }));
    release();
    await waitFor(() => expect(read).toBe(true));
    await delay(50);

    expect(far).not.toHaveTextContent("大つけ麺博");
  });

  it("keeps 確認に戻る disabled while photos are being added after a run", async () => {
    const user = userEvent.setup();
    fakeMealRecordServer();
    renderModal();
    await selectPhotos(user);
    await user.click(screen.getByRole("button", { name: "取り込む" }));
    const done = await screen.findByText("取り込みが完了しました");
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    server.use(
      http.get("/api/v1/shops/:id/meal-records", async () => {
        await held;
        return undefined;
      }),
    );

    fireEvent.drop(done, {
      dataTransfer: {
        types: ["Files"],
        files: [photo("alone-later.jpg", "2023:04:05 12:00:00", 35.7, 139.7)],
      },
    });

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "確認に戻る" })).toBeDisabled(),
    );
    release();
    await screen.findByText(/件の記録を作成/);
  });

  it("refuses to close while the import runs", async () => {
    const user = userEvent.setup();
    fakeMealRecordServer();
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    server.use(
      http.post("/api/v1/auth/meal-records", async () => {
        await held;
        return undefined;
      }),
    );
    const { onClose } = renderModal();
    await selectPhotos(user);

    await user.click(screen.getByRole("button", { name: "取り込む" }));
    await screen.findByRole("button", { name: "停止" });
    await user.keyboard("{Escape}");
    await delay(50);

    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    release();
    await screen.findByText("取り込みが完了しました");
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "停止" })).toBeNull(),
    );
  });

  it("does not show loading after finishing when a shop's mealRecordCount rises, and auto-fetches or retries history in review", async () => {
    const user = userEvent.setup();
    const errVenue = {
      id: "00000000-0000-4000-8000-0000000000ee",
      name: "エラー催事",
    };
    const fake = fakeMealRecordServer({
      "venue:エラー催事": [
        {
          id: "00000000-0000-4000-8000-0000000000ef",
          eatenOn: "2023-04-02",
          shops: [],
          venue: errVenue,
          menuItems: [],
          images: [],
        },
      ],
    });
    const zeroShop = makeShop({
      name: "麺屋 ぜろ",
      lat: 35.7,
      lng: 139.7,
      mealRecordCount: 0,
    });
    const { rerender } = renderWithProviders(
      <VirtuosoMockContext.Provider
        value={{ viewportHeight: 2000, itemHeight: 200 }}
      >
        <PhotoImportModal
          shops={[zeroShop]}
          open
          onClose={() => {}}
          onShopsChanged={() => {}}
        />
      </VirtuosoMockContext.Provider>,
    );
    await user.upload(await screen.findByLabelText("写真を選ぶ"), [PHOTOS[0]]);
    await screen.findByText(/^1 件の記録を作成/);
    await user.click(screen.getByRole("button", { name: "取り込む" }));
    await screen.findByText("取り込みが完了しました");

    // Simulate SWR refreshing mealRecordCount to 1 while still on finished view.
    const oneShop = { ...zeroShop, mealRecordCount: 1 };
    rerender(
      <VirtuosoMockContext.Provider
        value={{ viewportHeight: 2000, itemHeight: 200 }}
      >
        <PhotoImportModal
          shops={[oneShop]}
          open
          onClose={() => {}}
          onShopsChanged={() => {}}
        />
      </VirtuosoMockContext.Provider>,
    );
    expect(screen.queryByText("履歴を確認中...")).toBeNull();

    // Return to review when the venue's history fails once, then retry.
    server.use(
      http.get(
        `/api/v1/venues/${errVenue.id}/meal-records`,
        () => HttpResponse.json({ type: "internal_error" }, { status: 500 }),
        { once: true },
      ),
    );
    await user.click(screen.getByRole("button", { name: "確認に戻る" }));
    await screen.findByRole("radio", { name: /取り込み済み \(1\)/ });
    await user.upload(await screen.findByLabelText("写真を追加"), [PHOTOS[3]]);
    await user.click(await screen.findByRole("radio", { name: /スキップ/ }));
    const far = await screen.findByRole("group", { name: /2023-04-03/ });
    await user.click(
      within(far).getByRole("button", { name: "店舗なし（催事・出店先）" }),
    );
    await user.type(
      within(far).getByRole("combobox", { name: "催事・出店先" }),
      "エラー催事",
    );
    await user.click(
      within(far).getByRole("button", { name: "この出店先にする" }),
    );
    expect(
      await screen.findByText(/履歴を取得できなかった店舗/),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "取り込む" })).toBeDisabled();

    await user.click(screen.getByRole("radio", { name: /取り込み予定/ }));
    await user.click(await screen.findByRole("button", { name: "再試行" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "取り込む" })).toBeEnabled(),
    );
    expect(fake.mealRecordsOf(zeroShop.id)).toHaveLength(1);
  });

  it("alerts and disables 取り込む on collaboration collision", async () => {
    const user = userEvent.setup();
    fakeMealRecordServer();
    const shopA = makeShop({ name: "コラボ甲", lat: 35.7, lng: 139.7 });
    const shopB = makeShop({ name: "コラボ乙", lat: 35.6, lng: 139.6 });
    server.use(
      http.get("/api/v1/shops", () =>
        HttpResponse.json({ shops: [shopA, shopB] }),
      ),
    );
    renderWithProviders(
      <VirtuosoMockContext.Provider
        value={{ viewportHeight: 2000, itemHeight: 200 }}
      >
        <PhotoImportModal
          shops={[shopA, shopB]}
          open
          onClose={() => {}}
          onShopsChanged={() => {}}
        />
      </VirtuosoMockContext.Provider>,
    );
    const sameDayPhotos = [
      photo("a.jpg", "2023:04:01 12:00:00", 35.7, 139.7),
      photo("b.jpg", "2023:04:01 18:00:00", 35.6, 139.6),
    ];
    await user.upload(
      await screen.findByLabelText("写真を選ぶ"),
      sameDayPhotos,
    );
    await screen.findByText(/^2 件の記録を作成/);
    await user.click(screen.getByRole("radio", { name: /取り込み予定/ }));

    const rowA = await screen.findByRole("group", {
      name: /^2023-04-01 12:00/,
    });
    await user.click(within(rowA).getByRole("button", { name: "記録の内容" }));
    const formA = await screen.findByRole("group", {
      name: "取り込む食べた記録の内容",
    });
    const shopSelectA = within(formA).getByLabelText("提供した店舗");
    // The form reads the shops itself, and its picker ignores typing until they arrive.
    await waitFor(() => expect(shopSelectA).toBeEnabled());
    await user.type(shopSelectA, "コラボ乙");
    await user.click(screen.getByRole("option", { name: "コラボ乙" }));
    await user.click(
      within(formA).getByRole("button", { name: "この内容にする" }),
    );

    const rowB = await screen.findByRole("group", {
      name: /^2023-04-01 18:00/,
    });
    await user.click(within(rowB).getByRole("button", { name: "記録の内容" }));
    const formB = await screen.findByRole("group", {
      name: "取り込む食べた記録の内容",
    });
    const shopSelectB = within(formB).getByLabelText("提供した店舗");
    await user.type(shopSelectB, "コラボ甲");
    await user.click(screen.getByRole("option", { name: "コラボ甲" }));
    await user.click(
      within(formB).getByRole("button", { name: "この内容にする" }),
    );

    expect(
      await screen.findByText(
        /同じ日･同じ店舗の組み合わせの記録が重複しているため/,
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "取り込む" })).toBeDisabled();
  });
});
