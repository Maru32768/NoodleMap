import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

export const THIRD_PARTY_LICENSES_FILE = "third-party-licenses.txt";

const RULE = "-".repeat(79);
const LICENSE_FILE = /^(licen[cs]e|copying)(-[\w.-]+)?(\.(md|txt))?$/i;

/** License files of packages that publish none to npm, copied from their repositories. */
const UPSTREAM_LICENSES_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "licenses",
);

// vite-plugin-pwa bundles these into sw.js outside this build's module graph.
const SERVICE_WORKER_PACKAGES = [
  "workbox-core",
  "workbox-precaching",
  "workbox-routing",
  "workbox-strategies",
];

/** The innermost package directory a bundled module belongs to. */
export function packageDir(moduleId: string) {
  return /^(.*[\\/]node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/?]+)[\\/]/.exec(
    moduleId.replace(/^\0+/, ""),
  )?.[1];
}

function readPackage(dir: string) {
  const { name, version, license } = JSON.parse(
    readFileSync(join(dir, "package.json"), "utf8"),
  ) as { name: string; version: string; license?: string };
  const shipped = readdirSync(dir)
    .filter((file) => LICENSE_FILE.test(file))
    .map((file) => join(dir, file));
  const upstream = join(UPSTREAM_LICENSES_DIR, `${name.replace("/", "-")}.txt`);
  const files =
    shipped.length > 0 || !existsSync(upstream) ? shipped : [upstream];
  // Minified bundles drop the copyright notices that MIT, BSD and ISC require copies to keep.
  if (files.length === 0) {
    throw new Error(
      `${name}@${version} is bundled but ships no license file; copy the one in its repository to ${upstream}`,
    );
  }
  return {
    name,
    version,
    license: license ?? "see text",
    text: files.map((file) => readFileSync(file, "utf8").trim()).join("\n\n"),
  };
}

export function renderLicenses(dirs: Iterable<string>) {
  const packages = [...new Set(dirs)]
    .map(readPackage)
    .sort((a, b) => a.name.localeCompare(b.name, "en"));
  const groups = new Map<string, typeof packages>();
  for (const pkg of packages) {
    groups.set(pkg.text, [...(groups.get(pkg.text) ?? []), pkg]);
  }
  return [
    "NoodleMap third-party licenses",
    "",
    "License texts of the npm packages bundled into this site.",
    "",
    ...[...groups].map(([text, used]) =>
      [
        RULE,
        used[0].license,
        "Used by:",
        ...used.map((pkg) => `  ${pkg.name} ${pkg.version}`),
        "",
        text,
        "",
      ].join("\n"),
    ),
  ]
    .join("\n")
    .replace(/\r\n/g, "\n");
}

/** Emits the license texts of every package whose code ends up in the client bundle. */
export function thirdPartyLicenses(rootDir: string): Plugin {
  return {
    name: "noodlemap-third-party-licenses",
    apply: "build",
    generateBundle(_options, bundle) {
      const dirs = SERVICE_WORKER_PACKAGES.map((name) =>
        join(rootDir, "node_modules", name),
      );
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== "chunk") {
          continue;
        }
        for (const id of chunk.moduleIds) {
          const dir = packageDir(id);
          if (dir) {
            dirs.push(dir);
          }
        }
      }
      this.emitFile({
        type: "asset",
        fileName: THIRD_PARTY_LICENSES_FILE,
        source: renderLicenses(dirs),
      });
    },
  };
}
