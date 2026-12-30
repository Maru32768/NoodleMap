import { ModalDialog } from "@/components/modal-dialog.tsx";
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

const originalClipboard = Object.getOwnPropertyDescriptor(
  navigator,
  "clipboard",
);
const originalExecCommand = Object.getOwnPropertyDescriptor(
  document,
  "execCommand",
);

function restoreGlobals() {
  if (originalClipboard) {
    Object.defineProperty(navigator, "clipboard", originalClipboard);
  } else {
    Reflect.deleteProperty(navigator, "clipboard");
  }
  if (originalExecCommand) {
    Object.defineProperty(document, "execCommand", originalExecCommand);
  } else {
    Reflect.deleteProperty(document, "execCommand");
  }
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
    restoreGlobals();
    toaster.remove();
  });

  it("copies a touch press once the hold reaches the threshold and suppresses touch contextmenu", async () => {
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
      await vi.advanceTimersByTimeAsync(LONG_PRESS_MS - 1);
    });
    expect(writeText).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });

    // Copied while the finger is still down; native contextmenu is blocked.
    expect(writeText).toHaveBeenCalledWith("中華そば 青葉");
    expect(heading).toHaveAttribute("data-long-press-held");
    expect(screen.getByText("店名をコピーしました")).toBeInTheDocument();
    expect(fireEvent.contextMenu(heading)).toBe(false);

    fireEvent.pointerUp(heading, { pointerId: 1, pointerType: "touch" });
    await act(async () => {
      await Promise.resolve();
    });

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(screen.getAllByText("店名をコピーしました")).toHaveLength(1);
  });

  it("copies on pointerup when the browser refuses the write at the threshold", async () => {
    writeText.mockRejectedValueOnce(new DOMException("", "NotAllowedError"));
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

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("店名をコピーしました")).not.toBeInTheDocument();
    expect(
      screen.queryByText("店名をコピーできませんでした"),
    ).not.toBeInTheDocument();
    expect(heading).toHaveAttribute("data-long-press-held");

    fireEvent.pointerUp(heading, { pointerId: 1, pointerType: "touch" });
    await act(async () => {
      await Promise.resolve();
    });

    expect(writeText).toHaveBeenCalledTimes(2);
    expect(heading).not.toHaveAttribute("data-long-press-held");
    expect(screen.getByText("店名をコピーしました")).toBeInTheDocument();
  });

  it("reports only success when the threshold write lands after the pointerup retry failed", async () => {
    let resolveThresholdWrite = () => {};
    writeText
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolveThresholdWrite = resolve;
          }),
      )
      .mockRejectedValueOnce(new DOMException("", "NotAllowedError"));
    document.execCommand = vi.fn(() => false);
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
    fireEvent.pointerUp(heading, { pointerId: 1, pointerType: "touch" });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(writeText).toHaveBeenCalledTimes(2);
    expect(document.execCommand).toHaveBeenCalledWith("copy");
    expect(
      screen.queryByText("店名をコピーできませんでした"),
    ).not.toBeInTheDocument();

    await act(async () => {
      resolveThresholdWrite();
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(screen.getAllByText("店名をコピーしました")).toHaveLength(1);
    expect(
      screen.queryByText("店名をコピーできませんでした"),
    ).not.toBeInTheDocument();
  });

  it("copies immediately on mouse long-press without blocking a subsequent right-click", async () => {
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
      await vi.advanceTimersByTimeAsync(LONG_PRESS_MS);
    });
    fireEvent.pointerUp(heading, { pointerId: 1, pointerType: "mouse" });

    expect(writeText).toHaveBeenCalledWith("中華そば 青葉");
    expect(screen.getByText("店名をコピーしました")).toBeInTheDocument();

    // A later right-click on desktop must still open the native menu.
    fireEvent.pointerDown(heading, {
      pointerId: 2,
      pointerType: "mouse",
      button: 2,
      clientX: 10,
      clientY: 10,
    });
    expect(fireEvent.contextMenu(heading)).toBe(true);
  });

  it("does not copy on a short press", async () => {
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
      await vi.advanceTimersByTimeAsync(LONG_PRESS_MS - 50);
    });
    fireEvent.pointerUp(heading, { pointerId: 1, pointerType: "touch" });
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
    fireEvent.pointerUp(heading, { pointerId: 1, pointerType: "touch" });

    expect(writeText).not.toHaveBeenCalled();
  });

  it("cancels a pen press that leaves the name, so the next press still copies", async () => {
    renderWithProviders(<Target name="中華そば 青葉" />);
    const heading = screen.getByRole("heading", { name: "中華そば 青葉" });

    fireEvent.pointerDown(heading, {
      pointerId: 1,
      pointerType: "pen",
      button: 0,
      clientX: 10,
      clientY: 10,
    });
    fireEvent.pointerLeave(heading, { pointerId: 1, pointerType: "pen" });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LONG_PRESS_MS);
    });

    expect(writeText).not.toHaveBeenCalled();
    expect(heading).not.toHaveAttribute("data-long-press-held");

    fireEvent.pointerDown(heading, {
      pointerId: 2,
      pointerType: "pen",
      button: 0,
      clientX: 10,
      clientY: 10,
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LONG_PRESS_MS);
    });

    expect(writeText).toHaveBeenCalledWith("中華そば 青葉");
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
    fireEvent.pointerUp(heading, { pointerId: 1, pointerType: "touch" });

    expect(writeText).not.toHaveBeenCalled();
  });

  it("falls back to execCommand inside ModalDialog without FocusTrap stealing focus, and toasts on total failure", async () => {
    writeText.mockRejectedValue(new Error("denied"));
    let focusedDuringCopy: Element | null = null;
    let selectedTextareaValue: string | null = null;
    const execCommand = vi.fn(() => {
      focusedDuringCopy = document.activeElement;
      if (document.activeElement instanceof HTMLTextAreaElement) {
        selectedTextareaValue = document.activeElement.value;
      }
      return true;
    });
    document.execCommand = execCommand;

    function DialogTarget() {
      const props = useLongPressCopy("麺屋 フォーカス");
      return (
        <ModalDialog
          open
          onOpenChange={vi.fn()}
          title={
            <Box as="span" {...props}>
              麺屋 フォーカス
            </Box>
          }
        >
          <input aria-label="入力欄" defaultValue="別の文字" />
        </ModalDialog>
      );
    }

    renderWithProviders(<DialogTarget />);
    // Ark/Zag dialog opens on the frame after mount.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    const input = screen.getByLabelText("入力欄");
    input.focus();
    const title = screen.getByText("麺屋 フォーカス");

    fireEvent.pointerDown(title, {
      pointerId: 1,
      pointerType: "touch",
      button: 0,
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LONG_PRESS_MS);
    });
    fireEvent.pointerUp(title, { pointerId: 1, pointerType: "touch" });
    await act(async () => {
      await Promise.resolve();
    });

    expect(execCommand).toHaveBeenCalledWith("copy");
    expect(focusedDuringCopy).toBeInstanceOf(HTMLTextAreaElement);
    expect(selectedTextareaValue).toBe("麺屋 フォーカス");
    expect(document.activeElement).toBe(input);
    expect(screen.getByText("店名をコピーしました")).toBeInTheDocument();

    toaster.remove();
    execCommand.mockReturnValue(false);
    fireEvent.pointerDown(title, {
      pointerId: 2,
      pointerType: "touch",
      button: 0,
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LONG_PRESS_MS);
    });
    fireEvent.pointerUp(title, { pointerId: 2, pointerType: "touch" });
    await act(async () => {
      await Promise.resolve();
    });
    expect(
      screen.getByText("店名をコピーできませんでした"),
    ).toBeInTheDocument();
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
    fireEvent.pointerUp(heading, { pointerId: 1, pointerType: "touch" });

    expect(writeText).not.toHaveBeenCalled();
  });
});
