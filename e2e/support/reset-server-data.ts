import { lstatSync, mkdirSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";

export function resetServerData(dbPath: string) {
  const dir = dirname(dbPath);
  const images = ["meal-record-images", "meal-record-draft-images"].map((name) => resolve(dir, name));
  // A link in the test data tree must never redirect cleanup to a developer's files.
  for (const folder of [dirname(dir), dir, ...images]) {
    const info = lstatSync(folder, { throwIfNoEntry: false });
    if (info && !info.isDirectory()) throw new Error("Expected a local E2E directory");
  }
  mkdirSync(dir, { recursive: true });
  for (const file of [dbPath, `${dbPath}.bak`, resolve(dir, "request_counts.db")]) {
    for (const suffix of ["", "-wal", "-shm", "-journal"]) {
      rmSync(file + suffix, { force: true });
    }
  }
  for (const folder of images) rmSync(folder, { recursive: true, force: true });
}
