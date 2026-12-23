import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const tspCli = join(repoRoot, "node_modules", "@typespec", "compiler", "cmd", "tsp.js");
const openapiTsCli = join(repoRoot, "node_modules", "openapi-typescript", "bin", "cli.js");
const normalizeEol = (text) => text.replaceAll("\r\n", "\n");

function runNode(script, args) {
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd: repoRoot,
    stdio: "inherit",
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    process.exitCode = result.status ?? 1;
    return false;
  }
  return true;
}

function main() {
  const tempDir = mkdtempSync(join(tmpdir(), "noodlemap-tsp-"));
  try {
    const compiled = runNode(tspCli, [
      "compile",
      "typespec",
      "--option",
      `@typespec/openapi3.emitter-output-dir=${tempDir}`,
    ]);
    if (!compiled) {
      process.exitCode = process.exitCode ?? 1;
      return;
    }

    const expectedPath = join(repoRoot, "api", "openapi.yaml");
    const actualPath = join(tempDir, "openapi.yaml");
    const expected = normalizeEol(readFileSync(expectedPath, "utf8"));
    const actual = normalizeEol(readFileSync(actualPath, "utf8"));
    if (expected !== actual) {
      console.error("api/openapi.yaml is out of date; run npm run api:generate");
      process.exitCode = 1;
      return;
    }

    runNode(openapiTsCli, ["api/openapi.yaml", "-o", "web/src/generated/api.ts", "--check"]);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

main();
