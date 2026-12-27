import {
  type MealRecordImageMutations,
  useMealRecordImageDraft,
} from "@/features/meal-records/meal-record-image-draft.ts";
import { renderHookWithProviders } from "@/test/render.tsx";
import { apiError, apiOk } from "@/utils/request.ts";
import { act } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

describe("interrupted image saves", () => {
  it("retries only the failed edit when reordering confirms another caption changed", async () => {
    const record = { id: crypto.randomUUID() };
    const [pending, untouched] = ["味噌", "塩"].map((caption, i) => ({
      id: crypto.randomUUID(),
      url: `https://images.example/${i}.jpg`,
      width: 320,
      height: 240,
      caption,
    }));
    const { result } = renderHookWithProviders(() =>
      useMealRecordImageDraft([pending, untouched]),
    );
    act(() => {
      result.current.setCaption(pending.id, "醤油");
      result.current.move(1, -1);
    });
    const writes: string[][] = [];
    const confirmed = { ...untouched, caption: "別のタブで編集" };
    const mutations: MealRecordImageMutations = {
      updateCaption: async (id, caption) => {
        writes.push([id, caption]);
        return writes.length === 1
          ? apiError("/caption", new Response(null, { status: 503 }), undefined)
          : apiOk({ ...pending, id, caption });
      },
      reorderImages: vi.fn(async () => apiOk([confirmed, pending])),
      deleteImage: vi.fn(),
      uploadImage: vi.fn(),
      readImages: vi.fn(),
      revalidate: vi.fn(),
    };
    const commit = () =>
      result.current.commit(record, new AbortController().signal, mutations);

    await act(async () => {
      expect(await commit()).toBe(false);
    });
    expect(result.current.changed).toBe(true);
    const afterReorder = result.current.items.map((item) => item.caption);
    await act(async () => {
      expect(await commit()).toBe(true);
    });
    expect(mutations.reorderImages).toHaveBeenCalledExactlyOnceWith(record.id, [
      untouched.id,
      pending.id,
    ]);
    expect(writes).toEqual([
      [pending.id, "醤油"],
      [pending.id, "醤油"],
    ]);
    expect(afterReorder).toEqual([confirmed.caption, "醤油"]);
    expect(result.current.changed).toBe(false);
  });

  it("preserves the original caption until it is edited", async () => {
    const image = {
      id: crypto.randomUUID(),
      url: "https://images.example/bowl.jpg",
      width: 320,
      height: 240,
      caption: "\uFEFF味噌\uFEFF",
    };
    const record = { id: crypto.randomUUID() };
    const { result } = renderHookWithProviders(() =>
      useMealRecordImageDraft([image]),
    );
    const writes: string[] = [];
    const mutations: MealRecordImageMutations = {
      updateCaption: async (id, caption) => {
        writes.push(caption);
        return apiOk({ ...image, id, caption });
      },
      deleteImage: vi.fn(),
      reorderImages: vi.fn(),
      uploadImage: vi.fn(),
      readImages: vi.fn(),
      revalidate: vi.fn(),
    };
    const commit = () =>
      result.current.commit(record, new AbortController().signal, mutations);

    const initiallyChanged = result.current.changed;
    await act(async () => {
      expect(await commit()).toBe(true);
    });
    expect(writes).toEqual([]);
    expect(initiallyChanged).toBe(false);
    expect(mutations.revalidate).not.toHaveBeenCalled();
    act(() => result.current.setCaption(image.id, "　味噌  "));
    expect(result.current.changed).toBe(true);
    await act(async () => {
      expect(await commit()).toBe(true);
    });
    expect(writes).toEqual(["味噌"]);
    expect(result.current.changed).toBe(false);
  });

  it.each([0, 1, 2, 3, 4, 5])(
    "resumes exactly once after %i confirmed writes",
    async (cut) => {
      const record = { id: crypto.randomUUID() };
      const images = Array.from({ length: 4 }, (_, i) => ({
        id: crypto.randomUUID(),
        url: `https://images.example/${i}.jpg`,
        width: 320,
        height: 240,
      }));
      const [a, b, c, d] = images;
      const { result } = renderHookWithProviders(() =>
        useMealRecordImageDraft(images),
      );
      act(() => {
        result.current.remove(a.id);
        result.current.remove(b.id);
        result.current.move(1, -1);
        result.current.setCaption(c.id, "丼");
        result.current.setCaption(d.id, "麺");
      });
      const expected = [
        `delete ${a.id}`,
        `delete ${b.id}`,
        `caption ${d.id} 麺`,
        `caption ${c.id} 丼`,
        `order ${d.id} ${c.id}`,
      ];
      const writes: string[] = [];
      const controller = new AbortController();
      if (cut === 0) {
        controller.abort();
      }
      const recordWrite = (op: string) => {
        writes.push(op);
        if (writes.length === cut) {
          controller.abort();
        }
      };
      const mutations: MealRecordImageMutations = {
        deleteImage: async (id) => {
          recordWrite(`delete ${id}`);
          return apiOk(undefined);
        },
        updateCaption: async (id, caption) => {
          recordWrite(`caption ${id} ${caption}`);
          return apiOk({
            ...images.find((image) => image.id === id)!,
            caption,
          });
        },
        reorderImages: async (id, ids) => {
          expect(id).toBe(record.id);
          recordWrite(`order ${ids.join(" ")}`);
          return apiOk([
            { ...d, caption: "麺" },
            { ...c, caption: "丼" },
          ]);
        },
        uploadImage: vi.fn(),
        readImages: vi.fn(),
        revalidate: vi.fn(),
      };
      const commit = (signal: AbortSignal) =>
        result.current.commit(record, signal, mutations);

      await act(async () => {
        expect(await commit(controller.signal)).toBe(cut === expected.length);
      });
      expect(writes).toEqual(expected.slice(0, cut));
      expect(result.current.changed).toBe(cut < expected.length);
      await act(async () => {
        expect(await commit(new AbortController().signal)).toBe(true);
      });
      expect(writes).toEqual(expected);
      expect(result.current.changed).toBe(false);
      expect(mutations.uploadImage).not.toHaveBeenCalled();
      expect(mutations.readImages).not.toHaveBeenCalled();
    },
  );
});
