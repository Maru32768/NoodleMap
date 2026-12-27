import { toaster } from "@/components/ui/toaster.tsx";
import { ForceBackupButton } from "@/features/admin/force-backup-button.tsx";
import { renderWithProviders } from "@/test/render.tsx";
import { server } from "@/test/server.ts";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it } from "vitest";

const BACKUP_ENDPOINT = "/api/v1/auth/admin/backups";

afterEach(() => {
  toaster.remove();
});

async function openConfirmDialog() {
  renderWithProviders(<ForceBackupButton />);
  await userEvent.click(screen.getByRole("button", { name: "DBバックアップ" }));
  return screen.findByRole("dialog");
}

describe("ForceBackupButton", () => {
  it("closes the confirmation dialog without calling the API when cancelled", async () => {
    let called = false;
    server.use(
      http.post(BACKUP_ENDPOINT, () => {
        called = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );

    const dialog = await openConfirmDialog();
    await userEvent.click(
      within(dialog).getByRole("button", { name: "キャンセル" }),
    );

    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(called).toBe(false);
  });

  it.each([200, 202, 206])(
    "keeps the dialog open until a completed snapshot is confirmed (HTTP %s)",
    async (status) => {
      server.use(
        http.post(BACKUP_ENDPOINT, () =>
          HttpResponse.json({ type: "internal_error" }, { status }),
        ),
      );

      const dialog = await openConfirmDialog();
      await userEvent.click(within(dialog).getByRole("button", { name: "実行" }));

      expect(
        await screen.findByText(`HTTP ${status} · INVALID_RESPONSE`),
      ).toBeInTheDocument();
      expect(screen.getByRole("dialog")).toBeInTheDocument();
      expect(
        screen.queryByText("DBバックアップを実行しました"),
      ).not.toBeInTheDocument();
    },
  );

  it("shows the HTTP status when a backup response is an HTML page", async () => {
    server.use(
      http.post(BACKUP_ENDPOINT, () =>
        HttpResponse.html("<p>interrupted</p>", { status: 200 }),
      ),
    );
    const dialog = await openConfirmDialog();
    await userEvent.click(within(dialog).getByRole("button", { name: "実行" }));
    expect(
      await screen.findByText("HTTP 200 · INVALID_RESPONSE"),
    ).toBeInTheDocument();
    expect(dialog).toBeInTheDocument();
    expect(screen.queryByText(/interrupted/)).not.toBeInTheDocument();
  });

  it("posts with application/json Content-Type and toasts on 204 success", async () => {
    let contentType: string | null = null;
    server.use(
      http.post(BACKUP_ENDPOINT, ({ request }) => {
        contentType = request.headers.get("content-type");
        return new HttpResponse(null, { status: 204 });
      }),
    );

    const dialog = await openConfirmDialog();
    await userEvent.click(within(dialog).getByRole("button", { name: "実行" }));

    expect(
      await screen.findByText("DBバックアップを実行しました"),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(contentType).toMatch(/^application\/json\b/i);
  });

  it("locks dismissal and prevents duplicate requests while backup is running", async () => {
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.post(BACKUP_ENDPOINT, async () => {
        calls += 1;
        await gate;
        return new HttpResponse(null, { status: 204 });
      }),
    );

    const dialog = await openConfirmDialog();
    const runButton = within(dialog).getByRole("button", { name: "実行" });
    const cancelButton = within(dialog).getByRole("button", {
      name: "キャンセル",
    });

    await userEvent.click(runButton);

    await waitFor(() => expect(cancelButton).toBeDisabled());
    expect(runButton).toBeDisabled();
    expect(
      within(dialog).queryByRole("button", { name: "ダイアログを閉じる" }),
    ).not.toBeInTheDocument();

    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(calls).toBe(1);

    release();
    expect(
      await screen.findByText("DBバックアップを実行しました"),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
  });

  it("shows the backup_busy message and keeps the dialog open for retry", async () => {
    let attempt = 0;
    server.use(
      http.post(BACKUP_ENDPOINT, () => {
        attempt += 1;
        if (attempt === 1) {
          return HttpResponse.json(
            { type: "backup_busy", message: "backup already running" },
            { status: 503 },
          );
        }
        return new HttpResponse(null, { status: 204 });
      }),
    );

    const dialog = await openConfirmDialog();
    await userEvent.click(within(dialog).getByRole("button", { name: "実行" }));

    expect(
      await screen.findByText("バックアップを実行中です"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("完了するまで待ってからもう一度お試しください。"),
    ).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole("button", { name: "実行" }));

    expect(
      await screen.findByText("DBバックアップを実行しました"),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
  });

  it("shows a failure toast on server and network errors while keeping the dialog open", async () => {
    server.use(
      http.post(BACKUP_ENDPOINT, () =>
        HttpResponse.json({ type: "internal_error" }, { status: 500 }),
      ),
    );

    const dialog = await openConfirmDialog();
    await userEvent.click(within(dialog).getByRole("button", { name: "実行" }));

    expect(
      await screen.findByText("DBバックアップを実行できませんでした"),
    ).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    toaster.remove();
    server.use(http.post(BACKUP_ENDPOINT, () => HttpResponse.error()));
    await userEvent.click(within(dialog).getByRole("button", { name: "実行" }));

    expect(
      await screen.findByText("DBバックアップを実行できませんでした"),
    ).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});
