package dev.marulabs.noodlemap.backup

import dev.marulabs.noodlemap.db.loadMigrations
import dev.marulabs.noodlemap.db.migrate
import java.nio.file.Files
import java.nio.file.Path
import java.sql.Connection
import java.sql.DriverManager
import java.util.zip.GZIPInputStream

private fun Connection.checkSnapshot() {
    createStatement().use { statement ->
        statement.executeQuery("PRAGMA integrity_check").use {
            check(it.next() && it.getString(1) == "ok" && !it.next()) { "SQLite integrity check failed" }
        }
        statement.executeQuery("SELECT max(version_id) FROM goose_db_version WHERE is_applied = 1").use {
            check(it.next() && it.getLong(1) > 0) { "Missing migration history" }
        }
        statement.executeQuery("SELECT 1 FROM shops LIMIT 1").use { check(it.next()) { "No shops in snapshot" } }
        statement.executeQuery("PRAGMA foreign_key_check").use { check(!it.next()) { "Foreign key check failed" } }
    }
}

private fun prepareSnapshot(archive: Path, ledger: Path, candidate: Path) {
    val events = readDeletions(ledger)
    Files.newInputStream(archive).use { input ->
        GZIPInputStream(input).use { Files.copy(it, candidate) }
    }
    check(Files.size(candidate) > 0) { "Empty snapshot" }
    DriverManager.getConnection("jdbc:sqlite:$candidate").use { db ->
        db.checkSnapshot()
        // Older snapshots may predate api_tokens, legacy_admin or the meal record table names.
        migrate(db, loadMigrations())
        db.createStatement().use { st ->
            for (table in listOf(
                "users", "sessions", "api_tokens", "legacy_admin", "tags", "shops_tags", "shop_links", "venues",
                "meal_records", "meal_record_shops", "meal_record_images", "meal_record_menu_items",
                "shop_representative_meal_records", "meal_record_drafts", "meal_record_draft_images",
            )) {
                st.executeQuery("SELECT 1 FROM $table LIMIT 0").close()
            }
        }
        db.replayDeletions(events)
        db.checkSnapshot()
    }
}

internal fun withRestoredSnapshot(archive: Path, ledger: Path, directory: Path, block: (Path) -> Unit) {
    val staging = Files.createTempDirectory(directory, ".restore-")
    val candidate = staging.resolve("snapshot.db")
    try {
        prepareSnapshot(archive, ledger, candidate)
        block(candidate)
    } finally {
        for (suffix in listOf("-wal", "-shm", "-journal", "")) {
            Files.deleteIfExists(staging.resolve("snapshot.db$suffix"))
        }
        Files.delete(staging)
    }
}

fun main(args: Array<String>) {
    when (args.firstOrNull()) {
        "record" -> {
            require(args.size == 2) { "record <private-ledger.json>" }
            recordDeletion(Path.of(args[1]), System.`in`.bufferedReader(Charsets.UTF_8).readText())
            println("Deletion recorded")
        }
        "verify" -> {
            require(args.size == 3) { "verify <backup.db.gz> <private-ledger.json>" }
            val archive = Path.of(args[1]).toAbsolutePath()
            withRestoredSnapshot(archive, Path.of(args[2]), archive.parent) {
                println("Snapshot verified after replaying deletions")
            }
        }
        else -> error("Expected record or verify")
    }
}
