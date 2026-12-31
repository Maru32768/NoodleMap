# Noodle Map Terraform

This root module manages Cloudflare resources used by Noodle Map, and optionally provisions the Google Cloud GCE host module (`module.gcp_host`) when `var.enable_gcp` is `true` (see [`../docs/gcp-migration.md`](../docs/gcp-migration.md)).

## Setup

Create a Cloudflare API token with these permissions:

- Account: Workers R2 Storage Read
- Account: Workers R2 Storage Write
- Zone: DNS Read
- Account: Workers Scripts Edit
- Zone: Workers Routes Edit (with the zone in Zone Resources)

Set the token in your shell, and the Discord webhook that receives alerts (see [Monitoring](#monitoring)).
Terraform refuses to plan without the webhook:

```powershell
$env:CLOUDFLARE_API_TOKEN="..."
$env:TF_VAR_discord_webhook_url="https://discord.com/api/webhooks/..."
```

Create the Terraform state bucket once before the first `terraform init`.
This bootstrap bucket is not managed by this root module.

```powershell
npx wrangler r2 bucket create noodle-map-terraform-state
```

Edit these fixed values before the first apply:

- `backend.tf`: replace the R2 backend endpoint account ID.
- `main.tf`: replace `cloudflare_account_id` and `cloudflare_zone_id`.

Set R2 S3 credentials for the Terraform backend:

```powershell
$env:AWS_ACCESS_KEY_ID="..."
$env:AWS_SECRET_ACCESS_KEY="..."
$env:AWS_REQUEST_CHECKSUM_CALCULATION="when_required"
$env:AWS_RESPONSE_CHECKSUM_VALIDATION="when_required"
```

## Apply

On `master`, the CI `terraform` job ([`scripts/deploy-terraform.mjs`](../scripts/deploy-terraform.mjs))
applies this module once every check has passed, if `terraform/` or `edge/` changed since its
last apply. The Render deploys wait for it. It refuses a plan that deletes or replaces a
resource and fails. To release such a change, review and apply it by hand from the newest
commit on `master`, then rerun the failed jobs of that commit's run (`gh run rerun <run-id>
--failed`). Reruns for older commits fail, because they could undo a newer change:

```powershell
terraform init
terraform plan
terraform apply
```

CI and local runs lock the state with a `.tflock` object in the state bucket. If a run was
killed and left it behind, make sure nothing is still applying, then run
`terraform force-unlock <lock-id>` with the ID from the error message.

The job reads its credentials from the secrets of the GitHub Environment `terraform`, which
only `master` can use:

- `CLOUDFLARE_API_TOKEN`: a token for CI only, with the permissions listed under Setup.
- `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY`: an R2 API token for CI only, with Object
  Read & Write on `noodle-map-terraform-state` alone.
- `DISCORD_WEBHOOK_URL`: the Discord webhook that receives alerts. Without it the job fails, which
  holds back every deploy.

The repository is public, and so are the job's logs, including the plan. Do not put secret
values in this module unless Terraform marks them sensitive.

## Upload PMTiles

Generate and upload the basemap (needs Docker and the AWS CLI):

```bash
cd ../web
npm run basemap:extract
npm run basemap:upload
```

`basemap:extract` cuts Japan out of a Protomaps build and drops what the map
does not draw: buildings, POIs other than stations, and the landuse kinds that
no landuse layer draws. If `web/src/features/map/basemap-style.ts` starts
drawing any of them, change the filter in `web/scripts/extract-basemap.mjs` and
upload the basemap under a new version.

Then set the frontend environment variable:

```env
VITE_BASEMAP_PMTILES_URL=https://tiles.noodle-map.marulabs.dev/maps/japan-light-20251201-v2.pmtiles
```

By default, the generate/upload scripts derive the object name from the
Protomaps source build date, for example `maps/japan-light-20251201-v2.pmtiles`.
Use a new object name for updates because the object is served with long-lived
immutable caching.

## Shared application R2 connection

Create one R2 API token with Object Read & Write scoped to the four application
buckets: `noodle-map-backups`, `noodle-map-og-images`,
`noodle-map-meal-record-images`, and `noodle-map-meal-record-draft-images`. Exclude `noodle-map-terraform-state`; keep its
`AWS_*` credentials separate. Set the shared connection on the Render backend:

- `R2_ENDPOINT=https://<account_id>.r2.cloudflarestorage.com` (no bucket suffix)
- `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` from the application token

Set all three connection values or none. Any enabled R2 feature requires the
shared connection, while each feature below can be enabled independently.
When replacing the old per-feature connection variables, set these shared values
and remove the old `BACKUP_R2_*`, `OG_R2_*`, and `MEAL_RECORD_IMAGES_R2_*` endpoint and
credential variables. Keep the bucket, prefix, and public URL variables below.

## OGP images

`module.og_images_r2` creates the `noodle-map-og-images` bucket served at
`https://og.noodle-map.marulabs.dev`. The backend writes share-card PNGs there
under `og/shops/<id>/<hash>.png`. Set on the Render backend:

- `OG_R2_BUCKET=noodle-map-og-images`
- `OG_R2_PUBLIC_BASE_URL=https://og.noodle-map.marulabs.dev`

Set both feature values or neither; with neither the backend renders each image
on request.

## OGP tags for shared shop URLs

A shop's URL is the search page, `/search?shop=<id>`, which the static site serves
as the same `index.html` for every shop. `module.og_worker` deploys
[`edge/og-worker.js`](../edge/og-worker.js) on the route
`noodle-map.marulabs.dev/search*`. For a request with `shop`, it fetches the shop's
tags from the backend (`GET /api/v1/og/shops/<id>`) and replaces the site's tags in
`index.html` with them. If the shop is unknown, or the backend fails or takes more
than 2 seconds, the page is served unchanged.

Routes run only on proxied hostnames. Do these once in the Cloudflare dashboard,
after Render shows the custom domain's certificate as issued:

1. Set SSL/TLS encryption to Full for the hostname. Render asks for Full; a
   Configuration Rule can set it for `noodle-map.marulabs.dev` only, without
   changing the rest of the zone.
2. Set the `noodle-map.marulabs.dev` CNAME record to Proxied. Render does not
   support IPv6, so the zone must have no AAAA record for the hostname.

Test the Worker with `npm install` and `npm test` from `edge/`. After it is
applied, check it with a request that does not run JavaScript:

```bash
curl -s "https://noodle-map.marulabs.dev/search?shop=<id>" | grep og:title
```

## Monitoring

`module.monitor_worker` deploys [`edge/monitor-worker.js`](../edge/monitor-worker.js) on the route
`noodle-map.marulabs.dev/_monitor/*` with a cron trigger every five minutes, and creates the private
`noodle-map-monitor` bucket where the Worker keeps what it last saw. The Worker posts alerts to the
Discord webhook in `var.discord_webhook_url`, and accepts reports from the GCE VM's address only. See
[`monitoring.md`](../docs/monitoring.md) for what it watches.

Terraform cannot delete a cron trigger. If the trigger is removed from the module, delete it in the
Cloudflare dashboard as well.

## Database backups

`module.backups_r2` creates the private `noodle-map-backups` bucket. It has no
custom domain; keep its public development URL disabled. Set on the Render backend:

- `BACKUP_R2_BUCKET=noodle-map-backups`
- `BACKUP_R2_PREFIX=db-backup`

The [R2 lifecycle](https://developers.cloudflare.com/r2/buckets/object-lifecycles/)
expires existing and new objects under `db-backup/` after 90 days. Keep the
prefix in sync with Render. Expiration runs asynchronously. Removing the rule
cannot recover expired objects. Incomplete uploads are aborted after seven days.

Set the bucket to enable remote backups; without it only the local SQLite
snapshot is written. The prefix can remain configured without a bucket.
A public base URL is never required. Existing S3
objects are not migrated by Terraform or by the application. See
[`sqlite-remote-access.md`](../docs/sqlite-remote-access.md) for manual backups
and restore commands.

`module.gcp_host` also creates two private Cloud Storage buckets in Tokyo. The GCE VM copies the
database and the images there every day; see
[`sqlite-remote-access.md`](../docs/sqlite-remote-access.md#google-cloud-storageへの複製).

## Meal record images

`module.meal_record_images_r2` creates the `noodle-map-meal-record-images` bucket served at
`https://images.noodle-map.marulabs.dev`. The backend stores record photos there as
JPEGs under `meal-records/<meal_record_id>/<image_id>.jpg`. Set on the Render backend:

- `MEAL_RECORD_IMAGES_R2_BUCKET=noodle-map-meal-record-images`
- `MEAL_RECORD_IMAGES_R2_PUBLIC_BASE_URL=https://images.noodle-map.marulabs.dev`

Set both feature values or neither. With neither, an https site boots but refuses image uploads
(503 `meal_record_images_storage_unconfigured`); only an http `PUBLIC_BASE_URL` (local
development, e2e) stores the images on the local disk next to the database.

## Draft meal record images

`module.meal_record_draft_images_r2` creates the private `noodle-map-meal-record-draft-images`
bucket with no custom domain and no public URL. Unpublished draft photos are stored under
`drafts/<draft_id>/<image_id>.jpg` (and `-thumb.jpg`) and served exclusively through the
admin-authenticated backend route `/api/v1/auth/meal-record-draft-images/<key>`. When a draft
is published, the server copies its images to the public `meal_record_images_r2` bucket and
deletes the private draft objects. Set on the Render backend:

- `MEAL_RECORD_DRAFT_IMAGES_R2_BUCKET=noodle-map-meal-record-draft-images`

With it unset on an https site, draft image uploads are refused (503
`meal_record_images_storage_unconfigured`) rather than falling back to the public bucket.

## Google sign-in settings outside Terraform

Terraform cannot manage the OAuth client or the consent screen, because Google offers no public
API for a web application's OAuth client or for Google Auth Platform branding. Set them by hand
in [Google Auth Platform](https://console.cloud.google.com/auth/overview?project=alpine-keep-446207-e3)
for the project `alpine-keep-446207-e3`, and keep this table in step with the console.

| Page | Setting | Value |
|---|---|---|
| Clients | Client | `Noodle Map`, of type Web application. Its client ID is `GOOGLE_OAUTH_CLIENT_ID` in [`deploy/server.common.env`](../deploy/server.common.env) and `VITE_GOOGLE_OAUTH_CLIENT_ID` in [`web/.env.production`](../web/.env.production) |
| Clients | Authorized JavaScript origins | `https://noodle-map.marulabs.dev` (production), `http://localhost:8080` (Docker Compose), and `http://localhost:5173`, `http://localhost:5174`, `https://localhost:5173`, `https://localhost:5174` (Vite dev server) |
| Clients | Authorized redirect URIs | None. The Sign-In button hands the ID token to a JavaScript callback |
| Branding | App name | `Noodle Map` |
| Branding | User support email, developer contact email | The administrator's Google account |
| Branding | App logo, home page, terms of service link | Not set |
| Branding | Privacy policy link | `https://noodle-map.marulabs.dev/about#privacy-policy` |
| Branding | Authorized domains | `marulabs.dev` |
| Audience | Publishing status, user type | Testing, External, with no test users. Google still lets any account sign in, because [an app that uses Sign in with Google for name, email and profile only is exempt from the test-user list](https://support.google.com/cloud/answer/15549945); adding any other scope ends the exemption |
| Data Access | Scopes | None |

E2E tests use a fake client ID, so their origins are not listed.
