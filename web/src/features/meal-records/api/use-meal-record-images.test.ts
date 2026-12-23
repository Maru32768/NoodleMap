import {
  retryAfterMs,
  uploadMealRecordImage,
  uploadTimeoutMs,
} from "@/features/meal-records/api/use-meal-record-images.ts";
import { server } from "@/test/server.ts";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

const IMAGES = "/api/v1/auth/meal-records/:mealRecordId/images";
const image = {
  blob: new Blob(["jpeg"], { type: "image/jpeg" }),
  fileName: "ramen.jpg",
};
const savedImage = {
  id: "img-1",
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
  });

  it("waits 5 seconds when the header is missing or not a number", () => {
    expect(retryAfterMs(headers())).toBe(5000);
    expect(retryAfterMs(headers("Wed, 21 Oct 2026 07:28:00 GMT"))).toBe(5000);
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
