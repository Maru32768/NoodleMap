import { toaster } from "@/components/ui/toaster.tsx";
import {
  CurrentUser,
  CurrentUserProvider,
  GUEST_USER,
} from "@/features/auth/use-current-user.ts";
import { Shop } from "@/features/shops/api/use-shops.ts";
import { DetailPanel } from "@/features/shops/detail-panel.tsx";
import type { components } from "@/generated/api.ts";
import { makeShop, makeTag } from "@/test/fixtures.ts";
import { renderWithProviders } from "@/test/render.tsx";
import { server } from "@/test/server.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type MealRecord = components["schemas"]["MealRecord"];

function serveMealRecords(mealRecords: MealRecord[]) {
  server.use(
    http.get("/api/v1/shops/:id/meal-records", () =>
      HttpResponse.json({ mealRecords }),
    ),
  );
}

const admin: CurrentUser = {
  id: "00000000-0000-4000-8000-0000000000e5",
  email: "admin@example.com",
  type: "admin",
};

// jsdom ignores media queries, so the panel's `md: flex` never applies and
// its content stays display:none; queries opt into hidden elements.
const hidden = { hidden: true };

function renderPanel(shop: Shop, user: CurrentUser = GUEST_USER) {
  const onAdminEdit = vi.fn();
  const onClose = vi.fn();
  renderWithProviders(
    <MemoryRouter>
      <CurrentUserProvider value={user}>
        <DetailPanel shop={shop} onAdminEdit={onAdminEdit} onClose={onClose} />
      </CurrentUserProvider>
    </MemoryRouter>,
  );
  return { onAdminEdit, onClose };
}

describe("DetailPanel", () => {
  beforeEach(() => serveMealRecords([]));
  afterEach(() => {
    toaster.remove();
    Reflect.deleteProperty(navigator, "clipboard");
    vi.restoreAllMocks();
  });

  const shop = makeShop({
    name: "中華そば 青葉",
    address: "東京都中野区中野5-58-1",
    googlePlaceId: "place-123",
    openedAt: "1996-10-01",
    closedAt: "2999-03-31",
    tags: [makeTag({ label: "煮干し" })],
  });

  it("shows the shop details with a Google Maps link", () => {
    renderPanel(shop);

    expect(screen.getByText("中華そば 青葉")).toBeInTheDocument();
    expect(screen.getByText("1996/10/1")).toBeInTheDocument();
    expect(screen.getByText("2999/3/31")).toBeInTheDocument();
    expect(screen.getByText("閉店予定")).toBeInTheDocument();
    expect(screen.getByText("お気に入り度 - Favorite")).toBeInTheDocument();

    const mapsUrl = new URL(
      screen
        .getByRole("link", { ...hidden, name: /東京都中野区/ })
        .getAttribute("href")!,
    );
    expect(mapsUrl.searchParams.get("query")).toBe(
      "中華そば 青葉 東京都中野区中野5-58-1",
    );
    expect(mapsUrl.searchParams.get("query_place_id")).toBe("place-123");
  });

  it("names the Google Maps link for a shop without an address", () => {
    renderPanel(makeShop({ address: "" }));

    expect(
      screen.getByRole("link", { ...hidden, name: "Google Maps" }),
    ).toHaveAttribute("href", expect.stringContaining("google.com/maps"));
  });

  it("shows user tags to guests while hiding editing from non-admins", () => {
    renderPanel(shop);

    expect(screen.getByText("煮干し")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { ...hidden, name: "編集" }),
    ).not.toBeInTheDocument();
  });

  it("shows the 公開メモ to guests, line breaks kept", () => {
    renderPanel(makeShop({ publicNote: "味噌がおすすめ\n大盛り無料" }));

    expect(screen.getByText("公開メモ - Public Note")).toBeInTheDocument();
    expect(
      screen.getByText("味噌がおすすめ\n大盛り無料", {
        normalizer: (text) => text,
      }),
    ).toBeInTheDocument();
  });

  it("shows no memo for a shop without a 公開メモ", () => {
    renderPanel(makeShop({ publicNote: undefined }));

    expect(
      screen.queryByText("公開メモ - Public Note"),
    ).not.toBeInTheDocument();
  });

  it("lets admins see user tags and open the editor", async () => {
    const { onAdminEdit } = renderPanel(shop, admin);

    expect(screen.getByText("煮干し")).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { ...hidden, name: "編集" }),
      { pointerEventsCheck: 0 },
    );

    expect(onAdminEdit).toHaveBeenCalledWith(shop.id);
  });

  it("closes on Escape", async () => {
    const { onClose } = renderPanel(shop);

    await userEvent.keyboard("{Escape}");

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("shows http(s) shop links to guests in a new tab", () => {
    renderPanel(
      makeShop({
        links: [
          { type: "twitter", url: "https://x.com/aoba" },
          {
            type: "official",
            label: "本店サイト",
            url: "https://aoba.example/",
          },
          { type: "other", label: "悪い", url: "javascript:alert(1)" },
          // A type added by a newer server than this build.
          { type: "tiktok", url: "https://t.example/" } as never,
        ],
      }),
    );

    const links = screen.getAllByRole("link", {
      ...hidden,
      name: /Twitter|本店サイト|悪い|その他/,
    });
    expect(links.map((link) => link.textContent)).toEqual([
      "Twitter",
      "本店サイト",
      "その他",
    ]);
    expect(links[0]).toHaveAttribute("href", "https://x.com/aoba");
    expect(links[0]).toHaveAttribute("target", "_blank");
    expect(links[0]).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("uses the generic label and icon even if a new type names an object property", () => {
    renderPanel(
      makeShop({
        links: ["toString", "constructor", "__proto__"].map((type) => ({
          type: type as never,
          url: "https://shop.example/" + type,
        })),
      }),
    );
    const links = screen.getAllByRole("link", { ...hidden, name: "その他" });
    expect(links).toHaveLength(3);
    for (const link of links) {
      expect(link.querySelector("svg")).toBeInTheDocument();
    }
  });

  it("shows the shop links above the address", () => {
    renderPanel(
      makeShop({
        address: "東京都中野区中野5-58-1",
        links: [{ type: "twitter", url: "https://x.com/aoba" }],
      }),
    );

    const link = screen.getByRole("link", { ...hidden, name: "Twitter" });
    const address = screen.getByRole("link", {
      ...hidden,
      name: /東京都中野区/,
    });
    expect(
      link.compareDocumentPosition(address) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("shows the お気に入り度 only for shops with eating records", () => {
    renderPanel(makeShop({ eaten: false, rate: 0 }));

    expect(
      screen.queryByText("お気に入り度 - Favorite"),
    ).not.toBeInTheDocument();
  });

  it("shows a not-eaten shop's 気になる度", () => {
    renderPanel(makeShop({ eaten: false, wishLevel: "high" }));
    expect(screen.getByText("絶対行きたい")).toBeInTheDocument();
  });

  it("shows plain 気になる for a not-eaten shop without 気になる度", () => {
    renderPanel(makeShop({ eaten: false }));
    expect(screen.getByText("気になる")).toBeInTheDocument();
  });

  it("copies the shop name when its heading is long-pressed", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    renderPanel(shop);

    const heading = screen.getByRole("heading", {
      ...hidden,
      name: "中華そば 青葉",
    });
    fireEvent.pointerDown(heading, {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
    });

    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith("中華そば 青葉"),
    );
    expect(await screen.findByText("店名をコピーしました")).toBeInTheDocument();
  });
});

describe("DetailPanel meal records", () => {
  const eaten = makeShop({ name: "麺屋 訪問", rate: 85, mealRecordCount: 2 });
  const mealRecords: MealRecord[] = [
    {
      id: "00000000-0000-4000-8000-0000000000a1",
      eatenOn: "2026-10-01",
      shops: [eaten],
      menuItems: [
        { name: "秋の限定つけ麺", isLimited: true, price: 1200 },
        { name: "替え玉", isLimited: false, price: 150 },
        { name: "味玉", isLimited: false },
      ],
      totalPrice: 1350,
      rate: 85,
      venue: { id: crypto.randomUUID(), name: "大つけ麺博" },
      publicNote: "スープが濃厚",
      images: [],
    },
    {
      id: "00000000-0000-4000-8000-0000000000a2",
      shops: [eaten],
      menuItems: [],
      images: [],
    },
  ];

  it("lists the meal records with the meal record count for a guest", async () => {
    serveMealRecords(mealRecords);
    renderPanel(eaten);

    expect(screen.getByText("2件の記録")).toBeInTheDocument();
    const list = await screen.findByRole("list", {
      ...hidden,
      name: "食べた記録",
    });
    const [first, second] = within(list).getAllByRole("listitem", hidden);
    expect(first).toHaveTextContent("2026/10/1");
    // Each 食べたメニュー with its own 限定 badge and price, then the 合計.
    expect(first).toHaveTextContent(
      "秋の限定つけ麺限定¥1,200替え玉¥150味玉合計¥1,350",
    );
    expect(within(first).getAllByText("限定")).toHaveLength(1);
    expect(first).toHaveTextContent("大つけ麺博");
    expect(first).toHaveTextContent("スープが濃厚");
    expect(first).not.toHaveTextContent("メモ（自分用）");
    expect(second).toHaveTextContent("日付不明");
    expect(second).toHaveTextContent("お気に入り度 未設定");
    expect(second).not.toHaveTextContent("合計");
  });

  it("shows メモ（自分用） when the API returns it (admin)", async () => {
    serveMealRecords([{ ...mealRecords[0], privateNote: "次は味玉" }]);
    renderPanel(eaten, admin);

    const list = await screen.findByRole("list", {
      ...hidden,
      name: "食べた記録",
    });
    expect(within(list).getByText("メモ（自分用）")).toBeInTheDocument();
    expect(within(list).getByText("次は味玉")).toBeInTheDocument();
  });

  it("says when the meal record list is empty", async () => {
    serveMealRecords([]);
    renderPanel(eaten);

    expect(
      await screen.findByText("まだ食べた記録がありません"),
    ).toBeInTheDocument();
  });

  it("shows 未設定 when the shop has no お気に入り度 of its own", async () => {
    const shop = makeShop({ eaten: true, rate: undefined, mealRecordCount: 1 });
    serveMealRecords([{ ...mealRecords[1], shops: [shop] }]);
    renderPanel(shop);

    await screen.findByRole("list", { ...hidden, name: "食べた記録" });
    expect(screen.getByText("未設定")).toBeInTheDocument();
    expect(screen.getByText("お気に入り度 未設定")).toBeInTheDocument();
    expect(screen.queryByText("/ 100")).not.toBeInTheDocument();
  });

  it("offers 再試行 when the meal records fail to load", async () => {
    let fail = true;
    server.use(
      http.get("/api/v1/shops/:id/meal-records", () =>
        fail
          ? HttpResponse.json({ type: "internal_error" }, { status: 500 })
          : HttpResponse.json({ mealRecords }),
      ),
    );
    renderPanel(eaten);

    expect(
      await screen.findByText("食べた記録を読み込めませんでした"),
    ).toBeInTheDocument();
    fail = false;
    await userEvent.click(
      screen.getByRole("button", { ...hidden, name: "再試行" }),
      { pointerEventsCheck: 0 },
    );

    expect(
      await screen.findByRole("list", { ...hidden, name: "食べた記録" }),
    ).toHaveTextContent("秋の限定つけ麺");
  });
});

describe("DetailPanel images", () => {
  const image = {
    id: "00000000-0000-4000-8000-0000000000c1",
    url: "https://img.example.test/1.jpg",
    width: 2048,
    height: 1536,
    caption: "特製中華そば",
  };

  it("shows the shop's 代表写真 at the top", () => {
    serveMealRecords([]);
    renderPanel(
      makeShop({ name: "麺屋 写真", coverPhotoUrl: image.url, eaten: false }),
    );

    expect(
      screen.getByRole("img", { ...hidden, name: "麺屋 写真の代表写真" }),
    ).toHaveAttribute("src", image.url);
  });

  it("loads the 代表写真 eagerly and falls back to the category art when it breaks", () => {
    serveMealRecords([]);
    renderPanel(
      makeShop({ name: "麺屋 壊れ", coverPhotoUrl: image.url, eaten: false }),
    );
    const cover = screen.getByRole("img", {
      ...hidden,
      name: "麺屋 壊れの代表写真",
    });
    expect(cover).toHaveAttribute("loading", "eager");

    fireEvent.error(cover);

    expect(
      screen.queryByRole("img", { ...hidden, name: "麺屋 壊れの代表写真" }),
    ).toBeNull();
  });

  it("shows no photo for a shop without one", () => {
    serveMealRecords([]);
    renderPanel(makeShop({ name: "麺屋 写真なし", eaten: false }));

    expect(
      screen.queryByRole("img", { ...hidden, name: /代表写真/ }),
    ).toBeNull();
  });

  it("shows each meal record's images; Esc closes the lightbox, not the panel", async () => {
    const shop = makeShop({ coverPhotoUrl: image.url });
    serveMealRecords([
      {
        id: "00000000-0000-4000-8000-0000000000a1",
        shops: [shop],
        menuItems: [],
        images: [image],
      },
    ]);
    const { onClose } = renderPanel(shop);

    const images = await screen.findByRole("list", {
      ...hidden,
      name: "記録の画像",
    });
    await userEvent.click(
      within(images).getByRole("button", {
        ...hidden,
        name: "画像 1 / 1: 特製中華そばを拡大",
      }),
      { pointerEventsCheck: 0 },
    );
    expect(await screen.findByRole("dialog")).toHaveTextContent("特製中華そば");

    await userEvent.keyboard("{Escape}");

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(onClose).not.toHaveBeenCalled();
  });
});
