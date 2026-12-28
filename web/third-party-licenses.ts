import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

export const THIRD_PARTY_LICENSES_FILE = "third-party-licenses.txt";

const RULE = "-".repeat(79);
const LICENSE_FILE = /^(licen[cs]e|copying)(-[\w.-]+)?(\.(md|txt))?$/i;

/** License texts that packages leave out of what they publish to npm, copied from their repositories. */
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

// react-icons ships only links to the licenses of its icon sets; licenses/react-icons.txt has
// the full text for the sets whose license requires it, and links are enough for the rest.
const COVERED_ICON_SETS = new Set(["lib", "lu", "hi", "fa", "fa6", "ci"]);

// Published as one prebuilt file, so its dependencies never show up as modules of this build.
const PREBUNDLED_PACKAGES = new Set(["maplibre-gl"]);

/** The innermost package directory a bundled module belongs to. */
export function packageDir(moduleId: string) {
  return /^(.*[\\/]node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/?]+)[\\/]/.exec(
    moduleId.replace(/^\0+/, ""),
  )?.[1];
}

function readManifest(dir: string) {
  return JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as {
    name: string;
    version: string;
    license?: string;
    dependencies?: Record<string, string>;
  };
}

/** Adds the installed dependencies of the package in `dir`, and theirs, to `found`. */
function addDependencies(dir: string, found: Set<string>) {
  for (const name of Object.keys(readManifest(dir).dependencies ?? {})) {
    for (let base = dir; ; base = dirname(base)) {
      const candidate = join(base, "node_modules", name);
      if (existsSync(join(candidate, "package.json"))) {
        if (!found.has(candidate)) {
          found.add(candidate);
          addDependencies(candidate, found);
        }
        break;
      }
      if (dirname(base) === base) {
        break;
      }
    }
  }
}

function readPackage(dir: string) {
  const { name, version, license } = readManifest(dir);
  const upstream = join(UPSTREAM_LICENSES_DIR, `${name.replace("/", "-")}.txt`);
  const files = readdirSync(dir)
    .filter((file) => LICENSE_FILE.test(file))
    .map((file) => join(dir, file))
    .concat(existsSync(upstream) ? [upstream] : []);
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

export function renderLicenses(bundled: Iterable<string>) {
  const dirs = new Set(bundled);
  for (const dir of [...dirs]) {
    if (PREBUNDLED_PACKAGES.has(readManifest(dir).name)) {
      addDependencies(dir, dirs);
    }
  }
  const packages = [...dirs]
    .map(readPackage)
    .sort((a, b) => a.name.localeCompare(b.name, "en"));
  const groups = new Map<string, typeof packages>();
  for (const pkg of packages) {
    groups.set(pkg.text, [...(groups.get(pkg.text) ?? []), pkg]);
  }
  return [
    // Static hosts may serve .txt without a charset, and author names here are not all ASCII.
    "\uFEFFNoodleMap third-party licenses",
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
    // The list comes from a bundle, which the dev server never makes.
    configureServer(server) {
      server.middlewares.use(`/${THIRD_PARTY_LICENSES_FILE}`, (_req, res) => {
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.end("Written by `npm run build`; the dev server has no bundle.\n");
      });
    },
    generateBundle(_options, bundle) {
      const dirs = SERVICE_WORKER_PACKAGES.map((name) =>
        join(rootDir, "node_modules", name),
      );
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== "chunk") {
          continue;
        }
        for (const id of chunk.moduleIds) {
          const iconSet = /[\\/]react-icons[\\/]([^\\/]+)[\\/]/.exec(id)?.[1];
          if (iconSet && !COVERED_ICON_SETS.has(iconSet)) {
            this.error(
              `react-icons/${iconSet} is bundled; add its license to web/licenses/react-icons.txt and to COVERED_ICON_SETS`,
            );
          }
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
