import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { resetServerData } from "../e2e/support/reset-server-data.ts";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "noodle-map-e2e-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, ".data", "18888-14180");
  mkdirSync(dir, { recursive: true });
  return { root, dir, db: join(dir, "noodle_map.e2e.db") };
}

test("reset removes stale SQLite journals and both image stores, preserving other runs and builds", (t) => {
  const { root, dir, db } = fixture(t);
  const files = ["", ".bak"].flatMap((ext) =>
    ["", "-wal", "-shm", "-journal"].map((suffix) => db + ext + suffix),
  );
  const images = ["meal-record-images", "meal-record-draft-images"].map((name) => join(dir, name));
  const keep = [join(root, ".data", "28888-24180", "noodle_map.e2e.db"), join(dir, "server-build", "app.jar")];
  for (const path of files) writeFileSync(path, "old");
  for (const path of images) {
    mkdirSync(join(path, "objects"), { recursive: true });
    writeFileSync(join(path, "objects", "photo.jpg"), "photo");
  }
  for (const path of keep) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "keep");
  }
  resetServerData(db);
  resetServerData(db);
  assert.deepEqual([...files, ...images].filter((path) => existsSync(path)), []);
  for (const path of keep) assert.equal(readFileSync(path, "utf8"), "keep");
});

test("reset stops before removing the database when a photo directory is a link", (t) => {
  const { root, dir, db } = fixture(t);
  writeFileSync(db, "original");
  const elsewhere = join(root, "elsewhere");
  mkdirSync(elsewhere);
  const photo = join(elsewhere, "photo.jpg");
  writeFileSync(photo, "keep");
  symlinkSync(elsewhere, join(dir, "meal-record-draft-images"), "junction");
  assert.throws(() => resetServerData(db), /local E2E directory/);
  assert.equal(readFileSync(db, "utf8"), "original");
  assert.equal(readFileSync(photo, "utf8"), "keep");
});
