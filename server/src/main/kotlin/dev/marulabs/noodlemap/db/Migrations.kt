package dev.marulabs.noodlemap.db

import java.nio.file.FileSystems
import java.nio.file.Files
import java.nio.file.Path
import java.sql.Connection
import kotlin.io.path.name
import kotlin.io.path.readText
import org.slf4j.LoggerFactory

/**
 * A goose-format SQL migration (`-- +goose Up` / `Down` / `StatementBegin` / `StatementEnd` /
 * `NO TRANSACTION`). Only the Up section is kept; this server never migrates down.
 */
data class Migration(val version: Long, val statements: List<String>, val useTransaction: Boolean)

private val log = LoggerFactory.getLogger("Migrations")

private const val MIGRATIONS_DIR = "/db/migrations"

fun loadMigrations(): List<Migration> {
    val uri = Migration::class.java.getResource(MIGRATIONS_DIR)?.toURI()
        ?: error("classpath resource $MIGRATIONS_DIR not found")
    if (uri.scheme != "jar") return readMigrations(Path.of(uri))
    return FileSystems.newFileSystem(uri, emptyMap<String, Any>()).use { readMigrations(it.getPath(MIGRATIONS_DIR)) }
}

private fun readMigrations(dir: Path): List<Migration> =
    Files.list(dir).use { files ->
        files.filter { it.name.endsWith(".sql") }
            .map { parseGooseMigration(versionOf(it.name), it.readText()) }
            .toList()
    }.sortedBy { it.version }.also { migrations ->
        val dupes = migrations.groupBy { it.version }.filterValues { it.size > 1 }.keys
        require(dupes.isEmpty()) { "duplicate migration versions: $dupes" }
    }

private fun versionOf(fileName: String): Long =
    fileName.substringBefore('_').toLongOrNull()
        ?: error("migration file name must start with a numeric version: $fileName")

fun parseGooseMigration(version: Long, sql: String): Migration {
    val statements = mutableListOf<String>()
    val current = StringBuilder()
    var section: String? = null
    var inBlock = false
    var useTransaction = true

    for (line in sql.lines()) {
        val directive = line.trim().takeIf { it.startsWith("-- +goose") }?.removePrefix("-- +goose")?.trim()
        when {
            directive == "NO TRANSACTION" -> useTransaction = false
            directive == "Up" || directive == "Down" -> section = directive
            section != "Up" -> Unit
            directive == "StatementBegin" -> inBlock = true
            directive == "StatementEnd" -> {
                inBlock = false
                statements += current.toString().trim()
                current.clear()
            }
            inBlock -> current.appendLine(line)
            line.trim().startsWith("--") || line.isBlank() -> Unit
            else -> {
                current.appendLine(line)
                if (line.trimEnd().endsWith(";")) {
                    statements += current.toString().trim()
                    current.clear()
                }
            }
        }
    }
    check(!inBlock) { "migration $version: unterminated StatementBegin" }
    check(current.isBlank()) { "migration $version: trailing statement without ';'" }
    if (!useTransaction) {
        // The version is recorded just before the last COMMIT (see apply), so anything after it would
        // run unrecorded and be skipped for good if it failed. Only connection PRAGMAs may follow.
        val commitAt = lastCommitIndex(statements)
        check(commitAt < 0 || statements.drop(commitAt + 1).all { it.startsWith("PRAGMA", ignoreCase = true) }) {
            "migration $version: only PRAGMA statements may follow the last COMMIT of a NO TRANSACTION migration"
        }
    }
    return Migration(version, statements, useTransaction)
}

private val COMMIT = Regex("""(?i)(COMMIT|END)(\s+TRANSACTION)?\s*;?""")

/** Index of the last statement that commits (COMMIT / END, optionally with TRANSACTION), or -1. */
private fun lastCommitIndex(statements: List<String>): Int = statements.indexOfLast { COMMIT.matches(it.trim()) }

/**
 * Applies pending [migrations], tracking them in goose's own `goose_db_version` table so a
 * database migrated by the Go server needs no reconciliation (and the Go server can still
 * read one migrated here).
 */
fun migrate(conn: Connection, migrations: List<Migration>) {
    conn.createStatement().use { st ->
        st.executeUpdate(
            """
            CREATE TABLE IF NOT EXISTS goose_db_version (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                version_id INTEGER NOT NULL,
                is_applied INTEGER NOT NULL,
                tstamp TIMESTAMP DEFAULT (datetime('now'))
            )
            """.trimIndent(),
        )
    }
    val current = conn.currentMigrationVersion() ?: 0L.also { recordVersion(conn, it) }
    val latest = migrations.maxOfOrNull { it.version } ?: 0L
    check(current <= latest) { "database is at migration $current, newer than this build's latest ($latest)" }

    val pending = migrations.filter { it.version > current }
    if (pending.isEmpty()) {
        log.info("database schema up to date at migration {}", current)
        return
    }
    for (m in pending) {
        log.info("applying migration {}", m.version)
        if (m.useTransaction) inTransaction(conn) { apply(conn, m) } else applyWithoutTransaction(conn, m)
    }
}

/**
 * The SQL of a NO TRANSACTION migration runs its own BEGIN/COMMIT and toggles foreign_keys
 * around it; this function adds no transaction. On failure, roll back whatever it left open and restore enforcement, so the connection
 * does not go back to the pool mid-transaction or with foreign keys OFF.
 */
private fun applyWithoutTransaction(conn: Connection, m: Migration) {
    try {
        apply(conn, m)
    } catch (e: Throwable) {
        runCatching { conn.createStatement().use { it.execute("ROLLBACK") } }
        runCatching { conn.createStatement().use { it.execute("PRAGMA foreign_keys = ON") } }
        throw e
    }
}

/**
 * Runs the statements and records the version. A NO TRANSACTION migration that opens its own transaction
 * gets the version recorded just before its last COMMIT, so a crash after that COMMIT cannot leave the
 * schema changed but unrecorded (a re-run would then fail on, e.g., ADD COLUMN).
 */
private fun apply(conn: Connection, m: Migration) {
    val recordAt = if (m.useTransaction) -1 else lastCommitIndex(m.statements)
    conn.createStatement().use { st ->
        m.statements.forEachIndexed { i, sql ->
            if (i == recordAt) recordVersion(conn, m.version)
            st.execute(sql)
        }
    }
    if (recordAt < 0) recordVersion(conn, m.version)
}

internal fun Connection.currentMigrationVersion(): Long? = createStatement().use { st ->
    // SQLite orders text above every integer, but JDBC can read a numeric prefix as a valid version.
    st.executeQuery(
        """
        SELECT max(CASE WHEN is_applied = 1 THEN version_id END),
               count(*) FILTER (WHERE typeof(version_id) <> 'integer' OR version_id < 0
                                   OR typeof(is_applied) <> 'integer' OR is_applied NOT IN (0, 1))
        FROM goose_db_version
        """.trimIndent(),
    ).use { rows ->
        check(rows.next() && rows.getLong(2) == 0L) { "Invalid migration history" }
        rows.getLong(1).takeUnless { rows.wasNull() }
    }
}

private fun recordVersion(conn: Connection, version: Long) {
    conn.prepareStatement("INSERT INTO goose_db_version (version_id, is_applied) VALUES (?, 1)").use {
        it.setLong(1, version)
        it.executeUpdate()
    }
}

private fun inTransaction(conn: Connection, block: () -> Unit) {
    conn.autoCommit = false
    try {
        block()
        conn.commit()
    } catch (e: Throwable) {
        conn.rollback()
        throw e
    } finally {
        conn.autoCommit = true
    }
}
