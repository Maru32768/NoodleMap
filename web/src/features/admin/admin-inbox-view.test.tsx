import type { MealRecord } from "@/features/meal-records/api/use-meal-records.ts";
import { makeShop } from "@/test/fixtures.ts";
import { renderWithProviders } from "@/test/render.tsx";
import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AdminInboxView, buildAdminInbox } from "./admin-inbox-view.tsx";

const makeDraft = (overrides: Partial<MealRecord> = {}): MealRecord => ({
  id: "draft-1",
  status: "draft",
  shops: [],
  eatenOn: "2026-12-24",
  menuItems: [],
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

  it("lets the admin open a draft or edit an incomplete shop from the inbox", () => {
    const draft = makeDraft({ id: "d-42" });
    const shop = makeShop({
      id: "s-42",
      name: "営業時間なし軒",
      businessHours: undefined,
      nameKana: "えいぎょうじかんなし",
    });
    const onEditDraft = vi.fn();
    const onEditShop = vi.fn();

    renderWithProviders(
      <AdminInboxView
        inbox={buildAdminInbox([shop], [draft])}
        onEditDraft={onEditDraft}
        onEditShop={onEditShop}
        onOpenPhotoImport={() => {}}
        onOpenShopEnrichment={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "仕上げる" }));
    expect(onEditDraft).toHaveBeenCalledWith(draft);

    fireEvent.click(screen.getByRole("button", { name: "編集" }));
    expect(onEditShop).toHaveBeenCalledWith("s-42");
  });
});
