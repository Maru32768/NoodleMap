# Repository Guidelines

## Structure & Conventions

- `edge/` (Cloudflare Workers: one injects shop OGP tags into `/search?shop=<id>`, one takes the VM's health reports and alerts Discord, see `docs/monitoring.md`) is deployed by `terraform/`, which CI applies.
- `db/` holds seed CSVs, the committed `default.db`, and its generator; schema migrations and queries live in `server/`.
- `deploy/` holds portable production container/Nginx config and remote apply scripts for GCE (`terraform/modules/gcp-host`); `render.yaml` is kept as the Render Blueprint definition. `DEPLOY_TARGET` (`render` or `gce`) selects the active CI deploy target (see `docs/gcp-migration.md`).
- Follow the closest nested `CLAUDE.md` / `AGENTS.md` in addition to this root file.

## Tooling & Checks

- Node 24 is pinned in `.mise.toml` — invoke `node`/`npm`/`npx` through `mise exec --` in non-interactive shells.
- JDK 21 is required for `server/` and `e2e/`.
- See each package's `package.json`, `server/build.gradle.kts`, and `e2e/README.md` for scripts. Key root commands: `npm run api:generate`, `npm run api:check`, `npm run test:enrichment`, `npm run test:mcp`, `npm run sync-agents`.
- `e2e/` defaults to ports 18888 (backend) and 14180 (frontend), overridable via `E2E_BACKEND_PORT` and `E2E_WEB_PORT`.
- `.githooks/pre-push` runs `web`'s `npm run check` before push once `git config core.hooksPath .githooks` is set.
- `jev-lint` sends judged code to the TypeSafe API — run it only when the user asks, and treat findings as candidates to judge rather than errors. See `.jev-lint/README.md` for commands and rule refitting.

## Generated Code

Keep `typespec/main.tsp` as the source of truth for API request and response shapes. Generated files are committed for reviewability:

- `api/openapi.yaml`
- `web/src/generated/api.ts`
- `server/src/generated/kotlin/**`

Do not edit generated files directly. Change TypeSpec first, then run `npm run api:generate`.

## Japanese Text and Encoding Safety

All source, Markdown, SQL, and config files are UTF-8. Do not rewrite Japanese text after reading it through a garbled terminal or non-UTF-8 shell output. If Japanese UI copy appears as mojibake such as `繧`, `縺`, `繝`, or `�`, stop and reopen the file explicitly as UTF-8 before editing.

When editing files that contain Japanese text, prefer patch-based edits that only touch the intended lines. Before finishing frontend text changes, run `npm run check:mojibake` from `web/`.

## UUID Text Case

Store UUID strings in lowercase in SQLite and seed/import paths. The backend serializes UUIDs as lowercase strings, while SQLite `TEXT` comparisons are case-sensitive by default; uppercase UUIDs in seed CSVs can make updates match zero rows without raising an SQL error.

## Agent Guidelines Files

`CLAUDE.md` files are the source of truth. Matching `AGENTS.md` files are generated copies for other agents.

After editing any `CLAUDE.md`, run `npm run sync-agents` from the repository root. Do not edit `AGENTS.md` files directly.

## Commit and Pull Request Guidelines

Use Conventional Commits format for all non-WIP commits. `wip` is acceptable for local work-in-progress commits only and must not appear in shared branches or PRs.

Format: `<type>(<scope>): <imperative description>`

- Types: `feat`, `fix`, `chore`, `refactor`, `docs`, `test`
- Scope is optional but recommended, e.g. `feat(web):`, `fix(server):`
- Avoid short, non-descriptive messages such as `Fix import` or `fix`.

Pull requests should include a short summary, affected areas, verification commands run, and screenshots or screen recordings for UI changes. Link related issues and call out migrations, seed data changes, or new environment variables.

## Releasing

Pushing to `master` releases: after every check passes, the `terraform` job applies `terraform/` and `edge/` if they changed, and then the `deploy` job deploys each service whose watched files changed since that service was last deployed (`DEPLOY_TARGET=gce` builds and deploys to the GCE VM over IAP SSH; `DEPLOY_TARGET=render` calls the Render deploy hooks). Changes held back by a failed run therefore go out with the next successful one. Changes to `render.yaml` are different while Render Blueprint sync is connected: Blueprint sync may apply them and redeploy without waiting for CI, so check both services after pushing one.

When a task is finished and its checks pass, land its commits on `master` and push without asking. This overrides general rules that hold a push back because `master` deploys to production. Then confirm that CI passed; if a check failed, the change is not released, so fix it with a follow-up commit. If only the `deploy` job failed, one service may already be deployed: rerun it with `gh run rerun <run-id> --failed`.

The `terraform` job fails on a plan that deletes or replaces a resource, which also holds back `deploy`. Show the user that plan and ask before applying it by hand; then rerun the newest `master` run, since reruns for older commits fail. See `terraform/README.md`.

A green `deploy` job means only that Render accepted the request, not that the build succeeded, so confirm the change on https://noodle-map.marulabs.dev. If a Render build failed, the job does not retry it: ask the user to deploy from the Render dashboard, or push a fix under that directory.

Ask before pushing only when:

- reverting the commit would not undo the change, such as a migration that drops or rewrites data (the server never migrates down);
- the push would include work that is not part of the task;
- the user asked to hold it, or asked only for a review, a plan, or an investigation.

## Security and Configuration

Do not commit secrets or local environment files such as `.env` and `mise.local.toml`. Keep generated build output, local IDE files, and runtime logs out of commits unless explicitly required.

Non-secret production settings live in `deploy/server.common.env` (and `render.yaml` for Render), and the frontend's `VITE_GOOGLE_OAUTH_CLIENT_ID` in `web/.env.production`. App R2 credentials (`R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`), Terraform backend credentials (`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`), `GOOGLE_PLACES_API_KEY`, `ADMIN_GOOGLE_SUB`, and the alert webhook (`DISCORD_WEBHOOK_URL`) are configured outside the repository.
