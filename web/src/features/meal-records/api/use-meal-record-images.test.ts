import { uploadMealRecordDraftImage } from "@/features/meal-records/api/use-meal-record-drafts.ts";
import {
  retryAfterMs,
  uploadMealRecordImage,
  uploadTimeoutMs,
} from "@/features/meal-records/api/use-meal-record-images.ts";
import { damagedJson, server } from "@/test/server.ts";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

const IMAGES = "/api/v1/auth/meal-records/:mealRecordId/images";
const image = {
  blob: new Blob(["jpeg"], { type: "image/jpeg" }),
  fileName: "ramen.jpg",
};
const savedImage = {
  id: crypto.randomUUID(),
  url: "https://img.example/1.jpg",
  width: 100,
  height: 100,
};

describe("uploadTimeoutMs", () => {
  it("allows 30 s plus 50 KB/s of the file", () => {
    expect(uploadTimeoutMs(0)).toBe(30_000);
    expect(uploadTimeoutMs(15 * 1024 * 1024)).toBe(30_000 + 307_200);
  });
});

describe("retryAfterMs", () => {
  const headers = (value?: string) =>
    new Headers(value === undefined ? {} : { "Retry-After": value });

  it("waits the seconds the server asked for, at most 30", () => {
    expect(retryAfterMs(headers("5"))).toBe(5000);
    expect(retryAfterMs(headers("0"))).toBe(0);
    expect(retryAfterMs(headers("120"))).toBe(30_000);
    expect(retryAfterMs(headers(" 0002 "))).toBe(2_000);
    expect(retryAfterMs(headers("9".repeat(350)))).toBe(30_000);
  });

  it.each(["1e-300", "0x1", ".01", "+1", "-0", "0, 1", "2 seconds", ""])(
    "falls back to the busy delay for %j",
    (value) => {
      expect(retryAfterMs(headers(value))).toBe(5_000);
    },
  );

  it("waits 5 seconds when the header is missing or not a number", () => {
    expect(retryAfterMs(headers())).toBe(5000);
    expect(retryAfterMs(headers("Wed, 21 Oct 2026 07:28:00 GMT"))).toBe(5000);
  });
});

describe.each([
  { path: IMAGES, upload: uploadMealRecordImage },
  {
    path: "/api/v1/auth/meal-record-drafts/:draftId/images",
    upload: uploadMealRecordDraftImage,
  },
])("$path", ({ path, upload }) => {
  it.each([
    { status: 200, body: {} },
    { status: 200, body: null },
    { status: 200, body: { ...savedImage, id: "" } },
    { status: 200, body: { ...savedImage, height: 0 } },
    { status: 200, body: { ...savedImage, width: 0.5 } },
    { status: 200, body: { ...savedImage, width: 2049 } },
    { status: 200, body: { ...savedImage, height: 2049 } },
    { status: 200, body: { ...savedImage, url: "file:///tmp/image" } },
    { status: 200, body: { ...savedImage, url: "https:relative.jpg" } },
    { status: 200, body: { ...savedImage, thumbUrl: "https:relative.jpg" } },
    { status: 200, body: { ...savedImage, thumbUrl: null } },
    { status: 200, body: { ...savedImage, caption: {} } },
    { status: 202, body: savedImage },
    { status: 204, body: undefined },
    { status: 206, body: savedImage },
  ])(
    "treats an unconfirmed success as uncertain without resending (%#)",
    async ({ status, body }) => {
      let posts = 0;
      server.use(
        http.post(path, () => {
          posts++;
          return body === undefined
            ? new HttpResponse(null, { status })
            : HttpResponse.json(body, { status });
        }),
      );
      expect(await upload("rec-1", image)).toMatchObject({
        kind: "uncertain",
        error: { status },
      });
      expect(posts).toBe(1);
    },
  );

  it.each([
    [401, "unauthorized"],
    [403, "rejected"],
    [500, "rejected"],
  ] as const)(
    "does not retry a %i even with a busy error body",
    async (status, kind) => {
      let posts = 0;
      server.use(
        http.post(path, () => {
          posts++;
          return HttpResponse.json(
            { type: "meal_record_image_processing_busy" },
            { status, headers: { "Retry-After": "0" } },
          );
        }),
      );
      expect(await upload("rec-1", image, { busyRetries: 1 })).toMatchObject({
        kind,
      });
      expect(posts).toBe(1);
    },
  );

  it("leaves a response with damaged image URL bytes unconfirmed and never resends it", async () => {
    let posts = 0;
    server.use(
      http.post(path, () => {
        posts++;
        return damagedJson({
          ...savedImage,
          url: "https://img.example/a@.jpg",
        });
      }),
    );
    expect(await upload("rec-1", image)).toMatchObject({
      kind: "uncertain",
      error: { status: 200, invalidResponse: true },
    });
    expect(posts).toBe(1);
  });

  it("does not confirm an upload that returns a pre-existing photo", async () => {
    server.use(http.post(path, () => HttpResponse.json(savedImage)));
    expect(
      await upload("rec-1", image, { knownImageIds: new Set([savedImage.id]) }),
    ).toMatchObject({
      kind: "uncertain",
      error: { status: 200, invalidResponse: true },
    });
  });

  it("retries a confirmed busy response and accepts the resulting image", async () => {
    let posts = 0;
    server.use(
      http.post(path, () => {
        posts++;
        return posts === 1
          ? HttpResponse.json(
              { type: "meal_record_image_processing_busy" },
              { status: 503, headers: { "Retry-After": "0" } },
            )
          : HttpResponse.json(savedImage);
      }),
    );
    expect(await upload("rec-1", image)).toEqual({
      kind: "saved",
      image: savedImage,
    });
    expect(posts).toBe(2);
  });
});

describe("uploadMealRecordImage", () => {
  it("returns saved on success", async () => {
    server.use(http.post(IMAGES, () => HttpResponse.json(savedImage)));
    expect(await uploadMealRecordImage("rec-1", image)).toEqual({
      kind: "saved",
      image: savedImage,
    });
  });

  it("retries busy responses inside a single loop (busyRetries: 5 sends at most 6 POSTs)", async () => {
    let posts = 0;
    server.use(
      http.post(IMAGES, () => {
        posts++;
        return HttpResponse.json(
          { type: "meal_record_image_processing_busy" },
          { status: 503, headers: { "Retry-After": "0" } },
        );
      }),
    );

    const outcome = await uploadMealRecordImage("rec-1", image, {
      busyRetries: 5,
    });
    expect(outcome.kind).toBe("busy");
    expect(posts).toBe(6);
  });

  it("classifies unauthorized, rejected, uncertain, and aborted outcomes", async () => {
    server.use(
      http.post(
        IMAGES,
        () =>
          HttpResponse.json(
            { type: "authentication_required" },
            { status: 401 },
          ),
        { once: true },
      ),
    );
    expect((await uploadMealRecordImage("rec-1", image)).kind).toBe(
      "unauthorized",
    );

    server.use(
      http.post(
        IMAGES,
        () => HttpResponse.json({ type: "internal_error" }, { status: 500 }),
        { once: true },
      ),
    );
    expect((await uploadMealRecordImage("rec-1", image)).kind).toBe("rejected");

    server.use(http.post(IMAGES, () => HttpResponse.error(), { once: true }));
    expect((await uploadMealRecordImage("rec-1", image)).kind).toBe(
      "uncertain",
    );

    let posts = 0;
    server.use(
      http.post(
        IMAGES,
        () => {
          posts++;
          return HttpResponse.json(savedImage);
        },
        { once: true },
      ),
    );
    const controller = new AbortController();
    controller.abort();
    expect(
      (
        await uploadMealRecordImage("rec-1", image, {
          signal: controller.signal,
        })
      ).kind,
    ).toBe("aborted");
    expect(posts).toBe(0);
  });

  it("aborts promptly while waiting on a busy retry", async () => {
    let posts = 0;
    const controller = new AbortController();
    server.use(
      http.post(IMAGES, () => {
        posts++;
        if (posts === 1) {
          setTimeout(() => controller.abort(), 10);
        }
        return HttpResponse.json(
          { type: "meal_record_image_processing_busy" },
          { status: 503, headers: { "Retry-After": "30" } },
        );
      }),
    );

    const outcome = await uploadMealRecordImage("rec-1", image, {
      signal: controller.signal,
      busyRetries: 3,
    });
    expect(outcome.kind).toBe("aborted");
    expect(posts).toBe(1);
  });
});
