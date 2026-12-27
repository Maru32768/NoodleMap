package dev.marulabs.noodlemap.db

import app.cash.sqldelight.ColumnAdapter
import app.cash.sqldelight.driver.jdbc.asJdbcDriver
import com.zaxxer.hikari.HikariConfig
import com.zaxxer.hikari.HikariDataSource
import dev.marulabs.noodlemap.common.storedUuidOrNull
import java.sql.Connection
import java.sql.DriverManager
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.Path
import java.util.UUID
import javax.sql.DataSource
import org.slf4j.LoggerFactory
import org.sqlite.SQLiteConfig
import org.sqlite.SQLiteOpenMode

private val log = LoggerFactory.getLogger("Database")

/** UUID <-> lowercase text. `UUID.toString()` is already lowercase (CLAUDE.md rule). */
object UuidAdapter : ColumnAdapter<UUID, String> {
    override fun decode(databaseValue: String): UUID = checkNotNull(storedUuidOrNull(databaseValue)) { "Invalid stored UUID" }
    override fun encode(value: UUID): String = value.toString()
}

/**
 * Builds the pooled SQLite [HikariDataSource] that [buildDatabase] migrates and wraps.
 *
 * WAL + busy_timeout + foreign_keys=ON. WAL is
 * persistent on the file; busy_timeout and foreign_keys are PER-CONNECTION, so sqlite-jdbc
 * applies them (as [SQLiteConfig] driver properties) whenever it opens a pooled connection.
 * Not Hikari `connectionInitSql`: sqlite-jdbc runs only the first statement of a
 * multi-statement string, which left foreign_keys OFF.
 */
fun buildDataSource(dbPath: String, seedPath: String? = null): HikariDataSource {
    prepareDatabaseFile(Path.of(dbPath), seedPath?.let(Path::of))
    val cfg = HikariConfig().apply {
        jdbcUrl = "jdbc:sqlite:$dbPath"
        driverClassName = "org.sqlite.JDBC"
        // Modest pool; drop to 1 if SQLITE_BUSY appears under write contention.
        maximumPoolSize = 6
        // Per-connection PRAGMAs. journal_mode=WAL is persistent but harmless to repeat.
        dataSourceProperties = SQLiteConfig().apply {
            setJournalMode(SQLiteConfig.JournalMode.WAL)
            setBusyTimeout(5000)
            enforceForeignKeys(true)
        }.toProperties()
    }
    return HikariDataSource(cfg)
}

internal fun prepareDatabaseFile(target: Path, seed: Path?) {
    if (Files.exists(target, NOFOLLOW_LINKS)) {
        if (Files.isRegularFile(target) && Files.size(target) == 0L) checkNoSidecars(target)
        return
    }
    target.toAbsolutePath().parent?.let { Files.createDirectories(it) }
    // Opening a fresh SQLite database can remove an older generation's sidecars.
    checkNoSidecars(target)
    if (seed == null) return
    val template = seed.toRealPath()
    check(Files.isRegularFile(template) && Files.size(template) > 0) { "Expected a nonempty SQLite seed file" }
    checkNoSidecars(template)

    // A failed copy left at the destination would count as an existing database on the next startup.
    val staging = Files.createTempDirectory(target.toAbsolutePath().parent, ".seed-")
    val copy = staging.resolve("seed.db")
    try {
        // A path-to-path copy can inherit the template's read-only attribute.
        Files.newInputStream(template).use { Files.copy(it, copy) }
        checkDatabaseCopy(copy, "Seed database") { db ->
            val current = checkNotNull(db.currentMigrationVersion()) { "Missing seed migration history" }
            check(loadMigrations().any { it.version == current }) { "Unsupported seed migration version" }
        }
        checkNoSidecars(template)
        checkNoSidecars(target)
        check(Files.mismatch(copy, template) == -1L) { "Seed changed during initialization" }
        // ATOMIC_MOVE may replace a file created by another process even without REPLACE_EXISTING.
        Files.move(copy, target)
    } finally {
        Files.list(staging).use { files -> files.forEach { Files.deleteIfExists(it) } }
        Files.delete(staging)
    }
}

internal fun <T> withQueryOnlyCopy(copy: Path, block: (Connection) -> T): T {
    // integrity_check can skip CHECK constraints on a read-only file. Use a private,
    // writable copy without CREATE and forbid SQL writes on the verification connection.
    check(Files.isWritable(copy)) { "Expected a writable verification copy" }
    val options = SQLiteConfig().apply { resetOpenMode(SQLiteOpenMode.CREATE) }.toProperties()
    return DriverManager.getConnection("jdbc:sqlite:$copy", options).use { db ->
        db.createStatement().use { it.execute("PRAGMA query_only = ON") }
        block(db)
    }
}

// integrity_check only visits the pages SQLite considers part of the database.
// Call this on a standalone, checkpointed copy, never on a live WAL database.
internal fun Connection.checkFileLength(copy: Path) {
    createStatement().use { st ->
        fun readPragma(sql: String) = st.executeQuery(sql).use {
            check(it.next())
            it.getLong(1)
        }
        val pageSize = readPragma("PRAGMA page_size")
        val pages = readPragma("PRAGMA page_count")
        check(pages > 0 && Files.size(copy) == pageSize * pages) { "Unexpected SQLite file length" }
    }
}

internal fun checkDatabaseCopy(
    copy: Path,
    label: String,
    allowLegacyOrphans: Boolean = false,
    verify: (Connection) -> Unit = {},
) {
    withQueryOnlyCopy(copy) { db ->
        db.checkFileLength(copy)
        db.createStatement().use { st ->
            st.executeQuery("PRAGMA integrity_check").use {
                check(it.next() && it.getString(1) == "ok" && !it.next()) { "$label failed integrity_check" }
            }
            if (allowLegacyOrphans) {
                warnForeignKeyViolations(db)
            } else {
                st.executeQuery("PRAGMA foreign_key_check").use {
                    check(!it.next()) { "$label contains foreign key violations" }
                }
            }
        }
        verify(db)
    }
}

internal fun Path.sqliteSidecars() = listOf("-wal", "-shm", "-journal").map { resolveSibling("$fileName$it") }

internal fun checkNoSidecars(path: Path) {
    check(path.sqliteSidecars().all { Files.notExists(it, NOFOLLOW_LINKS) }) {
        "Expected a standalone database without SQLite sidecars"
    }
}

fun buildDatabase(dataSource: DataSource): NoodleMapDb {
    val driver = dataSource.asJdbcDriver()
    dataSource.connection.use {
        migrate(it, loadMigrations())
        warnForeignKeyViolations(it)
        warnLegacyShopImages(it)
    }
    return NoodleMapDb(
        driver = driver,
        usersAdapter = Users.Adapter(idAdapter = UuidAdapter),
        sessionsAdapter = Sessions.Adapter(idAdapter = UuidAdapter, user_idAdapter = UuidAdapter),
        api_tokensAdapter = Api_tokens.Adapter(idAdapter = UuidAdapter, user_idAdapter = UuidAdapter),
        shopsAdapter = Shops.Adapter(idAdapter = UuidAdapter),
        tagsAdapter = Tags.Adapter(idAdapter = UuidAdapter),
        shops_tagsAdapter = Shops_tags.Adapter(
            idAdapter = UuidAdapter,
            shop_idAdapter = UuidAdapter,
            tag_idAdapter = UuidAdapter,
        ),
        shop_imagesAdapter = Shop_images.Adapter(idAdapter = UuidAdapter, shop_idAdapter = UuidAdapter),
        shop_linksAdapter = Shop_links.Adapter(idAdapter = UuidAdapter, shop_idAdapter = UuidAdapter),
        meal_recordsAdapter = Meal_records.Adapter(idAdapter = UuidAdapter, venue_idAdapter = UuidAdapter),
        meal_record_shopsAdapter = Meal_record_shops.Adapter(meal_record_idAdapter = UuidAdapter, shop_idAdapter = UuidAdapter),
        shop_representative_meal_recordsAdapter = Shop_representative_meal_records.Adapter(shop_idAdapter = UuidAdapter, meal_record_idAdapter = UuidAdapter),
        venuesAdapter = Venues.Adapter(idAdapter = UuidAdapter),
        meal_record_imagesAdapter = Meal_record_images.Adapter(idAdapter = UuidAdapter, meal_record_idAdapter = UuidAdapter),
        meal_record_menu_itemsAdapter = Meal_record_menu_items.Adapter(idAdapter = UuidAdapter, meal_record_idAdapter = UuidAdapter),
        meal_record_draftsAdapter = Meal_record_drafts.Adapter(idAdapter = UuidAdapter),
        meal_record_draft_imagesAdapter = Meal_record_draft_images.Adapter(idAdapter = UuidAdapter, draft_idAdapter = UuidAdapter),
    )
}

private const val VIOLATION_ROWIDS_LOGGED = 5

/** `shop_images` is unused legacy; its rows are reported so the table can be dropped deliberately later. */
private fun warnLegacyShopImages(conn: Connection) {
    val rows = conn.createStatement().use { st -> st.executeQuery("SELECT count(*) FROM shop_images").use { it.getLong(1) } }
    if (rows > 0) log.warn("legacy shop_images holds {} rows; no code uses them (drop the table once they are not needed)", rows)
}

/**
 * Logs one WARN summarising rows whose foreign key points at nothing, per table. Enforcement
 * used to be silently off, so an existing database may hold such orphans; they are reported,
 * never deleted, and do not fail boot.
 */
private fun warnForeignKeyViolations(conn: Connection) {
    val rowIdsByTable = linkedMapOf<String, MutableList<Long>>()
    conn.createStatement().use { st ->
        st.executeQuery("PRAGMA foreign_key_check").use { rs ->
            while (rs.next()) rowIdsByTable.getOrPut(rs.getString("table")) { mutableListOf() } += rs.getLong("rowid")
        }
    }
    if (rowIdsByTable.isEmpty()) return
    val summary = rowIdsByTable.entries.joinToString("; ") { (table, rowIds) ->
        val shown = rowIds.take(VIOLATION_ROWIDS_LOGGED).joinToString(", ")
        "$table: ${rowIds.size} (rowid $shown${if (rowIds.size > VIOLATION_ROWIDS_LOGGED) ", ..." else ""})"
    }
    log.warn("foreign key violations (rows referencing missing parents, left in place): {}", summary)
}
