import { MobileSheet } from "@/features/shops/mobile-sheet.tsx";
import { makeShop } from "@/test/fixtures.ts";
import { renderWithProviders } from "@/test/render.tsx";
import { server } from "@/test/server.ts";
import { fireEvent, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { createRef } from "react";
import { MemoryRouter } from "react-router";
import { VirtuosoMockContext } from "react-virtuoso";
import { beforeEach, describe, expect, it, vi } from "vitest";

const SHOPS = [
  makeShop({ name: "中華そば むぎすけ", eaten: true, rate: 80 }),
  makeShop({ name: "煮干しラーメン 二番" }),
];

function stubSheetLayout(sheetHeight = 828, footerHeight = 56) {
  Object.defineProperty(window, "innerHeight", {
    configurable: true,
    value: sheetHeight + 16,
  });
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(
    function (this: HTMLElement) {
      if (this.getAttribute("data-mobile-sheet") === "container") {
        return sheetHeight;
      }
      if (
        this.style.visibility === "hidden" ||
        getComputedStyle(this).visibility === "hidden"
      ) {
        return footerHeight;
      }
      return 0;
    },
  );
}

describe("MobileSheet", () => {
  beforeEach(() => {
    server.use(
      http.get("/api/v1/shops", () => HttpResponse.json({ shops: SHOPS })),
      http.get("/api/v1/meal-records", () =>
        HttpResponse.json({ mealRecords: [] }),
      ),
    );
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockImplementation((query: string) => ({
        matches: query.includes("prefers-reduced-motion"),
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
      })),
    );
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    return () => {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    };
  });

  it("cycles detents via drag handle tap and expands list when tapping collapsed count bar", async () => {
    stubSheetLayout(828, 56);
    const onInViewportChange = vi.fn();
    const hostRef = createRef<HTMLDivElement>();

    renderWithProviders(
      <MemoryRouter initialEntries={["/search"]}>
        <VirtuosoMockContext.Provider
          value={{ viewportHeight: 800, itemHeight: 96 }}
        >
          <div ref={hostRef} />
          <MobileSheet
            shop={undefined}
            sortedShops={SHOPS}
            inViewport={false}
            onInViewportChange={onInViewportChange}
            onAdminEdit={() => {}}
            onSelect={() => {}}
            onClose={() => {}}
            mapControlsHostRef={hostRef}
          />
        </VirtuosoMockContext.Provider>
      </MemoryRouter>,
    );

    await screen.findByText(/件 \/ SHOPS/);
    const sheet = document.querySelector('[data-mobile-sheet="container"]')!;
    expect(sheet).toHaveAttribute("data-detent", "collapsed");

    // Offset is scoped to mapControlsHostRef, never mutating document.documentElement.
    expect(
      document.documentElement.style.getPropertyValue(
        "--nm-mobile-sheet-offset",
      ),
    ).toBe("");
    expect(
      hostRef.current?.style.getPropertyValue("--nm-mobile-sheet-offset"),
    ).toBe("56px");

    // Tapping the viewport toggle button must NOT expand the collapsed sheet.
    fireEvent.click(screen.getByRole("button", { name: "この地図の範囲内" }));
    expect(onInViewportChange).toHaveBeenCalledWith(true);
    expect(sheet).toHaveAttribute("data-detent", "collapsed");

    // Tapping the count label area expands the sheet to half and reveals list items.
    fireEvent.click(screen.getByText(/件 \/ SHOPS/));
    expect(sheet).toHaveAttribute("data-detent", "half");
    expect(await screen.findByText("中華そば むぎすけ")).toBeInTheDocument();

    // Tapping the handle advances half -> full -> collapsed.
    fireEvent.click(screen.getByRole("button", { name: "パネルを広げる" }));
    expect(sheet).toHaveAttribute("data-detent", "full");
    fireEvent.click(screen.getByRole("button", { name: "パネルを下げる" }));
    expect(sheet).toHaveAttribute("data-detent", "collapsed");
  });

  it("uses peek, half, and full detents in detail mode without collapsed slicing", () => {
    stubSheetLayout(828, 56);
    const onClose = vi.fn();

    renderWithProviders(
      <MemoryRouter initialEntries={["/search"]}>
        <MobileSheet
          shop={SHOPS[0]}
          sortedShops={SHOPS}
          onAdminEdit={() => {}}
          onSelect={() => {}}
          onClose={onClose}
        />
      </MemoryRouter>,
    );

    const sheet = document.querySelector('[data-mobile-sheet="container"]')!;
    expect(sheet).toHaveAttribute("data-detent", "peek");

    fireEvent.click(screen.getByRole("button", { name: "パネルを広げる" }));
    expect(sheet).toHaveAttribute("data-detent", "half");

    fireEvent.click(screen.getByRole("button", { name: "パネルを広げる" }));
    expect(sheet).toHaveAttribute("data-detent", "full");

    fireEvent.click(screen.getByRole("button", { name: "パネルを下げる" }));
    expect(sheet).toHaveAttribute("data-detent", "peek");

    fireEvent.click(screen.getByRole("button", { name: "閉じる" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("lets Virtuoso list scroll up without dragging sheet when scrolled down at full", async () => {
    stubSheetLayout(651, 56);
    const manyShops = Array.from({ length: 16 }, (_, i) =>
      makeShop({ name: `テスト麺屋${i}` }),
    );
    server.use(
      http.get("/api/v1/shops", () => HttpResponse.json({ shops: manyShops })),
    );

    renderWithProviders(
      <MemoryRouter initialEntries={["/search"]}>
        <VirtuosoMockContext.Provider
          value={{ viewportHeight: 500, itemHeight: 80 }}
        >
          <MobileSheet
            shop={undefined}
            sortedShops={manyShops}
            onAdminEdit={() => {}}
            onSelect={() => {}}
            onClose={() => {}}
          />
        </VirtuosoMockContext.Provider>
      </MemoryRouter>,
    );

    await screen.findByText(/件 \/ SHOPS/);
    fireEvent.click(screen.getByText(/件 \/ SHOPS/));
    fireEvent.click(screen.getByRole("button", { name: "パネルを広げる" }));

    const sheet = document.querySelector<HTMLElement>(
      '[data-mobile-sheet="container"]',
    )!;
    const scroller = document.querySelector<HTMLElement>(
      '[data-mobile-sheet="scroller"]',
    )!;
    expect(sheet).toHaveAttribute("data-detent", "full");
    expect(scroller.style.touchAction).toBe("pan-down");

    scroller.scrollTop = 200;
    fireEvent.scroll(scroller);
    expect(scroller.style.touchAction).toBe("pan-y");

    const item = await screen.findByText("テスト麺屋2");
    fireEvent.touchStart(item, {
      touches: [{ identifier: 1, clientX: 180, clientY: 300, pageX: 180, pageY: 300 }],
    });
    const moveEvent = new Event("touchmove", { bubbles: true, cancelable: true });
    Object.defineProperty(moveEvent, "touches", {
      value: [{ identifier: 1, clientX: 180, clientY: 340, pageX: 180, pageY: 340 }],
    });
    item.dispatchEvent(moveEvent);
    expect(moveEvent.defaultPrevented).toBe(false);
    expect(sheet.style.transform).toBe("translate3d(0, 0px, 0)");
  });
});
