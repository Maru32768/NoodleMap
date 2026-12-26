package dev.marulabs.noodlemap.backup

import dev.marulabs.noodlemap.db.loadMigrations
import dev.marulabs.noodlemap.db.migrate
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.Path
import java.nio.file.StandardCopyOption.ATOMIC_MOVE
import java.nio.file.StandardCopyOption.REPLACE_EXISTING
import java.sql.Connection
import java.sql.DriverManager
import java.util.zip.GZIPInputStream
import org.sqlite.SQLiteConfig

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
        db.checkCurrentSchema()
        db.replayDeletions(events)
        // Even a read-only verification can leave sidecars on a WAL database. The server enables WAL on startup.
        db.createStatement().use { st ->
            st.executeQuery("PRAGMA journal_mode = DELETE").use { check(it.next() && it.getString(1) == "delete") }
        }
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
        for (suffix in sidecarSuffixes + "") {
            Files.deleteIfExists(staging.resolve("snapshot.db$suffix"))
        }
        Files.delete(staging)
    }
}

private fun Connection.checkCurrentSchema() {
    val current = loadMigrations().maxOf { it.version }
    createStatement().use { st ->
        st.executeQuery("SELECT max(version_id) FROM goose_db_version WHERE is_applied = 1").use {
            check(it.next() && it.getLong(1) == current) { "Unexpected snapshot schema version" }
        }
        for (table in listOf(
            "users", "sessions", "api_tokens", "legacy_admin", "tags", "shops_tags", "shop_links", "shop_images", "venues",
            "meal_records", "meal_record_shops", "meal_record_images", "meal_record_menu_items",
            "shop_representative_meal_records", "meal_record_drafts", "meal_record_draft_images",
        )) {
            st.executeQuery("SELECT 1 FROM $table LIMIT 0").close()
        }
    }
}

internal fun restoreStoppedDatabase(archive: Path, ledger: Path, target: Path) {
    check(target.currentFiles().none { Files.isSameFile(it, archive) || Files.isSameFile(it, ledger) }) {
        "Restore inputs must be separate from the installed database"
    }
    withDeletionLock(ledger) {
        withRestoredSnapshot(archive, ledger, target.toAbsolutePath().parent) { candidate ->
            replaceStoppedDatabase(target, candidate, ledger)
        }
    }
}

private val sidecarSuffixes = listOf("-wal", "-shm", "-journal")

private fun Path.sidecars() = sidecarSuffixes.map { resolveSibling("$fileName$it") }

private fun Path.currentFiles(): List<Path> =
    (listOf(this) + sidecars().filterNot { Files.notExists(it, NOFOLLOW_LINKS) }).onEach {
        check(Files.isRegularFile(it, NOFOLLOW_LINKS)) { "Expected regular SQLite files" }
    }

private fun checkReplacement(candidate: Path, ledger: Path) {
    check(candidate.currentFiles().size == 1) { "Unexpected sidecar on the restore copy" }
    check(Files.size(candidate) > 0) { "Empty snapshot" }
    val readOnly = SQLiteConfig().apply { setReadOnly(true) }.toProperties()
    DriverManager.getConnection("jdbc:sqlite:$candidate", readOnly).use { db ->
        db.checkSnapshot()
        db.checkCurrentSchema()
        db.checkDeletionsAbsent(readDeletions(ledger))
    }
    check(candidate.currentFiles().size == 1) { "Restore copy still has sidecars" }
}

internal fun replaceStoppedDatabase(target: Path, candidate: Path, ledger: Path): Path {
    val originals = target.currentFiles()
    val saved = Files.createTempDirectory(target.toAbsolutePath().parent, "backup-before-restore.")
    println("Recovery directory: $saved")
    for (file in originals) {
        Files.copy(file, saved.resolve(file.fileName))
    }
    checkReplacement(candidate, ledger)
    check(target.currentFiles() == originals && originals.all { Files.mismatch(it, saved.resolve(it.fileName)) == -1L }) {
        "Database changed while making the recovery copy"
    }

    val removed = mutableListOf<Path>()
    try {
        for (file in originals.drop(1)) {
            Files.delete(file)
            removed.add(file)
        }
        Files.move(candidate, target, ATOMIC_MOVE, REPLACE_EXISTING)
    } catch (failure: Exception) {
        for (file in removed) {
            runCatching { Files.copy(saved.resolve(file.fileName), file) }.onFailure(failure::addSuppressed)
        }
        throw failure
    }
    return saved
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
            val ledger = Path.of(args[2])
            withRestoredSnapshot(archive, ledger, archive.parent) { candidate ->
                checkReplacement(candidate, ledger)
                println("Snapshot verified after replaying deletions")
            }
        }
        "replace-stopped" -> {
            require(args.size == 4) { "replace-stopped <backup.db.gz> <private-ledger.json> <database>" }
            restoreStoppedDatabase(Path.of(args[1]), Path.of(args[2]), Path.of(args[3]))
            println("Database replaced")
        }
        else -> error("Expected record, verify or replace-stopped")
    }
}
