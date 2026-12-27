package dev.marulabs.noodlemap.db

import dev.marulabs.noodlemap.backup.checkRestorableSchema
import dev.marulabs.noodlemap.backup.checkStoredData
import io.kotest.assertions.throwables.shouldThrow
import io.kotest.matchers.shouldBe
import java.nio.file.Files
import java.nio.file.Path
import java.sql.Connection
import java.sql.DriverManager
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.io.TempDir
import org.sqlite.SQLiteConfig

class SeedDatabaseTest {
    @TempDir
    lateinit var directory: Path

    private val seed = Path.of("../db/default.db").toAbsolutePath()

    private fun Connection.count(table: String): Int = createStatement().use { statement ->
        statement.executeQuery("SELECT count(*) FROM $table").use { rows -> rows.next(); rows.getInt(1) }
    }

    @Test
    fun `committed default seed is already at the latest migration with no auth rows`() {
        val readOnly = SQLiteConfig().apply { setReadOnly(true) }.toProperties()
        DriverManager.getConnection("jdbc:sqlite:$seed", readOnly).use { connection ->
            connection.createStatement().use { statement ->
                val applied = statement.executeQuery("SELECT MAX(version_id) FROM goose_db_version WHERE is_applied = 1")
                    .use { rows -> rows.next(); rows.getLong(1) }
                applied shouldBe loadMigrations().maxOf { it.version }
                statement.executeQuery("PRAGMA integrity_check").use { rows -> rows.next(); rows.getString(1) shouldBe "ok" }
                statement.executeQuery("PRAGMA foreign_key_check").use { rows -> rows.next() shouldBe false }
            }
            connection.checkRestorableSchema()
            connection.checkStoredData()
            connection.count("users") shouldBe 0
            connection.count("sessions") shouldBe 0
            connection.count("api_tokens") shouldBe 0
            connection.count("legacy_admin") shouldBe 0
        }
        Files.exists(Path.of("$seed-wal")) shouldBe false
        Files.exists(Path.of("$seed-shm")) shouldBe false
    }

    @Test
    fun `first startup copies a complete seed and subsequent startups preserve changes`() {
        val original = Files.readAllBytes(seed)
        val target = directory.resolve("nested/local.db")
        buildDataSource(target.toString(), seed.toString()).use { source ->
            buildDatabase(source)
            source.connection.use { connection ->
                connection.count("shops") shouldBe 1717
                connection.count("meal_records") shouldBe 888
                connection.count("users") shouldBe 0
                connection.count("sessions") shouldBe 0
                connection.createStatement().use { statement ->
                    statement.executeQuery("PRAGMA integrity_check").use { rows -> rows.next(); rows.getString(1) shouldBe "ok" }
                    statement.executeQuery("PRAGMA foreign_key_check").use { rows -> rows.next() shouldBe false }
                    statement.executeUpdate("DELETE FROM meal_record_shops")
                    statement.executeUpdate("DELETE FROM meal_records")
                }
            }
        }
        buildDataSource(target.toString(), directory.resolve("missing-seed.db").toString()).use { source ->
            buildDatabase(source)
            source.connection.use { it.count("meal_records") shouldBe 0 }
        }
        Files.readAllBytes(seed).contentEquals(original) shouldBe true
        Files.exists(Path.of("$seed-wal")) shouldBe false
        Files.exists(Path.of("$seed-shm")) shouldBe false
    }

    @Test
    fun `an existing empty file is migrated without seeding`() {
        val target = Files.createFile(directory.resolve("empty.db"))
        buildDataSource(target.toString(), seed.toString()).use { source ->
            buildDatabase(source)
            source.connection.use { it.count("shops") shouldBe 0 }
        }
    }

    @Test
    fun `without a seed a missing database starts empty`() {
        buildDataSource(directory.resolve("nested/empty.db").toString()).use { source ->
            buildDatabase(source)
            source.connection.use { it.count("shops") shouldBe 0 }
        }
    }

    @Test
    fun `creating a fresh database never discards sidecars of an empty or missing main file`() {
        for (empty in listOf(false, true)) {
            for (suffix in listOf("-wal", "-shm", "-journal")) {
                val target = directory.resolve("app-$empty$suffix.db")
                if (empty) Files.createFile(target)
                val sidecar = Files.writeString(Path.of("$target$suffix"), "previous".repeat(64))
                for (template in listOf(null, seed)) {
                    shouldThrow<IllegalStateException> {
                        buildDataSource(target.toString(), template?.toString()).use { buildDatabase(it) }
                    }.message shouldBe "Expected a standalone database without SQLite sidecars"
                    Files.exists(target) shouldBe empty
                    if (empty) Files.size(target) shouldBe 0L
                    Files.readString(sidecar) shouldBe "previous".repeat(64)
                }
            }
        }
    }

    @Test
    fun `a copied database still accepts pending migrations`() {
        val target = directory.resolve("older.db")
        buildDataSource(target.toString(), seed.toString()).use { source ->
            source.connection.use { connection ->
                val migrations = loadMigrations()
                val pending = Migration(migrations.maxOf { it.version } + 1,
                    listOf("CREATE TABLE seed_migration_probe (id INTEGER);"), true)
                migrate(connection, migrations + pending)
                connection.count("seed_migration_probe") shouldBe 0
                connection.count("shops") shouldBe 1717
            }
        }
    }

    @Test
    fun `a failed first import never leaves a partial seed to skip on the next start`() {
        val target = directory.resolve("app.db")
        val template = directory.resolve("template.db")
        val original = Files.readAllBytes(seed)
        for (invalid in listOf(byteArrayOf(), "not SQLite".toByteArray(), original.copyOf(original.size / 2))) {
            Files.write(template, invalid)
            shouldThrow<Exception> { prepareDatabaseFile(target, template) }
            Files.exists(target) shouldBe false
            Files.readAllBytes(template).contentEquals(invalid) shouldBe true
            Files.list(directory).use { files -> files.toList() shouldBe listOf(template) }
        }
        val orphan = Files.copy(seed, directory.resolve("broken.db"))
        DriverManager.getConnection("jdbc:sqlite:$orphan").use { conn ->
            conn.createStatement().use {
                it.execute("PRAGMA foreign_keys = OFF")
                it.executeUpdate("DELETE FROM shops")
            }
        }
        shouldThrow<IllegalStateException> { prepareDatabaseFile(target, orphan) }
            .message shouldBe "Seed database contains foreign key violations"
        Files.exists(target) shouldBe false
        prepareDatabaseFile(target, seed)
        Files.mismatch(target, seed) shouldBe -1L
    }

    @Test
    fun `incompatible migration history never leaves the first startup stuck with a broken seed`() {
        val latest = loadMigrations().maxOf { it.version }
        val target = directory.resolve("app.db")
        val template = directory.resolve("template.db")
        for ((sql, problem) in listOf(
            "UPDATE goose_db_version SET version_id = '${latest}x' WHERE version_id = $latest" to "Invalid migration history",
            "UPDATE goose_db_version SET is_applied = 2 WHERE version_id = 0" to "Invalid migration history",
            "UPDATE goose_db_version SET version_id = $latest + 1 WHERE version_id = $latest" to "Unsupported seed migration version",
            "DELETE FROM goose_db_version" to "Missing seed migration history",
            "DELETE FROM goose_db_version WHERE version_id > 0" to "Unsupported seed migration version",
        )) {
            Files.copy(seed, template)
            DriverManager.getConnection("jdbc:sqlite:$template").use { db ->
                db.createStatement().use { st ->
                    check(st.executeUpdate(sql) > 0)
                    st.executeQuery("PRAGMA integrity_check").use { it.getString(1) shouldBe "ok" }
                }
            }
            val bytes = Files.readAllBytes(template)
            shouldThrow<IllegalStateException> { prepareDatabaseFile(target, template) }.message shouldBe problem
            Files.exists(target) shouldBe false
            Files.readAllBytes(template).contentEquals(bytes) shouldBe true
            Files.list(directory).use { files -> files.toList() shouldBe listOf(template) }
            Files.delete(template)
        }
        prepareDatabaseFile(target, seed)
        Files.mismatch(target, seed) shouldBe -1L
    }

    @Test
    fun `a seed from an earlier supported migration can still be installed and upgraded`() {
        val template = directory.resolve("old.db")
        val target = directory.resolve("app.db")
        val migrations = loadMigrations()
        DriverManager.getConnection("jdbc:sqlite:$template").use { migrate(it, migrations.dropLast(1)) }
        val before = Files.readAllBytes(template)
        prepareDatabaseFile(target, template)
        Files.mismatch(target, template) shouldBe -1L
        buildDataSource(target.toString()).use { source ->
            buildDatabase(source)
            source.connection.use { it.currentMigrationVersion() shouldBe migrations.last().version }
        }
        Files.readAllBytes(template).contentEquals(before) shouldBe true
    }

    @Test
    fun `a read-only seed yields a writable standalone database without changing the template`() {
        val template = Files.copy(seed, directory.resolve("read-only.db"))
        val target = directory.resolve("app.db")
        template.toFile().setReadOnly() shouldBe true
        try {
            prepareDatabaseFile(target, template)
            Files.mismatch(template, target) shouldBe -1L
            DriverManager.getConnection("jdbc:sqlite:$target").use { db ->
                db.createStatement().use { it.executeUpdate("CREATE TABLE installed (id INTEGER)") }
            }
            Files.mismatch(template, seed) shouldBe -1L
            Files.list(directory).use { files -> files.toList().toSet() shouldBe setOf(template, target) }
        } finally {
            template.toFile().setWritable(true)
        }
    }

    @Test
    fun `a seed with a broken CHECK constraint never becomes the installed database`() {
        val target = directory.resolve("app.db")
        val template = Files.copy(seed, directory.resolve("invalid.db"))
        DriverManager.getConnection("jdbc:sqlite:$template").use { db ->
            db.createStatement().use { st ->
                st.execute("PRAGMA ignore_check_constraints = ON")
                st.executeUpdate("UPDATE shops SET rate = 101 WHERE rowid = (SELECT min(rowid) FROM shops)")
                st.executeQuery("SELECT count(*) FROM shops WHERE rate = 101").use { it.getInt(1) shouldBe 1 }
            }
        }
        val before = Files.readAllBytes(template)
        shouldThrow<IllegalStateException> { prepareDatabaseFile(target, template) }
            .message shouldBe "Seed database failed integrity_check"
        Files.exists(target) shouldBe false
        Files.readAllBytes(template).contentEquals(before) shouldBe true
    }

    @Test
    fun `seeding never separates or combines SQLite sidecars from different databases`() {
        val target = directory.resolve("app.db")
        val template = Files.copy(seed, directory.resolve("seed.db"))
        for (path in listOf(target, template)) {
            for (suffix in listOf("-wal", "-shm", "-journal")) {
                val sidecar = Files.writeString(Path.of("$path$suffix"), "previous")
                shouldThrow<IllegalStateException> { prepareDatabaseFile(target, template) }
                Files.exists(target) shouldBe false
                Files.readString(sidecar) shouldBe "previous"
                Files.mismatch(template, seed) shouldBe -1L
                Files.delete(sidecar)
            }
        }
    }

    @Test
    fun `a seed containing two databases is not installed`() {
        val target = directory.resolve("app.db")
        val contents = Files.readAllBytes(seed)
        val template = Files.write(directory.resolve("seed.db"), contents + contents)
        shouldThrow<IllegalStateException> { prepareDatabaseFile(target, template) }
            .message shouldBe "Unexpected SQLite file length"
        Files.exists(target) shouldBe false
        Files.size(template) shouldBe 2L * contents.size
    }

    @Test
    fun `a missing configured seed fails without creating an empty database`() {
        val target = directory.resolve("missing.db")
        shouldThrow<java.nio.file.NoSuchFileException> {
            buildDataSource(target.toString(), directory.resolve("absent.db").toString())
        }
        Files.exists(target) shouldBe false
    }
}
