import {
  evaluateSpring,
  REDUCED_MOTION_SPRING_CONFIG,
} from "@/features/shops/mobile-sheet-physics.ts";
import { MobileSheet } from "@/features/shops/mobile-sheet.tsx";
import { makeShop, rankShops } from "@/test/fixtures.ts";
import { renderWithProviders } from "@/test/render.tsx";
import { server } from "@/test/server.ts";
import { act, fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { createRef } from "react";
import { MemoryRouter } from "react-router";
import { VirtuosoMockContext } from "react-virtuoso";
import { beforeEach, describe, expect, it, vi } from "vitest";

const SHOPS = [
  makeShop({ name: "中華そば むぎすけ", eaten: true, rate: 80 }),
  makeShop({ name: "煮干しラーメン 二番" }),
];
const RANKED_SHOPS = rankShops(SHOPS);

interface SheetLayoutStub {
  setHeights: (sheetHeight: number, footerHeight?: number) => void;
}

function stubSheetLayout(
  initialSheetHeight = 828,
  initialFooterHeight = 56,
): SheetLayoutStub {
  let sheetHeight = initialSheetHeight;
  let footerHeight = initialFooterHeight;

  const setHeights = (
    nextSheetHeight: number,
    nextFooterHeight = footerHeight,
  ) => {
    sheetHeight = nextSheetHeight;
    footerHeight = nextFooterHeight;
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      value: sheetHeight + 16,
    });
  };
  setHeights(initialSheetHeight, initialFooterHeight);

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

  return { setHeights };
}

function dispatchTouch(
  target: EventTarget,
  type: "touchstart" | "touchmove" | "touchend" | "touchcancel",
  touches: Array<{ id: number; x: number; y: number }>,
  cancelable = true,
) {
  const event = new Event(type, { bubbles: true, cancelable });
  const touchList = touches.map((t) => ({
    identifier: t.id,
    clientX: t.x,
    clientY: t.y,
    pageX: t.x,
    pageY: t.y,
  }));
  Object.defineProperty(event, "touches", { value: touchList });
  Object.defineProperty(event, "changedTouches", { value: touchList });
  target.dispatchEvent(event);
  return event;
}

function parseTranslateY(el: HTMLElement): number {
  const match =
    /translate3d\(0(?:px)?,\s*(-?\d+(?:\.\d+)?)px,\s*0(?:px)?\)/.exec(
      el.style.transform,
    );
  if (!match) {
    throw new Error(`Unexpected transform: ${el.style.transform}`);
  }
  return Number(match[1]);
}

describe("MobileSheet", () => {
  let nowMs = 1000;
  let rafQueue = new Map<number, FrameRequestCallback>();

  function runFrame(advanceMs = 16) {
    nowMs += advanceMs;
    const entries = Array.from(rafQueue.entries());
    rafQueue.clear();
    for (const [, cb] of entries) {
      cb(nowMs);
    }
  }

  function settleSpring(maxFrames = 60) {
    act(() => {
      for (let i = 0; i < maxFrames && rafQueue.size > 0; i++) {
        runFrame(16);
      }
    });
  }

  beforeEach(() => {
    nowMs = 1000;
    rafQueue = new Map<number, FrameRequestCallback>();
    let nextRafId = 1;
    vi.spyOn(performance, "now").mockImplementation(() => nowMs);
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      const id = nextRafId++;
      rafQueue.set(id, cb);
      return id;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => {
      rafQueue.delete(id);
    });
    server.use(
      http.get("/api/v1/shops", () => HttpResponse.json({ shops: SHOPS })),
      http.get("/api/v1/meal-records", () =>
        HttpResponse.json({ mealRecords: [] }),
      ),
      http.get("/api/v1/shops/:id/meal-records", () =>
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
          <div ref={hostRef}>
            <div data-map-sheet-control="" />
          </div>
          <MobileSheet
            shop={undefined}
            sortedShops={RANKED_SHOPS}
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

    expect(
      document.documentElement.style.getPropertyValue(
        "--nm-mobile-sheet-offset",
      ),
    ).toBe("");
    expect(hostRef.current?.style.cssText).toBe("");
    expect(
      hostRef.current?.querySelector<HTMLElement>("[data-map-sheet-control]")
        ?.style.transform,
    ).toBe("translate3d(0, -56px, 0)");

    fireEvent.click(screen.getByRole("button", { name: "この地図の範囲内" }));
    expect(onInViewportChange).toHaveBeenCalledWith(true);
    expect(sheet).toHaveAttribute("data-detent", "collapsed");

    fireEvent.click(screen.getByText(/件 \/ SHOPS/));
    settleSpring();
    expect(sheet).toHaveAttribute("data-detent", "half");
    expect(await screen.findByText("中華そば むぎすけ")).toBeInTheDocument();
    const list = sheet.querySelector('[data-mobile-sheet="scroller"]');
    expect(list).not.toHaveAttribute("inert");

    fireEvent.click(screen.getByRole("button", { name: "パネルを広げる" }));
    settleSpring();
    expect(sheet).toHaveAttribute("data-detent", "full");
    fireEvent.click(screen.getByRole("button", { name: "パネルを下げる" }));
    settleSpring();
    expect(sheet).toHaveAttribute("data-detent", "collapsed");
    // The rows are below the screen edge again: the keyboard must not reach them.
    expect(list).toHaveAttribute("inert");
  });

  it("offers the matches off the map from the count bar of a collapsed sheet, in place of the about link", async () => {
    stubSheetLayout(828, 56);
    const onShowOutside = vi.fn();
    const hostRef = createRef<HTMLDivElement>();
    const sheetWith = (outsideCount: number) => (
      <MemoryRouter initialEntries={["/search"]}>
        <VirtuosoMockContext.Provider
          value={{ viewportHeight: 800, itemHeight: 96 }}
        >
          <div ref={hostRef} />
          <MobileSheet
            shop={undefined}
            sortedShops={RANKED_SHOPS}
            outsideCount={outsideCount}
            onShowOutside={onShowOutside}
            inViewport
            onInViewportChange={() => {}}
            onAdminEdit={() => {}}
            onSelect={() => {}}
            onClose={() => {}}
            mapControlsHostRef={hostRef}
          />
        </VirtuosoMockContext.Provider>
      </MemoryRouter>
    );

    const { rerender } = renderWithProviders(sheetWith(3));
    const sheet = document.querySelector('[data-mobile-sheet="container"]')!;
    expect(sheet).toHaveAttribute("data-detent", "collapsed");

    fireEvent.click(
      await screen.findByRole("button", {
        name: "地図の外に3件、地図を動かして表示",
      }),
    );
    expect(onShowOutside).toHaveBeenCalledOnce();
    // The press moves the map, not the sheet.
    expect(sheet).toHaveAttribute("data-detent", "collapsed");
    expect(
      screen.queryByRole("link", { name: "このサイトについて" }),
    ).not.toBeInTheDocument();

    rerender(sheetWith(0));
    expect(
      screen.queryByRole("button", { name: /地図の外に/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "このサイトについて" }),
    ).toBeInTheDocument();
  });

  it("uses peek, half, and full detents in detail mode without collapsed slicing", () => {
    stubSheetLayout(828, 56);
    const onClose = vi.fn();

    renderWithProviders(
      <MemoryRouter initialEntries={["/search"]}>
        <MobileSheet
          shop={SHOPS[0]}
          sortedShops={RANKED_SHOPS}
          onAdminEdit={() => {}}
          onSelect={() => {}}
          onClose={onClose}
        />
      </MemoryRouter>,
    );

    const sheet = document.querySelector('[data-mobile-sheet="container"]')!;
    expect(sheet).toHaveAttribute("data-detent", "peek");

    fireEvent.click(screen.getByRole("button", { name: "パネルを広げる" }));
    settleSpring();
    expect(sheet).toHaveAttribute("data-detent", "half");

    fireEvent.click(screen.getByRole("button", { name: "パネルを広げる" }));
    settleSpring();
    expect(sheet).toHaveAttribute("data-detent", "full");

    fireEvent.click(screen.getByRole("button", { name: "パネルを下げる" }));
    settleSpring();
    expect(sheet).toHaveAttribute("data-detent", "peek");

    fireEvent.click(screen.getByRole("button", { name: "閉じる" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("lets Virtuoso list scroll up without dragging sheet when scrolled down at full", async () => {
    stubSheetLayout(651, 56);
    vi.stubGlobal("CSS", {
      supports: (prop: string, value: string) =>
        prop === "touch-action" && value === "pan-down",
    });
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
            sortedShops={rankShops(manyShops)}
            onAdminEdit={() => {}}
            onSelect={() => {}}
            onClose={() => {}}
          />
        </VirtuosoMockContext.Provider>
      </MemoryRouter>,
    );

    await screen.findByText(/件 \/ SHOPS/);
    fireEvent.click(screen.getByText(/件 \/ SHOPS/));
    settleSpring();
    fireEvent.click(screen.getByRole("button", { name: "パネルを広げる" }));
    settleSpring();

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
    dispatchTouch(item, "touchstart", [{ id: 1, x: 180, y: 300 }]);
    const moveEvent = dispatchTouch(item, "touchmove", [
      { id: 1, x: 180, y: 340 },
    ]);
    expect(moveEvent.defaultPrevented).toBe(false);
    expect(sheet.style.transform).toBe("translate3d(0, 0px, 0)");
  });

  it("keeps the detail scroller scrollable after transitioning from an expanded Virtuoso list", async () => {
    stubSheetLayout(651, 56);
    vi.stubGlobal("CSS", {
      supports: () => false,
    });

    const renderSheet = (shop: (typeof SHOPS)[number] | undefined) => (
      <MemoryRouter initialEntries={["/search"]}>
        <VirtuosoMockContext.Provider
          value={{ viewportHeight: 500, itemHeight: 80 }}
        >
          <MobileSheet
            shop={shop}
            sortedShops={RANKED_SHOPS}
            onAdminEdit={() => {}}
            onSelect={() => {}}
            onClose={() => {}}
          />
        </VirtuosoMockContext.Provider>
      </MemoryRouter>
    );

    const { rerender } = renderWithProviders(renderSheet(undefined));
    await screen.findByText(/件 \/ SHOPS/);
    fireEvent.click(screen.getByText(/件 \/ SHOPS/));
    settleSpring();
    expect(await screen.findByText("中華そば むぎすけ")).toBeInTheDocument();

    rerender(renderSheet(SHOPS[0]));
    settleSpring();
    expect(
      document.querySelector('[data-mobile-sheet="container"]'),
    ).toHaveAttribute("data-detent", "peek");
    fireEvent.click(screen.getByRole("button", { name: "パネルを広げる" }));
    settleSpring();
    fireEvent.click(screen.getByRole("button", { name: "パネルを広げる" }));
    settleSpring();

    const sheet = document.querySelector<HTMLElement>(
      '[data-mobile-sheet="container"]',
    )!;
    const detailScroller = document.querySelector<HTMLElement>(
      '[data-mobile-sheet="scroller"]',
    )!;
    expect(sheet).toHaveAttribute("data-detent", "full");
    expect(detailScroller.style.touchAction).toBe("pan-y");

    const heading = screen.getByRole("heading", { name: "中華そば むぎすけ" });
    dispatchTouch(heading, "touchstart", [{ id: 1, x: 180, y: 400 }]);
    const upwardScroll = dispatchTouch(heading, "touchmove", [
      { id: 1, x: 180, y: 340 },
    ]);
    expect(upwardScroll.defaultPrevented).toBe(false);
    expect(parseTranslateY(sheet)).toBe(0);
    rerender(renderSheet(SHOPS[1]));
    settleSpring();
    expect(sheet).toHaveAttribute("data-detent", "peek");
    rerender(renderSheet(undefined));
    settleSpring();
    expect(sheet).toHaveAttribute("data-detent", "half");
  });

  it("falls back to pan-y on browsers without touch-action pan-down support instead of staying stuck on none", () => {
    stubSheetLayout(828, 56);
    vi.stubGlobal("CSS", {
      supports: () => false,
    });

    renderWithProviders(
      <MemoryRouter initialEntries={["/search"]}>
        <MobileSheet
          shop={SHOPS[0]}
          sortedShops={RANKED_SHOPS}
          onAdminEdit={() => {}}
          onSelect={() => {}}
          onClose={() => {}}
        />
      </MemoryRouter>,
    );

    const scroller = document.querySelector<HTMLElement>(
      '[data-mobile-sheet="scroller"]',
    )!;
    expect(scroller.style.touchAction).toBe("none");

    fireEvent.click(screen.getByRole("button", { name: "パネルを広げる" }));
    settleSpring();
    fireEvent.click(screen.getByRole("button", { name: "パネルを広げる" }));
    settleSpring();
    expect(scroller.style.touchAction).toBe("pan-y");
  });

  it("snaps cleanly to a detent when a second finger interrupts a drag or touchcancel fires", async () => {
    stubSheetLayout(828, 56);

    renderWithProviders(
      <MemoryRouter initialEntries={["/search"]}>
        <MobileSheet
          shop={undefined}
          sortedShops={RANKED_SHOPS}
          onAdminEdit={() => {}}
          onSelect={() => {}}
          onClose={() => {}}
        />
      </MemoryRouter>,
    );

    await screen.findByText(/件 \/ SHOPS/);
    const sheet = document.querySelector<HTMLElement>(
      '[data-mobile-sheet="container"]',
    )!;
    const header = document.querySelector<HTMLElement>(
      '[data-mobile-sheet="header"]',
    )!;
    const collapsedY = parseTranslateY(sheet);

    act(() => {
      dispatchTouch(header, "touchstart", [{ id: 1, x: 180, y: 740 }]);
      dispatchTouch(header, "touchmove", [{ id: 1, x: 180, y: 620 }]);
    });
    expect(parseTranslateY(sheet)).toBeLessThan(collapsedY);

    act(() => {
      dispatchTouch(header, "touchmove", [
        { id: 1, x: 180, y: 620 },
        { id: 2, x: 90, y: 200 },
      ]);
      dispatchTouch(header, "touchend", []);
    });
    settleSpring();
    expect(parseTranslateY(sheet)).toBe(collapsedY);
    expect(sheet).toHaveAttribute("data-detent", "collapsed");

    // touchcancel settles to nearest detent instead of flicking across detents.
    act(() => {
      dispatchTouch(header, "touchstart", [{ id: 1, x: 180, y: 740 }]);
      dispatchTouch(header, "touchmove", [{ id: 1, x: 180, y: 680 }]);
      dispatchTouch(header, "touchcancel", []);
    });
    settleSpring();
    expect(parseTranslateY(sheet)).toBe(collapsedY);
    expect(sheet).toHaveAttribute("data-detent", "collapsed");
  });

  it("applies a resize that occurred during touch once the gesture ends", async () => {
    const layout = stubSheetLayout(828, 56);

    renderWithProviders(
      <MemoryRouter initialEntries={["/search"]}>
        <MobileSheet
          shop={undefined}
          sortedShops={RANKED_SHOPS}
          onAdminEdit={() => {}}
          onSelect={() => {}}
          onClose={() => {}}
        />
      </MemoryRouter>,
    );

    await screen.findByText(/件 \/ SHOPS/);
    const sheet = document.querySelector<HTMLElement>(
      '[data-mobile-sheet="container"]',
    )!;
    const header = document.querySelector<HTMLElement>(
      '[data-mobile-sheet="header"]',
    )!;
    expect(parseTranslateY(sheet)).toBe(716);

    act(() => {
      dispatchTouch(header, "touchstart", [{ id: 1, x: 180, y: 740 }]);
      layout.setHeights(344, 56);
      window.dispatchEvent(new Event("resize"));
      dispatchTouch(header, "touchend", []);
    });

    expect(parseTranslateY(sheet)).toBe(344 - 112);
  });

  it("expands from collapsed on short screens without half and syncs state when detail omits half", async () => {
    const layout = stubSheetLayout(304, 56);

    const renderSheet = (shop: (typeof SHOPS)[number] | undefined) => (
      <MemoryRouter initialEntries={["/search"]}>
        <VirtuosoMockContext.Provider
          value={{ viewportHeight: 240, itemHeight: 80 }}
        >
          <MobileSheet
            shop={shop}
            sortedShops={RANKED_SHOPS}
            onAdminEdit={() => {}}
            onSelect={() => {}}
            onClose={() => {}}
          />
        </VirtuosoMockContext.Provider>
      </MemoryRouter>
    );

    const { rerender } = renderWithProviders(renderSheet(undefined));
    await screen.findByText(/件 \/ SHOPS/);
    const sheet = document.querySelector<HTMLElement>(
      '[data-mobile-sheet="container"]',
    )!;
    expect(sheet).toHaveAttribute("data-detent", "collapsed");

    fireEvent.click(screen.getByText(/件 \/ SHOPS/));
    settleSpring();
    expect(sheet).toHaveAttribute("data-detent", "full");

    // On 359 px sheet height (375 px viewport), list has half but detail omits half.
    fireEvent.click(screen.getByRole("button", { name: "パネルを下げる" }));
    settleSpring();
    layout.setHeights(359, 56);
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    fireEvent.click(screen.getByText(/件 \/ SHOPS/));
    settleSpring();
    expect(sheet).toHaveAttribute("data-detent", "half");

    rerender(renderSheet(SHOPS[0]));
    await act(async () => {
      await Promise.resolve();
    });
    settleSpring();
    expect(sheet).toHaveAttribute("data-detent", "peek");

    fireEvent.click(screen.getByRole("button", { name: "パネルを広げる" }));
    settleSpring();
    expect(sheet).toHaveAttribute("data-detent", "full");
  });

  async function renderListForDrag() {
    const layout = stubSheetLayout(828, 56);
    renderWithProviders(
      <MemoryRouter initialEntries={["/search"]}>
        <MobileSheet
          shop={undefined}
          sortedShops={RANKED_SHOPS}
          onAdminEdit={() => {}}
          onSelect={() => {}}
          onClose={() => {}}
        />
      </MemoryRouter>,
    );

    await screen.findByText(/件 \/ SHOPS/);
    const sheet = document.querySelector<HTMLElement>(
      '[data-mobile-sheet="container"]',
    )!;
    const header = document.querySelector<HTMLElement>(
      '[data-mobile-sheet="header"]',
    )!;
    return { layout, sheet, header };
  }

  it.each(["mouse", "touch"])(
    "settles a %s drag on window blur and ignores late moves after a resize",
    async (kind) => {
      const { layout, sheet, header } = await renderListForDrag();
      const move = (y: number) => {
        if (kind === "touch") {
          dispatchTouch(header, "touchmove", [{ id: 1, x: 180, y }]);
        } else {
          fireEvent.pointerMove(window, {
            pointerId: 1,
            clientX: 180,
            clientY: y,
          });
        }
      };
      act(() => {
        if (kind === "touch") {
          dispatchTouch(header, "touchstart", [{ id: 1, x: 180, y: 740 }]);
        } else {
          fireEvent.pointerDown(header, {
            button: 0,
            pointerId: 1,
            pointerType: "mouse",
            clientX: 180,
            clientY: 740,
          });
        }
        move(620);
      });
      const dragged = parseTranslateY(sheet);
      expect(dragged).toBeLessThan(716);
      act(() => {
        header.dispatchEvent(new FocusEvent("blur", { bubbles: true }));
        move(600);
      });
      expect(parseTranslateY(sheet)).toBeLessThan(dragged);

      act(() => {
        layout.setHeights(760, 56);
        window.dispatchEvent(new Event("resize"));
        window.dispatchEvent(new FocusEvent("blur"));
      });
      expect(sheet).toHaveAttribute("data-detent", "collapsed");
      expect(parseTranslateY(sheet)).toBe(760 - 112);
      act(() => move(90));
      expect(parseTranslateY(sheet)).toBe(760 - 112);
      act(() => {
        layout.setHeights(828, 56);
        window.dispatchEvent(new Event("resize"));
      });
      expect(parseTranslateY(sheet)).toBe(716);
    },
  );

  it.each([
    ["touch", "pen"],
    ["touch", "mouse"],
    ["pen", "touch"],
    ["pen", "mouse"],
    ["mouse", "touch"],
    ["mouse", "pen"],
  ] as const)(
    "does not let %s drag be taken over by %s",
    async (first, second) => {
      const { sheet, header } = await renderListForDrag();

      function send(
        kind: "touch" | "pen" | "mouse",
        action: "down" | "move" | "up",
        y: number,
      ) {
        const id = kind === first ? 1 : 2;
        if (kind === "touch") {
          const type = {
            down: "touchstart",
            move: "touchmove",
            up: "touchend",
          } as const;
          dispatchTouch(
            header,
            type[action],
            action === "up" ? [] : [{ id, x: 170, y }],
          );
        } else {
          const event = {
            pointerType: kind,
            pointerId: id,
            button: 0,
            clientX: 170,
            clientY: y,
          };
          if (action === "down") {
            fireEvent.pointerDown(header, event);
          } else if (action === "move") {
            fireEvent.pointerMove(window, event);
          } else {
            fireEvent.pointerUp(window, event);
          }
        }
      }

      act(() => {
        send(first, "down", 730);
        send(first, "move", 615);
      });
      const dragged = parseTranslateY(sheet);
      expect(dragged).toBeLessThan(716);
      act(() => {
        send(second, "down", 680);
        send(second, "move", 100);
        send(second, "up", 100);
      });
      expect(parseTranslateY(sheet)).toBe(dragged);
      act(() => send(first, "move", 520));
      expect(parseTranslateY(sheet)).toBeLessThan(dragged);
      act(() => send(first, "up", 520));
      settleSpring();
      const settled = parseTranslateY(sheet);
      act(() => send(first, "move", 740));
      expect(parseTranslateY(sheet)).toBe(settled);
    },
  );

  it.each([0, -0.5])(
    "waits for a cancelable move at scrollTop %s before handing a native scroll to the sheet",
    async (scrollTop) => {
      const { sheet } = await renderListForDrag();
      fireEvent.click(screen.getByText(/件 \/ SHOPS/));
      settleSpring();
      fireEvent.click(screen.getByRole("button", { name: "パネルを広げる" }));
      settleSpring();
      expect(sheet).toHaveAttribute("data-detent", "full");
      const scroller = document.querySelector<HTMLElement>(
        '[data-mobile-sheet="scroller"]',
      )!;
      const finger = (y: number) => [{ id: 1, x: 150, y }];
      scroller.scrollTop = 28;
      fireEvent.scroll(scroller);
      dispatchTouch(scroller, "touchstart", finger(240));

      scroller.scrollTop = scrollTop;
      fireEvent.scroll(scroller);
      const native = dispatchTouch(scroller, "touchmove", finger(290), false);
      expect(native.defaultPrevented).toBe(false);
      expect(parseTranslateY(sheet)).toBe(0);
      dispatchTouch(scroller, "touchmove", finger(320), false);
      expect(parseTranslateY(sheet)).toBe(0);

      const handoff = dispatchTouch(scroller, "touchmove", finger(330));
      expect(handoff.defaultPrevented).toBe(true);
      expect(parseTranslateY(sheet)).toBe(0);
      dispatchTouch(scroller, "touchmove", finger(375));
      expect(parseTranslateY(sheet)).toBe(45);
      act(() => {
        dispatchTouch(scroller, "touchcancel", []);
      });
      settleSpring();
      expect(parseTranslateY(sheet)).toBe(0);
    },
  );

  it("detaches window pointer listeners if the sheet becomes hidden mid-drag", async () => {
    stubSheetLayout(828, 56);
    const removeSpy = vi.spyOn(window, "removeEventListener");

    const renderSheet = (hidden: boolean) => (
      <MemoryRouter initialEntries={["/search"]}>
        <MobileSheet
          hidden={hidden}
          shop={undefined}
          sortedShops={RANKED_SHOPS}
          onAdminEdit={() => {}}
          onSelect={() => {}}
          onClose={() => {}}
        />
      </MemoryRouter>
    );

    const { rerender } = renderWithProviders(renderSheet(false));
    await screen.findByText(/件 \/ SHOPS/);
    const header = document.querySelector<HTMLElement>(
      '[data-mobile-sheet="header"]',
    )!;

    act(() => {
      header.dispatchEvent(
        new MouseEvent("pointerdown", {
          bubbles: true,
          button: 0,
          clientX: 180,
          clientY: 740,
        }),
      );
    });

    removeSpy.mockClear();
    rerender(renderSheet(true));

    expect(removeSpy).toHaveBeenCalledWith("pointermove", expect.any(Function));
    expect(removeSpy).toHaveBeenCalledWith("pointerup", expect.any(Function));
    expect(removeSpy).toHaveBeenCalledWith(
      "pointercancel",
      expect.any(Function),
    );
  });

  it("clamps animated springs at y = 0 and retargets in-flight springs on resize without teleporting", async () => {
    const layout = stubSheetLayout(500, 56);
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
      })),
    );

    renderWithProviders(
      <MemoryRouter initialEntries={["/search"]}>
        <MobileSheet
          shop={SHOPS[0]}
          sortedShops={RANKED_SHOPS}
          onAdminEdit={() => {}}
          onSelect={() => {}}
          onClose={() => {}}
        />
      </MemoryRouter>,
    );

    const sheet = document.querySelector<HTMLElement>(
      '[data-mobile-sheet="container"]',
    )!;
    const header = document.querySelector<HTMLElement>(
      '[data-mobile-sheet="header"]',
    )!;

    fireEvent.click(screen.getByRole("button", { name: "パネルを広げる" }));
    runFrame(32);
    const midFlightY = parseTranslateY(sheet);
    expect(midFlightY).toBeGreaterThan(0);

    layout.setHeights(828, 56);
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(rafQueue.size).toBeGreaterThan(0);
    expect(parseTranslateY(sheet)).toBeCloseTo(midFlightY, 0);

    for (let i = 0; i < 60 && rafQueue.size > 0; i++) {
      runFrame(16);
    }
    fireEvent.click(screen.getByRole("button", { name: "パネルを広げる" }));
    for (let i = 0; i < 60 && rafQueue.size > 0; i++) {
      runFrame(16);
    }
    expect(parseTranslateY(sheet)).toBe(0);

    act(() => {
      dispatchTouch(header, "touchstart", [{ id: 1, x: 180, y: 80 }]);
      nowMs += 16;
      dispatchTouch(header, "touchmove", [{ id: 1, x: 180, y: 120 }]);
      nowMs += 16;
      dispatchTouch(header, "touchmove", [{ id: 1, x: 180, y: 95 }]);
      nowMs += 16;
      dispatchTouch(header, "touchmove", [{ id: 1, x: 180, y: 40 }]);
      dispatchTouch(header, "touchend", []);
    });

    for (let i = 0; i < 40 && rafQueue.size > 0; i++) {
      runFrame(16);
      expect(parseTranslateY(sheet)).toBeGreaterThanOrEqual(0);
    }
    expect(parseTranslateY(sheet)).toBe(0);
  });

  it("glides smoothly across intermediate frames instead of teleporting on touchend when prefers-reduced-motion is enabled, and reveals rows on frame 1 of drag", async () => {
    stubSheetLayout(828, 56);
    renderWithProviders(
      <MemoryRouter initialEntries={["/search"]}>
        <VirtuosoMockContext.Provider
          value={{ viewportHeight: 800, itemHeight: 96 }}
        >
          <MobileSheet
            shop={undefined}
            sortedShops={RANKED_SHOPS}
            onAdminEdit={() => {}}
            onSelect={() => {}}
            onClose={() => {}}
          />
        </VirtuosoMockContext.Provider>
      </MemoryRouter>,
    );

    await screen.findByText(/件 \/ SHOPS/);
    expect(screen.queryByText("中華そば むぎすけ")).not.toBeInTheDocument();

    const sheet = document.querySelector<HTMLElement>(
      '[data-mobile-sheet="container"]',
    )!;
    const header = document.querySelector<HTMLElement>(
      '[data-mobile-sheet="header"]',
    )!;

    dispatchTouch(header, "touchstart", [{ id: 1, x: 180, y: 740 }]);
    nowMs += 16;
    let committedBeforeTouchMoveReturned = false;
    const verifySyncCommitOnMove = () => {
      committedBeforeTouchMoveReturned =
        screen.queryByText("中華そば むぎすけ") !== null;
    };
    sheet.addEventListener("touchmove", verifySyncCommitOnMove);
    dispatchTouch(header, "touchmove", [{ id: 1, x: 180, y: 730 }]);
    sheet.removeEventListener("touchmove", verifySyncCommitOnMove);
    expect(committedBeforeTouchMoveReturned).toBe(true);

    act(() => {
      nowMs += 16;
      dispatchTouch(header, "touchmove", [{ id: 1, x: 180, y: 650 }]);
      dispatchTouch(header, "touchend", []);
    });

    const releaseY = parseTranslateY(sheet);
    expect(releaseY).toBeGreaterThan(600);
    expect(rafQueue.size).toBe(1);

    const observed: number[] = [releaseY];
    act(() => {
      for (let i = 0; i < 40 && rafQueue.size > 0; i++) {
        runFrame(16);
        observed.push(parseTranslateY(sheet));
      }
    });

    expect(observed.length).toBeGreaterThan(8);
    for (let i = 1; i < observed.length; i++) {
      expect(observed[i]).toBeLessThanOrEqual(observed[i - 1]);
    }
    expect(sheet).toHaveAttribute("data-detent", "half");
    expect(observed[observed.length - 1]).toBe(425);
  });

  it("drives compositor Element.animate keyframes, syncs map controls including late mounts, and prioritizes WAAPI currentTime under start delays", async () => {
    stubSheetLayout(828, 56);
    const hostRef = createRef<HTMLDivElement>();

    interface MockAnimRecord {
      target: Element;
      keyframes: Keyframe[];
      options: KeyframeAnimationOptions;
      anim: {
        currentTime: number | null;
        playState: AnimationPlayState;
        onfinish: (() => void) | null;
        cancel: ReturnType<typeof vi.fn>;
      };
    }
    const records: MockAnimRecord[] = [];
    Object.defineProperty(HTMLElement.prototype, "animate", {
      configurable: true,
      writable: true,
      value: function (
        this: HTMLElement,
        keyframes: Keyframe[],
        options: KeyframeAnimationOptions,
      ) {
        const anim = {
          currentTime: 0 as number | null,
          playState: "running" as AnimationPlayState,
          onfinish: null as (() => void) | null,
          cancel: vi.fn(() => {
            anim.playState = "idle";
          }),
        };
        records.push({ target: this, keyframes, options, anim });
        return anim;
      },
    });
    const cleanupAnimate = () => {
      delete (HTMLElement.prototype as Partial<HTMLElement>).animate;
      vi.useRealTimers();
    };

    try {
      renderWithProviders(
        <MemoryRouter initialEntries={["/search"]}>
          <div ref={hostRef}>
            <div data-map-sheet-control="" />
          </div>
          <MobileSheet
            shop={undefined}
            sortedShops={RANKED_SHOPS}
            onAdminEdit={() => {}}
            onSelect={() => {}}
            onClose={() => {}}
            mapControlsHostRef={hostRef}
          />
        </MemoryRouter>,
      );

      await screen.findByText(/件 \/ SHOPS/);
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const sheet = document.querySelector<HTMLElement>(
        '[data-mobile-sheet="container"]',
      )!;
      const header = document.querySelector<HTMLElement>(
        '[data-mobile-sheet="header"]',
      )!;
      const mapCtrl = hostRef.current!.querySelector<HTMLElement>(
        "[data-map-sheet-control]",
      )!;

      fireEvent.click(screen.getByText(/件 \/ SHOPS/));
      expect(records).toHaveLength(2);
      expect(records[0].target).toBe(sheet);
      expect(records[1].target).toBe(mapCtrl);
      expect(records[0].options.easing).toBe("linear");
      const firstDuration = Number(records[0].options.duration);
      expect(firstDuration).toBeGreaterThan(100);
      expect(records[0].keyframes.length).toBeGreaterThan(15);

      records[0].anim.currentTime = 90;
      const lateAttribution = document.createElement("div");
      lateAttribution.className = "maplibregl-ctrl-bottom-left";
      await act(async () => {
        hostRef.current!.appendChild(lateAttribution);
        await Promise.resolve();
      });
      expect(records).toHaveLength(3);
      expect(records[2].target).toBe(lateAttribution);
      expect(Number(records[2].options.duration)).toBeCloseTo(
        firstDuration - 90,
        1,
      );

      nowMs += 90;
      act(() => {
        dispatchTouch(header, "touchstart", [{ id: 1, x: 180, y: 500 }]);
        dispatchTouch(header, "touchend", []);
      });
      expect(records[0].anim.cancel).toHaveBeenCalledTimes(1);
      expect(records[1].anim.cancel).toHaveBeenCalledTimes(1);
      expect(records[2].anim.cancel).toHaveBeenCalledTimes(1);

      const settleToHalf = records.filter((r) => r.target === sheet).pop()!;
      act(() => {
        settleToHalf.anim.onfinish?.();
      });
      expect(parseTranslateY(sheet)).toBe(425);

      records.length = 0;
      fireEvent.click(screen.getByRole("button", { name: "パネルを広げる" }));
      expect(records).toHaveLength(1);
      expect(records[0].target).toBe(sheet);
      const fullDuration = Number(records[0].options.duration);

      records[0].anim.currentTime = 40;
      nowMs += fullDuration + 32;
      act(() => {
        vi.advanceTimersByTime(Math.ceil(fullDuration) + 32);
      });
      expect(records[0].anim.cancel).not.toHaveBeenCalled();

      const expectedAt40ms = evaluateSpring({
        initialValue: 425,
        targetValue: 0,
        initialVelocity: 0,
        elapsedSec: 0.04,
        config: REDUCED_MOTION_SPRING_CONFIG,
      });

      records.length = 0;
      act(() => {
        window.dispatchEvent(new Event("resize"));
      });
      expect(records).toHaveLength(1);
      const retargetStartY = Number(
        /translate3d\(0,\s*(-?\d+(?:\.\d+)?)px,\s*0\)/.exec(
          String(records[0].keyframes[0].transform),
        )![1],
      );
      const secondStepY = Number(
        /translate3d\(0,\s*(-?\d+(?:\.\d+)?)px,\s*0\)/.exec(
          String(records[0].keyframes[1].transform),
        )![1],
      );
      expect(retargetStartY).toBeCloseTo(expectedAt40ms.value, 1);
      expect(retargetStartY - secondStepY).toBeGreaterThan(10);

      records[0].anim.currentTime = 20;
      act(() => {
        dispatchTouch(header, "touchstart", [{ id: 1, x: 180, y: 300 }]);
      });
      expect(records[0].anim.cancel).toHaveBeenCalledTimes(1);
      expect(parseTranslateY(sheet)).toBeLessThan(retargetStartY);
      expect(parseTranslateY(sheet)).toBeGreaterThan(100);
    } finally {
      cleanupAnimate();
    }
  });

  it("renders mobile list rows as keyboard-accessible buttons without breaking post-drag click suppression", async () => {
    stubSheetLayout(828, 56);
    const onSelect = vi.fn();

    renderWithProviders(
      <MemoryRouter initialEntries={["/search"]}>
        <VirtuosoMockContext.Provider
          value={{ viewportHeight: 800, itemHeight: 96 }}
        >
          <MobileSheet
            shop={undefined}
            sortedShops={RANKED_SHOPS}
            onAdminEdit={() => {}}
            onSelect={onSelect}
            onClose={() => {}}
          />
        </VirtuosoMockContext.Provider>
      </MemoryRouter>,
    );

    await screen.findByText(/件 \/ SHOPS/);
    fireEvent.click(screen.getByText(/件 \/ SHOPS/));
    settleSpring();

    const firstRow = await screen.findByRole("button", {
      name: /中華そば むぎすけ/,
    });
    const secondRow = screen.getByRole("button", {
      name: /煮干しラーメン 二番/,
    });
    expect(firstRow.tagName).toBe("BUTTON");
    expect(firstRow).toHaveAttribute("type", "button");
    expect(firstRow.querySelector("button, a")).toBeNull();

    firstRow.focus();
    await userEvent.keyboard("{Enter}");
    expect(onSelect).toHaveBeenLastCalledWith(SHOPS[0].id);

    secondRow.focus();
    await userEvent.keyboard(" ");
    expect(onSelect).toHaveBeenLastCalledWith(SHOPS[1].id);

    // Dragging the sheet from a row suppresses the trailing click.
    onSelect.mockClear();
    act(() => {
      dispatchTouch(firstRow, "touchstart", [{ id: 1, x: 180, y: 500 }]);
      dispatchTouch(firstRow, "touchmove", [{ id: 1, x: 180, y: 420 }]);
      dispatchTouch(firstRow, "touchend", []);
    });
    fireEvent.click(firstRow);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("shows businessHoursHeadline right under the shop name in detail peek while keeping BusinessHoursSummary, and hides it for closed shops", () => {
    stubSheetLayout(828, 56);
    vi.useFakeTimers({
      now: new Date(2026, 10, 2, 12, 0, 0),
      toFake: ["Date"],
    });
    try {
      const openShop = makeShop({
        name: "営業中のラーメン店",
        businessHours: {
          kind: "weekly",
          days: [
            {
              day: "mon",
              periods: [{ opensAt: "11:00", closesAt: "15:00" }],
            },
          ],
        },
      });
      const afterHoursShop = makeShop({
        name: "準備中のラーメン店",
        businessHours: {
          kind: "weekly",
          days: [
            {
              day: "mon",
              periods: [{ opensAt: "18:00", closesAt: "22:00" }],
            },
          ],
        },
      });
      const unknownHoursShop = makeShop({ name: "時間不明の店" });
      const closedShop = makeShop({
        name: "閉店済みの店",
        closedAt: "2020-01-01",
      });

      const renderDetail = (shop: (typeof SHOPS)[number]) => (
        <MemoryRouter initialEntries={["/search"]}>
          <MobileSheet
            shop={shop}
            sortedShops={rankShops([shop])}
            onAdminEdit={() => {}}
            onSelect={() => {}}
            onClose={() => {}}
          />
        </MemoryRouter>
      );

      const { rerender } = renderWithProviders(renderDetail(openShop));
      const openHeading = screen.getByRole("heading", {
        name: "営業中のラーメン店",
      });
      expect(openHeading.nextElementSibling).toHaveTextContent(
        "営業中・15:00まで",
      );
      // BusinessHoursSummary remains in the HOURS section as an expandable button.
      expect(
        screen.getByRole("button", { name: "営業中・15:00まで" }),
      ).toBeInTheDocument();

      rerender(renderDetail(afterHoursShop));
      expect(
        screen.getByRole("heading", { name: "準備中のラーメン店" })
          .nextElementSibling,
      ).toHaveTextContent("営業時間外・次は18:00");

      rerender(renderDetail(unknownHoursShop));
      expect(
        screen.getByRole("heading", { name: "時間不明の店" })
          .nextElementSibling,
      ).toHaveTextContent("営業時間不明");

      rerender(renderDetail(closedShop));
      const closedHeading = screen.getByRole("heading", {
        name: "閉店済みの店",
      });
      expect(closedHeading.nextElementSibling).not.toHaveTextContent(
        /営業中|営業時間|不定休|臨時休業/,
      );
      expect(screen.queryByText("HOURS")).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});
