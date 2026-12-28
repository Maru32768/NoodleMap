package dev.marulabs.noodlemap.backup

import dev.marulabs.noodlemap.db.checkFileLength
import dev.marulabs.noodlemap.db.checkNoSidecars
import dev.marulabs.noodlemap.db.currentMigrationVersion
import dev.marulabs.noodlemap.db.loadMigrations
import dev.marulabs.noodlemap.db.migrate
import dev.marulabs.noodlemap.db.sqliteSidecars
import dev.marulabs.noodlemap.db.withQueryOnlyCopy
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.Path
import java.nio.file.StandardCopyOption.ATOMIC_MOVE
import java.nio.file.StandardCopyOption.REPLACE_EXISTING
import java.sql.Connection
import java.sql.DriverManager
import java.util.zip.GZIPInputStream

private fun Connection.checkSnapshot(file: Path) {
    checkFileLength(file)
    createStatement().use { statement ->
        statement.executeQuery("PRAGMA integrity_check").use {
            check(it.next() && it.getString(1) == "ok" && !it.next()) { "SQLite integrity check failed" }
        }
        check((currentMigrationVersion() ?: 0L) > 0L) { "Missing migration history" }
        statement.executeQuery("SELECT 1 FROM shops LIMIT 1").use { check(it.next()) { "No shops in snapshot" } }
        statement.executeQuery(
            """
            SELECT 1 FROM shops
            WHERE typeof(lat) NOT IN ('integer', 'real') OR lat NOT BETWEEN -90 AND 90
               OR typeof(lng) NOT IN ('integer', 'real') OR lng NOT BETWEEN -180 AND 180
            LIMIT 1
            """.trimIndent(),
        ).use { check(!it.next()) { "Invalid shop coordinates in snapshot" } }
        statement.executeQuery("PRAGMA foreign_key_check").use { check(!it.next()) { "Foreign key check failed" } }
    }
}

// Migration 27 moves draft text but discards image rows without transferring the private objects.
private fun Connection.checkLegacyDrafts() {
    createStatement().use { st ->
        st.executeQuery("SELECT 1 FROM pragma_table_info('meal_records') WHERE name = 'status'").use {
            if (!it.next()) return
        }
        // Migration 27 turns the positions into array order, losing any evidence of ties.
        checkMealOrder(legacyDraftsOnly = true)
        st.executeQuery(
            "SELECT 1 FROM meal_record_images i JOIN meal_records r ON r.id = i.meal_record_id WHERE r.status = 'draft' LIMIT 1",
        ).use {
            check(!it.next()) { "Legacy draft photos require separate recovery before migration" }
        }
    }
}

private fun prepareSnapshot(archive: Path, ledger: Path, candidate: Path) {
    val events = readDeletions(ledger)
    Files.newInputStream(archive).use { input ->
        GZIPInputStream(input).use { Files.copy(it, candidate) }
    }
    check(Files.size(candidate) > 0) { "Empty snapshot" }
    DriverManager.getConnection("jdbc:sqlite:$candidate").use { db ->
        db.checkSnapshot(candidate)
        db.checkLegacyDrafts()
        // Older snapshots may predate api_tokens, legacy_admin or the meal record table names.
        migrate(db, loadMigrations())
        db.checkRestorableSchema()
        db.replayDeletions(events)
        db.checkStoredData()
        // Even a read-only verification can leave sidecars on a WAL database. The server enables WAL on startup.
        db.createStatement().use { st ->
            st.executeQuery("PRAGMA journal_mode = DELETE").use { check(it.next() && it.getString(1) == "delete") }
        }
        db.checkSnapshot(candidate)
    }
}

internal fun withRestoredSnapshot(archive: Path, ledger: Path, directory: Path, block: (Path) -> Unit) {
    val staging = Files.createTempDirectory(directory, ".restore-")
    val candidate = staging.resolve("snapshot.db")
    try {
        prepareSnapshot(archive, ledger, candidate)
        block(candidate)
    } finally {
        candidate.sqliteSidecars().forEach { Files.deleteIfExists(it) }
        Files.deleteIfExists(candidate)
        Files.delete(staging)
    }
}

internal fun installNewDatabase(archive: Path, ledger: Path, target: Path) {
    val destination = target.toAbsolutePath()
    val parent = checkNotNull(destination.parent) { "Database path must have a parent directory" }
    check(Files.isDirectory(parent, NOFOLLOW_LINKS)) { "Database directory does not exist" }
    checkNoExistingDatabase(destination)
    withDeletionLock(ledger) {
        checkNoExistingDatabase(destination)
        withRestoredSnapshot(archive, ledger, parent) { candidate ->
            checkReplacement(candidate, ledger)
            checkNoExistingDatabase(destination)
            // link(2) fails atomically with EEXIST if another process creates destination concurrently,
            // whereas Files.move on Unix falls back to rename(2) and can overwrite a new file.
            Files.createLink(destination, candidate)
        }
    }
}

private fun checkNoExistingDatabase(target: Path) {
    check(Files.notExists(target, NOFOLLOW_LINKS)) { "Database already exists; use replace-stopped instead" }
    checkNoSidecars(target)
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

private fun Path.currentFiles(): List<Path> =
    (listOf(this) + sqliteSidecars().filterNot { Files.notExists(it, NOFOLLOW_LINKS) }).onEach {
        check(Files.isRegularFile(it, NOFOLLOW_LINKS)) { "Expected regular SQLite files" }
    }

private fun checkReplacement(candidate: Path, ledger: Path) {
    check(candidate.currentFiles().size == 1) { "Unexpected sidecar on the restore copy" }
    check(Files.size(candidate) > 0) { "Empty snapshot" }
    withQueryOnlyCopy(candidate) { db ->
        db.checkSnapshot(candidate)
        db.checkRestorableSchema()
        db.checkStoredData()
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
        "install-new" -> {
            require(args.size == 4) { "install-new <backup.db.gz> <private-ledger.json> <database>" }
            installNewDatabase(Path.of(args[1]), Path.of(args[2]), Path.of(args[3]))
            println("Database installed")
        }
        "replace-stopped" -> {
            require(args.size == 4) { "replace-stopped <backup.db.gz> <private-ledger.json> <database>" }
            restoreStoppedDatabase(Path.of(args[1]), Path.of(args[2]), Path.of(args[3]))
            println("Database replaced")
        }
        else -> error("Expected record, verify, install-new or replace-stopped")
    }
}
