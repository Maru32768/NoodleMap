# Server (Kotlin) Guidelines

JDK 21 is required; see `server/build.gradle.kts` for stack details and Gradle tasks (`run`, `test`, `build`, `fabriktGenerate`, `jacocoTestReport`).

## Tests

- No mocks or fake app classes, apart from the Google credential check below. Tests use a real migrated SQLite file and the real app via the `testApp`/`withTestDb` fixture in `src/test/kotlin/.../TestApp.kt`.
- Authenticate by seeding a user and session row (`seedSession`, `adminToken`, `userToken`) and sending the token as the session cookie. Google's token check cannot run offline, so a test that needs a sign-in to succeed passes `verifyGoogleCredential` to `testApp`; that is the only part of the app a test replaces.

## Generated code

- **Do not edit** `src/generated/kotlin/**` (Fabrikt output, committed). Change `../typespec/main.tsp` and run `npm run api:generate` from the repository root (it runs `fabriktGenerate`).
- SQLDelight code is generated into `build/` from the `.sq` files — edit the `.sq`, not the output.

## Schema changes

- The real schema comes from the goose-format SQL files in `src/main/resources/db/migrations/`. They are applied at startup by `db/Migrations.kt` and tracked in `goose_db_version`.
- To change the schema:
  1. Add the next numbered file, e.g. `00025_<description>.sql`, with a `-- +goose Up` section. Wrap triggers and other multi-statement bodies in `StatementBegin`/`StatementEnd`.
  2. Mirror the change in the matching `.sq` `CREATE TABLE`. The `.sq` files are only SQLDelight's compile-time schema; it can't parse the modtime triggers.
  3. Run `./gradlew test`. `MigrationsTest` fails if the `.sq` columns or indexes drift from the migrated schema.
- Never edit a migration once it is on `master`: a deployed database may already have applied it.

## Conventions

- Errors: throw `DomainException` subtypes (each owns its status/type/fieldErrors); rendered centrally by `installStatusPages`. Don't leak internal exception strings.
- Auth: enforce per-handler via `SessionService.requireUser`/`requireAdmin` (cookie sessions only) or `requireShopEditor` (admin cookie session or 24-hour Bearer API token, strictly scoped to `POST /api/v1/auth/shops`, `PUT /api/v1/auth/shops/{id}`, `GET /api/v1/auth/geocode`, and `GET /api/v1/auth/google-places/autocomplete`). Sessions and API tokens are opaque tokens hashed in the DB — never JWT sessions. Don't install ForwardedHeaders (trust no proxy).
- Store UUIDs as lowercase text (`UuidAdapter`).
- Keep handlers thin; put new code in the package of its domain (`auth`, `shops`, `mealrecords`, `places`, `geocode`, `og`, `db`, `backup`, `jobs`, `stats`), and shared plumbing in `common`, `errors` or `http`.
