import { renderWithProviders } from "@/test/render.tsx";
import { toApiError, toNetworkApiError } from "@/utils/request.ts";
import {
  GEOLOCATION_PERMISSION_DENIED_MESSAGE,
  GEOLOCATION_UNAVAILABLE_MESSAGE,
  toastApiError,
  toastGeolocationError,
} from "@/utils/toast.ts";
import { act, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

const URL = "/api/v1/auth/shops";
const RETRY_LATER = "時間をおいてもう一度お試しください。";

function showToast(...args: Parameters<typeof toastApiError>) {
  renderWithProviders(null);
  act(() => {
    toastApiError(...args);
  });
}

// The toaster store is a module singleton, so earlier tests' toasts can still
// be on screen; scope assertions to the toast with the expected title.
async function findToast(title: string) {
  const titleElement = await screen.findByText(title);
  return within(titleElement.closest<HTMLElement>('[role="status"]')!);
}

describe("toastApiError", () => {
  it("prefers the message for the error body type over the status", async () => {
    showToast(
      toApiError(URL, new Response(null, { status: 400 }), {
        type: "authentication_required" as const,
      }),
    );

    const toast = await findToast("ログインが必要です");
    expect(
      toast.getByText("HTTP 400 · authentication_required"),
    ).toBeInTheDocument();
    expect(
      toast.getByText("もう一度ログインしてから操作してください。"),
    ).toBeInTheDocument();
  });

  it("falls back to the HTTP status message", async () => {
    showToast(
      toApiError(URL, new Response(null, { status: 404 }), undefined as never),
    );

    const toast = await findToast("対象のデータが見つかりません");
    expect(toast.getByText("HTTP 404")).toBeInTheDocument();
  });

  it("shows a generic message for network failures", async () => {
    showToast(toNetworkApiError(URL, new TypeError("Failed to fetch")));

    const toast = await findToast("予期しないエラーが発生しました");
    expect(toast.getByText(RETRY_LATER)).toBeInTheDocument();
    expect(toast.queryByText("Failed to fetch")).not.toBeInTheDocument();
    expect(toast.getByText("NETWORK_ERROR")).toBeInTheDocument();
  });

  it("distinguishes an unusable success body from a transport failure", async () => {
    showToast(
      toApiError(URL, new Response(null, { status: 200 }), undefined),
      { fallbackTitle: "ログイン情報を確認できませんでした" },
    );

    const toast = await findToast("ログイン情報を確認できませんでした");
    expect(toast.getByText("HTTP 200 · INVALID_RESPONSE")).toBeInTheDocument();
  });

  it("lets the caller override the title while keeping the description", async () => {
    showToast(
      toApiError(URL, new Response(null, { status: 500 }), {
        type: "internal_error" as const,
      }),
      { fallbackTitle: "店舗一覧を読み込めませんでした" },
    );

    const toast = await findToast("店舗一覧を読み込めませんでした");
    expect(toast.getByText("HTTP 500 · internal_error")).toBeInTheDocument();
    expect(toast.getByText(RETRY_LATER)).toBeInTheDocument();
  });

  it("explains Google Places failures in Japanese", async () => {
    const places = "/api/v1/auth/google-places/autocomplete";
    showToast(
      toApiError(places, new Response(null, { status: 502 }), {
        type: "google_places_failed" as const,
      }),
    );
    await findToast("Google Place ID検索に失敗しました");

    showToast(
      toApiError(places, new Response(null, { status: 503 }), {
        type: "google_places_not_configured" as const,
      }),
    );
    const toast = await findToast("Google Place ID検索を利用できません");
    expect(
      toast.getByText("Place IDはフォームに直接入力してください。"),
    ).toBeInTheDocument();
  });

  it("explains geocode failures in Japanese", async () => {
    showToast(
      toApiError("/api/v1/auth/geocode", new Response(null, { status: 502 }), {
        type: "geocode_failed" as const,
      }),
    );
    const toast = await findToast("住所から座標を取得できませんでした");
    expect(
      toast.getByText(
        "時間をおいてもう一度お試しください。緯度･経度は直接入力することもできます。",
      ),
    ).toBeInTheDocument();
  });
});

describe("toastGeolocationError", () => {
  it("shows distinct Japanese messages for denied permission vs failed lookup", async () => {
    renderWithProviders(null);
    act(() => {
      toastGeolocationError("permission_denied");
    });
    await findToast(GEOLOCATION_PERMISSION_DENIED_MESSAGE);

    act(() => {
      toastGeolocationError("unavailable");
    });
    await findToast(GEOLOCATION_UNAVAILABLE_MESSAGE);
  });
});
