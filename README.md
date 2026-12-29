# NoodleMap

NoodleMap is my personal map for ramen, udon, and other noodle shops I have eaten at or want to keep track of. The repository is public, but it is primarily maintained as a personal project and operations notebook rather than a contributor-facing open source project.

Live app: https://noodle-map.marulabs.dev/

![NoodleMap screenshot](img.png)

## Contact and data licences

Report bugs and ask questions through [GitHub Issues](https://github.com/Maru32768/NoodleMap/issues) or [@Maru32768 on X](https://x.com/Maru32768). Do not send personal data such as a name, an address or an email address either way.

The [MIT licence](LICENSE) covers the application code. Third-party data, fonts and photos have their own terms.

- Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) via [Protomaps](https://protomaps.com/). Shop geocoding uses [GSI](https://maps.gsi.go.jp/) and [CSIS Simple Geocoding](https://geocode.csis.u-tokyo.ac.jp/).
- Station coordinates in [stations.csv](server/src/main/resources/stations.csv) average station geometry and group lines by station using the Ministry of Land, Infrastructure, Transport and Tourism's [National Land Numerical Information Railway Data](https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N02-2024.html), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- Noto Sans JP Medium © 2014–2021 Adobe, reserved font name Source, [SIL Open Font License 1.1](https://openfontlicense.org/open-font-license-official-text/).
- The web build writes the licence texts of the npm packages in its bundle to `/third-party-licenses.txt`, which the site links from `/about`. Packages that publish no licence file to npm have theirs copied into [web/licenses](web/licenses).

## Stack

- Frontend: React, TypeScript, React Router, Vite, Chakra UI, MapLibre GL, Google Maps APIs
- Backend: Kotlin, Ktor, SQLDelight, SQLite
- API contract: TypeSpec -> OpenAPI -> generated frontend/backend API types
- Local orchestration: Docker Compose
- Deployment: Google Cloud Compute Engine (`deploy/`, `terraform/modules/gcp-host`) or Render Blueprint (`render.yaml`), switched via `DEPLOY_TARGET`
- Infrastructure: Terraform for Cloudflare/R2 and optional GCE resources
- Tooling: `mise` is introduced and will be expanded as the main tool version manager

## Repository Layout

- `web/`: frontend app
- `server/`: Kotlin/Ktor API server
- `e2e/`: Playwright end-to-end tests
- `db/`: seed data and the local seed script
- `typespec/`: TypeSpec API contract source
- `api/openapi.yaml`: generated OpenAPI output
- `terraform/`: Terraform configuration
- `docs/`: supporting notes and documentation

Generated files are committed for reviewability:

- `api/openapi.yaml`
- `web/src/generated/api.ts`
- `server/src/generated/kotlin/**`

Do not edit generated files directly. Update `typespec/main.tsp` first, then regenerate.

## Common Commands

Frontend:

```sh
cd web
npm run dev
npm run build
npm run lint
npm run format
```

Backend:

```sh
cd server
./gradlew run
./gradlew test
```

API generation from the repository root:

```sh
npm run api:generate
npm run api:check
```

Docker Compose from the repository root:

```sh
docker compose up --build
```

The Compose setup starts the API server on `http://localhost:8888` and the frontend on `http://localhost:8080`.

### Local database

`./gradlew run`, `mise run dev`, and Docker Compose copy the committed `db/default.db`
to `db-data/noodle_map.db` when the destination does not exist. Existing databases,
including empty files, are never replaced. The server applies pending migrations
after opening the copy. Set `DB_PATH` to choose another destination.

The CSVs in `db/data/` remain the seed data source. After changing them or the
schema migrations, rebuild the template from the repository root with JDK 21 and
Python 3 available:

```sh
python3 db/generate_default.py
```

Commit the updated CSVs and `db/default.db` together. Generation uses the server's
migration runner, checks SQLite integrity and foreign keys, and publishes a
standalone database without users, sessions, or WAL sidecars. Seed timestamps
use `2000-01-01` because the CSVs do not contain creation or closure dates.
Regeneration updates only the template. It does not change an existing local database.

`DB_SEED_PATH` enables the same first-start copy for other server launch methods.
Before installation, the server checks SQLite integrity, foreign keys, and migration
history on a temporary copy. The seed must have an applied migration supported by
this build. Older supported seeds are upgraded on startup.
If the template has a WAL, SHM, or rollback journal file,
inspect the database and its sidecars together before retrying. The server also
stops if it finds sidecars next to a missing or empty database, even without a seed.
Gradle `run` supplies the template path by default; set `DB_SEED_PATH` to an empty
string to start a new empty local database instead. Packaged servers and E2E tests
do not seed unless explicitly configured.

### Environment variables for local development

Required for the backend to boot (Gradle `run` and Docker Compose supply default `DB_PATH` values):

- `SERVER_PORT` (server) — HTTP listen port (e.g., `8888`).
- `DB_PATH` (server) — path to the SQLite database file.
- `GOOGLE_OAUTH_CLIENT_ID` (server) — OAuth 2.0 Client ID from Google Cloud Console.

Optional for boot (needed for specific features):

- `ADMIN_GOOGLE_SUB` (server) — exact, case-sensitive Google subject of the administrator. Sign in once, verify the account, then read its `users.google_sub` privately from SQLite and set this environment variable before restarting. Keep it out of Git and logs. Once it is set, only that account can sign in: any other Google account gets 403 and no row. Until then only the first account to sign in is accepted, so that its subject can be read.
- For existing installations only, the first startup without an explicit subject pins the single existing account matching `ADMIN_EMAIL` (case-insensitive). A missing or ambiguous match leaves admin access disabled, including on subsequent logins. Changing or removing that setting, or configuring an explicit subject, retires the legacy binding. Set `ADMIN_GOOGLE_SUB` to assign or recover admin access.
- `VITE_GOOGLE_OAUTH_CLIENT_ID` (frontend) — same value as `GOOGLE_OAUTH_CLIENT_ID`; the Sign-In button does not render without it. Production builds read it from `web/.env.production`; for the dev server, set it in `web/.env`.
- `GOOGLE_PLACES_API_KEY` (server) — Places API (New) key for the admin add form's Google Place search. Without it, the search shows a fallback and shop details are entered by hand.

## API Contract Flow

```mermaid
flowchart LR
  tsp["typespec/main.tsp"] --> openapi["api/openapi.yaml"]
  openapi --> webtypes["web/src/generated/api.ts"]
  openapi --> ktapi["server/src/generated/kotlin"]
```

When changing routes, request/response shapes, or API-facing models:

1. Update `typespec/main.tsp`.
2. Run `npm run api:generate`.
3. Use generated frontend types from `web/src/generated/api.ts`.
4. Keep backend route wiring through the generated `server` controller interfaces.

## mise

`mise` is already present via `.mise.toml`.

Current responsibilities:

- Pin Node.js to `24.x` and Terraform to `1.15.5`. `mise.lock` holds the exact versions and checksums, and CI installs nothing else. Run `mise up node` for new Node.js patches and commit the lockfile.
- Load local environment values from `.env`.
- Set AWS checksum options required by the current R2/S3-compatible tooling.

The JDK and other developer tools may be moved into `mise` later as the local workflow becomes more standardized.

## Terraform

Terraform lives in `terraform/` and currently manages Cloudflare/R2-related infrastructure, including the basemap R2 module. State is configured with an S3-compatible backend pointing at Cloudflare R2.

Typical commands:

```sh
cd terraform
terraform init
terraform plan
```

CI applies changes on `master`, except those that delete or replace a resource; see [`terraform/README.md`](terraform/README.md#apply). Running Terraform locally requires valid Cloudflare/R2 credentials in the environment. `.env.example` lists the currently expected secret variables.

## Deployment Notes

CI's `deploy` job (`scripts/deploy-target.mjs`) deploys each service whose watched files changed since its last recorded GitHub deployment, targeting either Google Cloud GCE (`DEPLOY_TARGET=gce`, `scripts/deploy-gce.mjs` + `deploy/`) or Render (`DEPLOY_TARGET=render`, `scripts/deploy-render.mjs` + `render.yaml`). See [`docs/gcp-migration.md`](docs/gcp-migration.md) for GCE bootstrap, cutover, and provider portability steps.

- GCE target: single `e2-micro` VM with a separate persistent disk for SQLite, host `nginx-light` serving static assets via atomic symlink releases and terminating Cloudflare Origin CA + mTLS, and one Docker Compose Ktor container.
- Render standby target: Docker web service with a persistent disk for SQLite data plus a Render static site (`render.yaml`, auto-deploy off).
- Public domain: `noodle-map.marulabs.dev`.

Non-secret backend settings for GCE, including `GOOGLE_OAUTH_CLIENT_ID` and `R2_ENDPOINT`, live in `deploy/server.common.env`, and the frontend's `VITE_GOOGLE_OAUTH_CLIENT_ID` lives in `web/.env.production`. Secrets and identifiers such as `ADMIN_GOOGLE_SUB`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, and `GOOGLE_PLACES_API_KEY` are configured outside the repository. The Google OAuth client and consent screen are set by hand in the Google Cloud console; see [`terraform/README.md`](terraform/README.md#google-sign-in-settings-outside-terraform).

## Editing Notes

- Japanese UI text is UTF-8. If text looks garbled, reopen the file as UTF-8 before editing.
- Before finishing frontend text changes, run `npm run check:mojibake` from `web/`.
- After editing any `CLAUDE.md`, run `npm run sync-agents` from the repository root to update the matching `AGENTS.md` files.
