# Database Guidelines

Keep seed data changes focused and reviewable. Schema migrations and queries live in `server/` (`MigrationsTest` keeps them aligned with `.sq` files).

## Encoding and UUIDs

- All SQL, CSV, and Markdown files are UTF-8. Do not rewrite Japanese text after reading it through a garbled terminal.
- Normalize UUID values to lowercase when importing seed CSV data or writing data migrations. Seed CSVs contain uppercase IDs, while SQLite compares `TEXT` case-sensitively and the API emits lowercase UUIDs; uppercase stored IDs can cause `UPDATE ... WHERE id = ?` to match zero rows without error.

## Default Database and Stations

- Local Gradle `run` and Docker Compose copy `db/default.db` only when the destination database does not exist; existing files are never replaced.
- `generate_stations.py` builds `server/src/main/resources/stations.csv` from 国土数値情報 鉄道データ (CC BY 4.0, credited in the UI).
- Run `python3 db/generate_default.py` from the repository root with JDK 21 to regenerate `db/default.db` after CSV or migration changes. Never generate it by copying a live database. Commit CSV changes with the regenerated template; do not commit WAL sidecars or authentication data.

## Testing

For database-facing behavior, prefer focused `server` tests against a real migrated SQLite database. Call out migrations, seed data changes, or data compatibility concerns in PR notes.
