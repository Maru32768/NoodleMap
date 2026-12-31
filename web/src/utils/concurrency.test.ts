import { forEachConcurrently } from "@/utils/concurrency.ts";
import { expect, it } from "vitest";

it("starts no task after a failure and settles once the running ones finish", async () => {
  const started: number[] = [];
  let finishSlow = () => {};
  let slowFinished = false;
  const run = forEachConcurrently(
    [0, 1, 2, 3],
    2,
    new AbortController().signal,
    async (item) => {
      started.push(item);
      if (item === 0) {
        throw new Error("failed");
      }
      await new Promise<void>((resolve) => {
        finishSlow = resolve;
      });
      slowFinished = true;
    },
  );
  let settled = false;
  void run
    .catch(() => {})
    .finally(() => {
      settled = true;
    });

  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(settled).toBe(false);
  finishSlow();

  await expect(run).rejects.toThrow("failed");
  expect(slowFinished).toBe(true);
  expect(started).toEqual([0, 1]);
});

it("rejects with the abort reason once the running tasks finish", async () => {
  const controller = new AbortController();
  const run = forEachConcurrently([0, 1, 2], 1, controller.signal, async () => {
    controller.abort(new Error("stopped"));
  });

  await expect(run).rejects.toThrow("stopped");
});
