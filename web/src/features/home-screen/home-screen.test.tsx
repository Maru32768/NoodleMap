import { toaster } from "@/components/ui/toaster.tsx";
import { renderHookWithProviders } from "@/test/render.tsx";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { startHomeScreenHint, useHomeScreenHint } from "./home-screen.ts";

const HINT_KEY = "nm:home-screen-hint";
const HINT = "ホーム画面に追加すると、地図をアプリのように開けます";
const IPHONE_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const IPHONE_LINE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/14.0.0";

afterEach(() => {
  act(() => toaster.remove());
  window.dispatchEvent(new Event("appinstalled"));
  vi.restoreAllMocks();
});

function stubUserAgent(userAgent: string) {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
}

/** Loads the page with what an earlier visit left in storage. */
function visit(stored?: "visited" | "shown") {
  if (stored) {
    localStorage.setItem(HINT_KEY, stored);
  }
  startHomeScreenHint();
}

// A shop shown on screen is also open; `shopOpen` alone is one still loading.
function renderHint(initial: {
  active: boolean;
  shopOpen: boolean;
  shopShown?: boolean;
}) {
  const props = { shopShown: initial.shopOpen, ...initial };
  const { rerender, unmount } = renderHookWithProviders(() =>
    useHomeScreenHint(props.active, props.shopOpen, props.shopShown),
  );
  const update = (next: {
    active?: boolean;
    shopOpen?: boolean;
    shopShown?: boolean;
  }) => {
    Object.assign(props, { shopShown: next.shopOpen ?? props.shopShown }, next);
    rerender();
  };
  return { update, unmount };
}

function dispatchInstallPrompt() {
  const prompt = vi.fn(() => Promise.resolve());
  const event = Object.assign(
    new Event("beforeinstallprompt", { cancelable: true }),
    { prompt },
  );
  act(() => {
    window.dispatchEvent(event);
  });
  return { event, prompt };
}

it("waits on a first visit until a viewed shop is closed, then shows once", async () => {
  stubUserAgent(IPHONE_SAFARI);
  visit();
  const create = vi.spyOn(toaster, "create");
  const { update } = renderHint({ active: true, shopOpen: false });
  update({ shopOpen: true });
  expect(create).not.toHaveBeenCalled();

  update({ shopOpen: false });
  expect(await screen.findByText(HINT)).toBeVisible();
  expect(
    screen.getByText("共有メニューから｢ホーム画面に追加｣を選んでください。"),
  ).toBeVisible();

  update({ shopOpen: true });
  update({ shopOpen: false });
  expect(create).toHaveBeenCalledTimes(1);
  expect(localStorage.getItem(HINT_KEY)).toBe("shown");
});

it("does not count a shop link that never showed a shop as viewed", () => {
  stubUserAgent(IPHONE_SAFARI);
  visit();
  const create = vi.spyOn(toaster, "create");
  const { update } = renderHint({
    active: true,
    shopOpen: true,
    shopShown: false,
  });
  update({ shopOpen: false });

  expect(create).not.toHaveBeenCalled();
});

it("closes a shown hint when a shop opens", async () => {
  stubUserAgent(IPHONE_SAFARI);
  visit("visited");
  const { update } = renderHint({ active: true, shopOpen: false });
  expect(await screen.findByText(HINT)).toBeVisible();

  update({ shopOpen: true });
  await waitFor(() => expect(screen.queryByText(HINT)).not.toBeInTheDocument());
});

it("stays hidden on a first visit without a viewed shop, even if the page mounts again", () => {
  stubUserAgent(IPHONE_SAFARI);
  visit();
  const create = vi.spyOn(toaster, "create");
  renderHint({ active: true, shopOpen: false }).unmount();
  renderHint({ active: true, shopOpen: false });

  expect(create).not.toHaveBeenCalled();
  expect(localStorage.getItem(HINT_KEY)).toBe("visited");
});

it("shows on a later visit once the page is active with no shop open", async () => {
  stubUserAgent(IPHONE_SAFARI);
  visit("visited");
  const create = vi.spyOn(toaster, "create");
  const { update } = renderHint({ active: false, shopOpen: true });
  update({ active: true });
  expect(create).not.toHaveBeenCalled();

  update({ shopOpen: false });
  expect(await screen.findByText(HINT)).toBeVisible();
});

it("does not show again once it has been shown", () => {
  stubUserAgent(IPHONE_SAFARI);
  visit("shown");
  const create = vi.spyOn(toaster, "create");
  const { update } = renderHint({ active: true, shopOpen: true });
  update({ shopOpen: false });

  expect(create).not.toHaveBeenCalled();
});

it("shows once per page load when storage is unavailable", async () => {
  stubUserAgent(IPHONE_SAFARI);
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new DOMException("denied", "SecurityError");
  });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("denied", "SecurityError");
  });
  visit();
  const create = vi.spyOn(toaster, "create");
  const { update, unmount } = renderHint({ active: true, shopOpen: true });
  update({ shopOpen: false });
  expect(await screen.findByText(HINT)).toBeVisible();

  unmount();
  renderHint({ active: true, shopOpen: true }).update({ shopOpen: false });
  expect(create).toHaveBeenCalledTimes(1);
});

it("skips browsers that cannot add to the home screen", () => {
  stubUserAgent(IPHONE_LINE);
  visit("visited");
  const create = vi.spyOn(toaster, "create");
  renderHint({ active: true, shopOpen: false });

  expect(create).not.toHaveBeenCalled();
});

it("skips the app opened from the home screen", () => {
  stubUserAgent(IPHONE_SAFARI);
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query) =>
      ({
        matches: query === "(display-mode: standalone)",
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
      }) as unknown as MediaQueryList,
  );
  visit("visited");
  const create = vi.spyOn(toaster, "create");
  renderHint({ active: true, shopOpen: false });

  expect(create).not.toHaveBeenCalled();
});

it("opens the browser's install dialog once its prompt arrives", async () => {
  visit("visited");
  const create = vi.spyOn(toaster, "create");
  renderHint({ active: true, shopOpen: false });
  expect(create).not.toHaveBeenCalled();

  const { event, prompt } = dispatchInstallPrompt();
  expect(event.defaultPrevented).toBe(true);
  expect(await screen.findByText(HINT)).toBeVisible();

  await userEvent.click(screen.getByRole("button", { name: "追加する" }));
  expect(prompt).toHaveBeenCalledTimes(1);
});

it("closes the hint once the app is installed", async () => {
  visit("visited");
  renderHint({ active: true, shopOpen: false });
  dispatchInstallPrompt();
  expect(await screen.findByText(HINT)).toBeVisible();

  act(() => {
    window.dispatchEvent(new Event("appinstalled"));
  });
  await waitFor(() => expect(screen.queryByText(HINT)).not.toBeInTheDocument());
});

it("leaves the admin app's install prompt to the browser", () => {
  visit("visited");
  const create = vi.spyOn(toaster, "create");
  history.pushState(null, "", "/admin/");
  const { event } = dispatchInstallPrompt();
  history.pushState(null, "", "/");
  renderHint({ active: true, shopOpen: false });

  expect(event.defaultPrevented).toBe(false);
  expect(create).not.toHaveBeenCalled();
});
