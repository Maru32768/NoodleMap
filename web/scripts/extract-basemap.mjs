import { spawn } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";

const DEFAULT_SOURCE = "https://build.protomaps.com/20251201.pmtiles";
const DEFAULT_BBOX = "122.0,20.0,154.0,46.5";
const DEFAULT_VERSION = "v2";

function parseArgs(argv) {
  const result = {};

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) {
      continue;
    }

    const [rawKey, rawValue] = arg.slice(2).split("=", 2);
    const value = rawValue ?? argv[i + 1];
    if (!rawValue) {
      i += 1;
    }
    result[rawKey] = value;
  }

  return result;
}

const argsByName = parseArgs(process.argv.slice(2));
const source =
  argsByName.source ?? process.env.BASEMAP_SOURCE ?? DEFAULT_SOURCE;
const bbox = argsByName.bbox ?? process.env.BASEMAP_BBOX ?? DEFAULT_BBOX;
const version =
  argsByName.version ?? process.env.BASEMAP_VERSION ?? DEFAULT_VERSION;
const sourceDate = source.match(/\/(\d{8})\.pmtiles$/u)?.[1] ?? "custom";
const defaultOutput = `public/maps/japan-light-${sourceDate}-${version}.pmtiles`;
const output = argsByName.output ?? process.env.BASEMAP_OUTPUT ?? defaultOutput;
const outputPath = path.resolve(output);
const outputDir = path.dirname(outputPath);
const outputFsRoot = path.parse(outputPath).root;
const inDocker = (file) =>
  path.posix.join(
    "/work",
    path.relative(outputFsRoot, file).split(path.sep).join(path.posix.sep),
  );
const fullPath = outputPath.replace(/\.pmtiles$/u, ".full.pmtiles");
const headerPath = outputPath.replace(/\.pmtiles$/u, ".header.json");

// The map draws no buildings, POIs only as stations, and landuse only as the
// kinds of its landuse_park, landuse_urban_green and landuse_beach layers
// (src/features/map/basemap-style.ts). Dropping the rest shrinks a Tokyo tile
// by about a third at zoom 13 and four fifths at zoom 15.
const DRAWN_LANDUSE_KINDS = [
  "national_park",
  "park",
  "cemetery",
  "protected_area",
  "nature_reserve",
  "forest",
  "golf_course",
  "wood",
  "scrub",
  "grassland",
  "grass",
  "glacier",
  "sand",
  "military",
  "naval_base",
  "airfield",
  "allotments",
  "village_green",
  "playground",
  "beach",
];
const FEATURE_FILTER = {
  pois: ["==", "kind", "station"],
  landuse: ["in", "kind", ...DRAWN_LANDUSE_KINDS],
};
const TIPPECANOE_IMAGE = "noodlemap-tippecanoe";
const TIPPECANOE_DOCKERFILE = `FROM ubuntu:24.04 AS build
RUN apt-get update && apt-get install -y --no-install-recommends build-essential libsqlite3-dev zlib1g-dev git ca-certificates && rm -rf /var/lib/apt/lists/*
RUN git clone --depth 1 https://github.com/felt/tippecanoe.git /src && make -C /src -j4 && make -C /src install

FROM ubuntu:24.04
RUN apt-get update && apt-get install -y --no-install-recommends libsqlite3-0 zlib1g && rm -rf /var/lib/apt/lists/*
COPY --from=build /usr/local/bin/ /usr/local/bin/
`;

function docker(args, { input, stdout } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn("docker", args, {
      stdio: [
        input === undefined ? "inherit" : "pipe",
        stdout ? "pipe" : "inherit",
        "inherit",
      ],
    });
    let out = "";
    child.stdout?.on("data", (chunk) => {
      out += chunk;
    });
    child.on("error", reject);
    child.on("exit", (code) =>
      code === 0
        ? resolve(out)
        : reject(new Error(`docker ${args[0]} exited with ${code}`)),
    );
    child.stdin?.end(input);
  });
}

const run = (image, args, options) =>
  docker(
    ["run", "--rm", "-v", `${outputFsRoot}:/work`, image, ...args],
    options,
  );

await mkdir(outputDir, { recursive: true });

console.log(`Extracting basemap from ${source}`);
console.log(`bbox: ${bbox}`);
console.log(`output: ${outputPath}`);

await run("protomaps/go-pmtiles", [
  "extract",
  source,
  inDocker(fullPath),
  `--bbox=${bbox}`,
]);

console.log("Dropping layers and features the map does not draw");
await docker(["build", "-q", "-t", TIPPECANOE_IMAGE, "-"], {
  input: TIPPECANOE_DOCKERFILE,
});
// tile-join builds an SQLite file before the PMTiles. On a Docker Desktop bind
// mount that takes hours for Japan, so it writes inside the container first.
await run(TIPPECANOE_IMAGE, [
  "sh",
  "-c",
  [
    "tile-join --force --output=/tmp/slim.pmtiles --exclude-layer=buildings",
    `'--feature-filter=${JSON.stringify(FEATURE_FILTER)}'`,
    "--no-tile-size-limit --no-tile-stats --quiet",
    `'${inDocker(fullPath)}'`,
    `&& cp /tmp/slim.pmtiles '${inDocker(outputPath)}'`,
  ].join(" "),
]);

// tile-join writes world bounds; the extract's bounds keep MapLibre from
// requesting tiles outside the bbox.
await writeFile(
  headerPath,
  await run(
    "protomaps/go-pmtiles",
    ["show", "--header-json", inDocker(fullPath)],
    {
      stdout: true,
    },
  ),
);
await run("protomaps/go-pmtiles", [
  "edit",
  inDocker(outputPath),
  `--header-json=${inDocker(headerPath)}`,
]);
await rm(fullPath);
await rm(headerPath);
