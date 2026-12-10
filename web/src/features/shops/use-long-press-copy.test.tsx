import { toaster } from "@/components/ui/toaster.tsx";
import {
  LONG_PRESS_MS,
  useLongPressCopy,
} from "@/features/shops/use-long-press-copy.ts";
import { renderWithProviders } from "@/test/render.tsx";
import { Box } from "@chakra-ui/react";
import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

function Target({ name }: { name?: string }) {
  const props = useLongPressCopy(name);
  return (
    <Box as="h2" {...props}>
      {name || "(名称未設定)"}
    </Box>
  );
}

describe("useLongPressCopy", () => {
  let writeText: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    toaster.remove();
  });

  it("copies the shop name and shows a toast after a 500ms press", async () => {
    renderWithProviders(<Target name="中華そば 青葉" />);
    const heading = screen.getByRole("heading", { name: "中華そば 青葉" });

    fireEvent.pointerDown(heading, {
      pointerId: 1,
      pointerType: "touch",
      button: 0,
      clientX: 10,
      clientY: 10,
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LONG_PRESS_MS);
    });

    expect(writeText).toHaveBeenCalledWith("中華そば 青葉");
    expect(screen.getByText("店名をコピーしました")).toBeInTheDocument();

    // The native context menu fired right after a long press is suppressed.
    const suppressed = !fireEvent.contextMenu(heading);
    expect(suppressed).toBe(true);
  });

  it("does not copy on a short press", async () => {
    renderWithProviders(<Target name="中華そば 青葉" />);
    const heading = screen.getByRole("heading", { name: "中華そば 青葉" });

    fireEvent.pointerDown(heading, {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      clientX: 10,
      clientY: 10,
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LONG_PRESS_MS - 50);
    });
    fireEvent.pointerUp(heading, { pointerId: 1 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });

    expect(writeText).not.toHaveBeenCalled();
  });

  it("cancels when the pointer moves beyond the drag tolerance", async () => {
    renderWithProviders(<Target name="中華そば 青葉" />);
    const heading = screen.getByRole("heading", { name: "中華そば 青葉" });

    fireEvent.pointerDown(heading, {
      pointerId: 1,
      pointerType: "touch",
      button: 0,
      clientX: 10,
      clientY: 10,
    });
    fireEvent.pointerMove(heading, {
      pointerId: 1,
      clientX: 10,
      clientY: 25,
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LONG_PRESS_MS);
    });

    expect(writeText).not.toHaveBeenCalled();
  });

  it("cancels when a second pointer touches down", async () => {
    renderWithProviders(<Target name="中華そば 青葉" />);
    const heading = screen.getByRole("heading", { name: "中華そば 青葉" });

    fireEvent.pointerDown(heading, {
      pointerId: 1,
      pointerType: "touch",
      button: 0,
      clientX: 10,
      clientY: 10,
    });
    fireEvent.pointerDown(heading, {
      pointerId: 2,
      pointerType: "touch",
      button: 0,
      clientX: 40,
      clientY: 40,
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LONG_PRESS_MS);
    });

    expect(writeText).not.toHaveBeenCalled();
  });

  it("ignores secondary mouse buttons and leaves normal right-click menu intact", async () => {
    renderWithProviders(<Target name="中華そば 青葉" />);
    const heading = screen.getByRole("heading", { name: "中華そば 青葉" });

    fireEvent.pointerDown(heading, {
      pointerId: 1,
      pointerType: "mouse",
      button: 2,
      clientX: 10,
      clientY: 10,
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LONG_PRESS_MS);
    });

    expect(writeText).not.toHaveBeenCalled();
    const prevented = !fireEvent.contextMenu(heading);
    expect(prevented).toBe(false);
  });

  it("falls back to execCommand when clipboard.writeText fails and toasts error if both fail", async () => {
    writeText.mockRejectedValue(new Error("denied"));
    const execCommand = vi.fn().mockReturnValue(true);
    document.execCommand = execCommand;

    renderWithProviders(<Target name="中華そば 青葉" />);
    const heading = screen.getByRole("heading", { name: "中華そば 青葉" });

    fireEvent.pointerDown(heading, {
      pointerId: 1,
      pointerType: "touch",
      button: 0,
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LONG_PRESS_MS);
    });
    expect(execCommand).toHaveBeenCalledWith("copy");
    expect(screen.getByText("店名をコピーしました")).toBeInTheDocument();

    toaster.remove();
    execCommand.mockReturnValue(false);
    fireEvent.pointerDown(heading, {
      pointerId: 2,
      pointerType: "touch",
      button: 0,
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LONG_PRESS_MS);
    });
    expect(screen.getByText("店名をコピーできませんでした")).toBeInTheDocument();
  });

  it("does nothing when the shop name is empty", async () => {
    renderWithProviders(<Target name="" />);
    const heading = screen.getByRole("heading", { name: "(名称未設定)" });

    fireEvent.pointerDown(heading, {
      pointerId: 1,
      pointerType: "touch",
      button: 0,
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LONG_PRESS_MS);
    });

    expect(writeText).not.toHaveBeenCalled();
  });
});
