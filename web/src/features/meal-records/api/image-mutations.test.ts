import { useMealRecordDraftImageMutations } from "@/features/meal-records/api/use-meal-record-drafts.ts";
import { useMealRecordImageMutations } from "@/features/meal-records/api/use-meal-record-images.ts";
import { renderHookWithProviders } from "@/test/render.tsx";
import { damagedJson, server } from "@/test/server.ts";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

const id = "00000000-0000-4000-8000-0000000000a1";
const first = {
  id: "00000000-0000-4000-8000-0000000000b1",
  url: "https://img.example.test/first.jpg",
  width: 100,
  height: 100,
};
const second = {
  ...first,
  id: "00000000-0000-4000-8000-0000000000b2",
  url: "https://img.example.test/second.jpg",
};
const record = {
  id,
  shops: [],
  rateShopIds: [],
  menuItems: [],
  images: [first, second],
};

describe.each([
  {
    useImages: useMealRecordImageMutations,
    read: `/api/v1/meal-records/${id}`,
    update: `/api/v1/auth/meal-record-images/${first.id}`,
    order: `/api/v1/auth/meal-records/${id}/images/order`,
  },
  {
    useImages: useMealRecordDraftImageMutations,
    read: `/api/v1/auth/meal-record-drafts/${id}`,
    update: `/api/v1/auth/meal-record-draft-images/${first.id}`,
    order: `/api/v1/auth/meal-record-drafts/${id}/images/order`,
  },
])("$read", ({ useImages, read, update, order }) => {
  it("cannot confirm a stalled upload with images from another record or a partial response", async () => {
    const { result } = renderHookWithProviders(useImages);
    for (const body of [
      { ...record, id: "00000000-0000-4000-8000-0000000000a2" },
      { ...record, images: [null] },
      { ...record, images: [first, first] },
      { ...record, images: {} },
    ]) {
      server.use(http.get(read, () => HttpResponse.json(body)));
      expect(await result.current.readImages({ id })).toBeUndefined();
    }
    server.use(
      http.get(read, () => HttpResponse.json(record, { status: 206 })),
    );
    expect(await result.current.readImages({ id })).toBeUndefined();
    server.use(http.get(read, () => HttpResponse.json(record)));
    expect(await result.current.readImages({ id })).toEqual(record.images);
  });

  it("rejects damaged UTF-8 when reconciling an upload or confirming image edits", async () => {
    const { result } = renderHookWithProviders(useImages);
    const damaged = {
      ...first,
      url: "https://img.example.test/麺@.jpg",
      caption: "餃子",
    };
    const images = [second, damaged];
    server.use(
      http.get(read, () => damagedJson({ ...record, images })),
      http.put(update, () => damagedJson(damaged)),
      http.put(order, () => damagedJson({ images })),
    );
    expect(await result.current.readImages({ id })).toBeUndefined();
    for (const response of [
      await result.current.updateCaption(first.id, "餃子"),
      await result.current.reorderImages(id, [second.id, first.id]),
    ]) {
      expect(response).toMatchObject({
        ok: false,
        error: { status: 200, invalidResponse: true },
      });
    }
    const explicit = { ...first, caption: "麺\uFFFD" };
    server.use(http.put(update, () => HttpResponse.json(explicit)));
    expect(
      await result.current.updateCaption(first.id, explicit.caption),
    ).toEqual({ ok: true, data: explicit });
  });

  it("requires confirmation of the correct caption and image before updating the baseline", async () => {
    const { result } = renderHookWithProviders(useImages);
    const save = () => result.current.updateCaption(first.id, "  餃子  ");
    const saved = { ...first, caption: "餃子" };
    for (const item of [
      first,
      { ...second, caption: "餃子" },
      { ...saved, url: "" },
    ]) {
      server.use(http.put(update, () => HttpResponse.json(item)));
      expect(await save()).toMatchObject({
        ok: false,
        error: { invalidResponse: true },
      });
    }
    server.use(
      http.put(update, () => HttpResponse.json(saved, { status: 202 })),
    );
    expect(await save()).toMatchObject({ ok: false, error: { status: 202 } });
    server.use(http.put(update, () => HttpResponse.json(saved)));
    expect(await save()).toEqual({ ok: true, data: saved });
    server.use(http.put(update, () => HttpResponse.json(first)));
    expect(await result.current.updateCaption(first.id, " ")).toEqual({
      ok: true,
      data: first,
    });
  });

  it("sends and confirms captions trimmed at ASCII separators", async () => {
    const { result } = renderHookWithProviders(useImages);
    const saved = { ...first, caption: "麺\u001e祭" };
    const writes: unknown[] = [];
    server.use(
      http.put(update, async ({ request }) => {
        writes.push(await request.json());
        return HttpResponse.json(writes.length === 1 ? saved : first);
      }),
    );
    const text = `\u001c\u3000${saved.caption}\u001f `;
    expect(await result.current.updateCaption(first.id, text)).toEqual({
      ok: true,
      data: saved,
    });
    expect(await result.current.updateCaption(first.id, "\u001d　")).toEqual({
      ok: true,
      data: first,
    });
    expect(writes).toEqual([{ caption: saved.caption }, {}]);
  });

  it("keeps the HTTP status until image deletion is confirmed", async () => {
    const { result } = renderHookWithProviders(useImages);
    for (const status of [200, 202, 206]) {
      server.use(
        http.delete(update, () =>
          HttpResponse.html("<p>retry</p>", { status }),
        ),
      );
      expect(await result.current.deleteImage(first.id)).toMatchObject({
        ok: false,
        error: { status, invalidResponse: true },
      });
    }
    server.use(
      http.delete(update, () => new HttpResponse(null, { status: 204 })),
    );
    expect(await result.current.deleteImage(first.id)).toEqual({
      ok: true,
      data: undefined,
    });
  });

  it("requires the confirmed order and every ID exactly once", async () => {
    const { result } = renderHookWithProviders(useImages);
    const save = () => result.current.reorderImages(id, [second.id, first.id]);
    for (const images of [
      [first, second],
      [second],
      [first, first],
      [second, null],
      [second, first, first],
      undefined,
    ]) {
      server.use(http.put(order, () => HttpResponse.json({ images })));
      expect(await save()).toMatchObject({
        ok: false,
        error: { invalidResponse: true },
      });
    }
    const images = [second, first];
    server.use(http.put(order, () => HttpResponse.json({ images })));
    expect(await save()).toEqual({ ok: true, data: images });
  });
});
