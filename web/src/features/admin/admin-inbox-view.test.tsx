import type { MealRecordDraft } from "@/features/meal-records/api/use-meal-record-drafts.ts";
import { makeShop } from "@/test/fixtures.ts";
import { renderWithProviders } from "@/test/render.tsx";
import { server } from "@/test/server.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { AdminInboxView, buildAdminInbox } from "./admin-inbox-view.tsx";

const makeDraft = (
  overrides: Partial<MealRecordDraft> = {},
): MealRecordDraft => ({
  id: "draft-1",
  shops: [],
  eatenOn: "2026-12-24",
  menuItems: [],
  rateShopIds: [],
  privateNote: "店頭メモ",
  images: [],
  ...overrides,
});

describe("buildAdminInbox & AdminInboxView", () => {
  it("groups drafts, missing hours, missing kana, and unrated eaten shops while ignoring closed shops", () => {
    const eatenNoHoursNoRate = makeShop({
      id: "s1",
      name: "既訪問未整備店",
      eaten: true,
      rate: undefined,
      businessHours: undefined,
      nameKana: undefined,
    });
    const closedIncomplete = makeShop({
      id: "s2",
      name: "閉店済み",
      closedAt: "2020-01-01",
      businessHours: undefined,
      nameKana: undefined,
    });
    const complete = makeShop({
      id: "s3",
      name: "整備済み店",
      eaten: true,
      rate: 90,
      nameKana: "せいびずみ",
      businessHours: { kind: "irregular", days: [] },
    });

    const inbox = buildAdminInbox(
      [eatenNoHoursNoRate, closedIncomplete, complete],
      [makeDraft()],
    );

    expect(inbox.drafts).toHaveLength(1);
    expect(inbox.missingHours.map((s) => s.id)).toEqual(["s1"]);
    expect(inbox.missingKana.map((s) => s.id)).toEqual(["s1"]);
    expect(inbox.unratedEaten.map((s) => s.id)).toEqual(["s1"]);
    expect(inbox.totalCount).toBe(4);
  });

  it("lets the admin edit, delete a draft with confirmation, or edit an incomplete shop from the inbox", async () => {
    const draft = makeDraft({ id: "d-42" });
    const shop = makeShop({
      id: "s-42",
      name: "営業時間なし軒",
      businessHours: undefined,
      nameKana: "えいぎょうじかんなし",
    });
    const onEditDraft = vi.fn();
    const onEditShop = vi.fn();
    const deleted: string[] = [];
    server.use(
      http.delete("/api/v1/auth/meal-record-drafts/:draftId", ({ params }) => {
        deleted.push(String(params.draftId));
        return new HttpResponse(null, { status: 204 });
      }),
    );

    renderWithProviders(
      <AdminInboxView
        inbox={buildAdminInbox([shop], [draft])}
        onEditDraft={onEditDraft}
        onEditShop={onEditShop}
        onOpenPhotoImport={() => {}}
        onOpenShopEnrichment={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "編集･公開" }));
    expect(onEditDraft).toHaveBeenCalledWith(draft);

    fireEvent.click(screen.getByRole("button", { name: "下書きを削除" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("下書きを削除")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "削除" }));
    await waitFor(() => expect(deleted).toEqual(["d-42"]));

    fireEvent.click(screen.getByRole("button", { name: "編集" }));
    expect(onEditShop).toHaveBeenCalledWith("s-42");
  });
});
