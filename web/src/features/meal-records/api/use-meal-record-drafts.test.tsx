import { CurrentUserProvider } from "@/features/auth/use-current-user.ts";
import {
  type MealRecordDraft,
  useMealRecordDraftMutations,
  useMealRecordDrafts,
} from "@/features/meal-records/api/use-meal-record-drafts.ts";
import { useMealRecordMutations } from "@/features/meal-records/api/use-meal-records.ts";
import { makeShop } from "@/test/fixtures.ts";
import {
  renderHookWithProviders,
  renderWithProviders,
} from "@/test/render.tsx";
import { damagedJson, server } from "@/test/server.ts";
import { apiErrorCode, isApiError } from "@/utils/request.ts";
import { screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

const drafts = "/api/v1/auth/meal-record-drafts";
const { id, name } = makeShop({
  id: "00000000-0000-4000-8000-0000000000a1",
  name: "山海軒",
});
const shop = { id, name };
const draft: MealRecordDraft = {
  id: "00000000-0000-4000-8000-0000000000d1",
  shops: [shop],
  rateShopIds: [shop.id],
  rate: 80,
  menuItems: [],
  images: [],
  privateNote: "あとで公開",
};

function Drafts() {
  const { data, error, isLoading } = useMealRecordDrafts();
  if (isLoading) {
    return null;
  }
  return (
    <output aria-label="下書き一覧">
      {isApiError(error) ? apiErrorCode(error) : data?.length}
    </output>
  );
}

describe("useMealRecordDrafts", () => {
  it.each([
    [200, { drafts: [] }, "0"],
    [200, { drafts: [draft] }, "1"],
    [206, { drafts: [draft] }, "HTTP 206 · INVALID_RESPONSE"],
    [200, {}, "HTTP 200 · INVALID_RESPONSE"],
    [200, { drafts: [null] }, "HTTP 200 · INVALID_RESPONSE"],
    [200, { drafts: [draft, draft] }, "HTTP 200 · INVALID_RESPONSE"],
    ...[
      { rateShopIds: undefined },
      { rate: undefined },
      { rateShopIds: [shop.id, shop.id] },
      { rateShopIds: ["00000000-0000-4000-8000-0000000000a2"] },
      { venueName: {} },
      { privateNote: [] },
      { images: [null] },
      { menuItems: null },
    ].map(
      (bad) =>
        [
          200,
          { drafts: [{ ...draft, ...bad }] },
          "HTTP 200 · INVALID_RESPONSE",
        ] as const,
    ),
  ] as const)(
    "accepts only a complete draft catalog (%#)",
    async (status, body, expected) => {
      server.use(http.get(drafts, () => HttpResponse.json(body, { status })));
      renderWithProviders(
        <CurrentUserProvider
          value={{ type: "admin", id: "admin", email: "admin@example.test" }}
        >
          <Drafts />
        </CurrentUserProvider>,
      );
      expect(
        (await screen.findByRole("status", { name: "下書き一覧" })).textContent,
      ).toBe(expected);
    },
  );

  it("keeps the HTTP status until draft and meal deletion is confirmed", async () => {
    const { result } = renderHookWithProviders(() => ({
      ...useMealRecordDraftMutations(),
      ...useMealRecordMutations(),
    }));
    const published = `/api/v1/auth/meal-records/${id}`;
    const unpublished = `${drafts}/${draft.id}`;
    const partial = () => new HttpResponse('{"unfinished":', { status: 206 });
    server.use(
      http.delete(published, partial),
      http.delete(unpublished, partial),
    );
    for (const response of [
      await result.current.deleteDraft(draft.id),
      await result.current.deleteMealRecord(id),
    ]) {
      expect(response).toMatchObject({
        ok: false,
        error: { status: 206, invalidResponse: true },
      });
    }
  });

  it("does not confirm an incomplete save, different draft or partial publication", async () => {
    const path = `${drafts}/${draft.id}`;
    const { result } = renderHookWithProviders(useMealRecordDraftMutations);
    const input = { shopIds: [shop.id] };
    server.use(
      http.post(drafts, () => HttpResponse.json({})),
      http.put(path, () =>
        HttpResponse.json({
          ...draft,
          id: "00000000-0000-4000-8000-0000000000d2",
        }),
      ),
      http.post(`${path}/publish`, () =>
        HttpResponse.json(draft, { status: 206 }),
      ),
    );
    for (const outcome of [
      await result.current.createDraft(input),
      await result.current.updateDraft(draft.id, input),
      await result.current.publishDraft(draft.id),
    ]) {
      expect(outcome).toMatchObject({
        ok: false,
        error: { invalidResponse: true },
      });
    }
  });

  it("does not confirm another shop, venue or date before saving draft photos and publishing", async () => {
    const { result } = renderHookWithProviders(useMealRecordDraftMutations);
    const input = {
      shopIds: [shop.id.toUpperCase()],
      venueName: "　麺まつり ",
      eatenOn: "2026-10-01",
    };
    const saved = {
      ...draft,
      rate: undefined,
      rateShopIds: [],
      venueName: "麺まつり",
      eatenOn: input.eatenOn,
    };
    const respond = (body: MealRecordDraft) =>
      server.use(
        http.post(drafts, () => HttpResponse.json(body)),
        http.put(`${drafts}/${draft.id}`, () => HttpResponse.json(body)),
      );
    for (const response of [
      { ...saved, shops: [] },
      { ...saved, shops: [{ ...shop, id: crypto.randomUUID() }] },
      { ...saved, eatenOn: undefined },
      { ...saved, venueName: "別会場" },
    ]) {
      respond(response);
      for (const outcome of [
        await result.current.createDraft(input),
        await result.current.updateDraft(draft.id, input),
      ]) {
        expect(outcome).toMatchObject({
          ok: false,
          error: { status: 200, invalidResponse: true },
        });
      }
    }
    respond(saved);
    expect(await result.current.createDraft(input)).toMatchObject({
      ok: true,
      data: { id: draft.id },
    });
    const pasted = { ...input, venueName: "\u001d \uFEFF麺まつり　\u001e" };
    expect(await result.current.updateDraft(draft.id, pasted)).toMatchObject({
      ok: true,
      data: { id: draft.id },
    });
    const photo = {
      id: crypto.randomUUID(),
      url: "https://img.example/draft.jpg",
      width: 320,
      height: 240,
    };
    respond({ ...saved, images: [photo] });
    expect(await result.current.createDraft(input)).toMatchObject({
      ok: false,
      error: { invalidResponse: true },
    });
    expect(await result.current.updateDraft(draft.id, input)).toMatchObject({
      ok: true,
      data: { images: [photo] },
    });
  });

  it("does not confirm saves or publication with damaged note bytes", async () => {
    const path = `${drafts}/${draft.id}`;
    const { result } = renderHookWithProviders(useMealRecordDraftMutations);
    const input = { shopIds: [shop.id], privateNote: "確認@用" };
    const saved = { ...draft, privateNote: input.privateNote };
    server.use(
      http.post(drafts, () => damagedJson(saved)),
      http.put(path, () => damagedJson(saved)),
      http.post(`${path}/publish`, () =>
        damagedJson({ ...saved, id: crypto.randomUUID() }),
      ),
    );
    for (const outcome of [
      await result.current.createDraft(input),
      await result.current.updateDraft(draft.id, input),
      await result.current.publishDraft(draft.id),
    ]) {
      expect(outcome).toMatchObject({
        ok: false,
        error: { status: 200, invalidResponse: true },
      });
    }
  });

  it("does not confirm a publication with a draft ID or no shop or venue", async () => {
    const { result } = renderHookWithProviders(useMealRecordDraftMutations);
    for (const body of [
      draft,
      { ...draft, id: crypto.randomUUID(), shops: [] },
    ]) {
      server.use(
        http.post(`${drafts}/${draft.id}/publish`, () =>
          HttpResponse.json(body),
        ),
      );
      expect(await result.current.publishDraft(draft.id)).toMatchObject({
        ok: false,
        error: { invalidResponse: true },
      });
    }
    const published = {
      id: crypto.randomUUID(),
      venue: { id: crypto.randomUUID(), name: "祭り" },
      shops: [],
      images: [],
      menuItems: [],
    };
    server.use(
      http.post(`${drafts}/${draft.id}/publish`, () =>
        HttpResponse.json(published),
      ),
    );
    expect(await result.current.publishDraft(draft.id)).toMatchObject({
      ok: true,
      data: published,
    });
  });

  it("allows a draft without a shop and a publication with a newly assigned ID", async () => {
    const path = `${drafts}/${draft.id}`;
    const empty = { ...draft, shops: [], rateShopIds: [], rate: undefined };
    const published = { ...draft, id: "00000000-0000-4000-8000-0000000000c1" };
    const { result } = renderHookWithProviders(useMealRecordDraftMutations);
    server.use(
      http.post(drafts, () => HttpResponse.json(empty)),
      http.put(path, () => HttpResponse.json(draft)),
      http.post(`${path}/publish`, () => HttpResponse.json(published)),
    );
    expect(await result.current.createDraft({ shopIds: [] })).toMatchObject({
      ok: true,
      data: { id: draft.id },
    });
    expect(
      await result.current.updateDraft(draft.id, { shopIds: [shop.id] }),
    ).toMatchObject({ ok: true, data: draft });
    expect(await result.current.publishDraft(draft.id)).toMatchObject({
      ok: true,
      data: published,
    });
  });
});
