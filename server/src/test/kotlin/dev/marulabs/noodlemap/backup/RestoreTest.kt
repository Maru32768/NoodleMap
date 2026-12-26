package dev.marulabs.noodlemap.backup

import dev.marulabs.noodlemap.db.loadMigrations
import dev.marulabs.noodlemap.db.migrate
import io.kotest.assertions.throwables.shouldThrow
import io.kotest.matchers.shouldBe
import java.nio.file.Files
import java.nio.file.Path
import java.sql.DriverManager
import java.sql.SQLException
import java.util.zip.GZIPOutputStream
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.io.TempDir

class RestoreTest {
    @TempDir
    lateinit var dir: Path

    private val target = "aabbccdd-1111-4222-8333-444455556666"
    private val shop = "11111111-1111-4222-8333-444455556666"
    private val ledger get() = dir.resolve("private.json")

    private fun archive(version: Long = Long.MAX_VALUE, withShop: Boolean = true, extra: List<String> = emptyList()): Path {
        val source = Files.createTempFile(dir, "source-", ".db")
        DriverManager.getConnection("jdbc:sqlite:$source").use { db ->
            migrate(db, loadMigrations().filter { it.version <= version })
            db.createStatement().use { st ->
                if (withShop) st.executeUpdate("INSERT INTO shops(id,name,lat,lng,address) VALUES ('$shop','shop',35,139,'Tokyo')")
                extra.forEach { st.executeUpdate(it) }
            }
        }
        val compressed = Files.createTempFile(dir, "backup-", ".db.gz")
        GZIPOutputStream(Files.newOutputStream(compressed)).use { Files.copy(source, it) }
        return compressed
    }

    @Test
    fun `verification migrates only the private copy and tolerates a snapshot before registration`() {
        Files.writeString(ledger, """[{"type":"account","userId":"$target","deletedAt":"2026-01-01T00:00:00Z"}]""")
        for (registered in listOf(false, true)) {
            val users = if (registered) {
                listOf("INSERT INTO users(id,email,google_sub) VALUES ('$target','test@example.com','subject')")
            } else {
                emptyList()
            }
            val compressed = archive(version = 23, extra = users)
            val original = Files.readAllBytes(compressed)
            withRestoredSnapshot(compressed, ledger, dir) { staged ->
                DriverManager.getConnection("jdbc:sqlite:$staged").use { db ->
                    db.createStatement().use { st ->
                        st.executeQuery("SELECT 1 FROM users").use { it.next() shouldBe false }
                        st.executeQuery("SELECT 1 FROM api_tokens").use { it.next() shouldBe false }
                        st.executeQuery("SELECT 1 FROM legacy_admin").use { it.next() shouldBe false }
                        st.executeQuery("SELECT id FROM shops").use { it.getString(1) shouldBe shop }
                    }
                }
            }
            Files.readAllBytes(compressed).contentEquals(original) shouldBe true
            Files.list(dir).use { entries -> entries.noneMatch { Files.isDirectory(it) } } shouldBe true
        }
    }

    @Test
    fun `incomplete archives and a missing deletion file never produce a replacement`() {
        val valid = archive()
        shouldThrow<java.nio.file.NoSuchFileException> { withRestoredSnapshot(valid, ledger, dir) { error("unexpected") } }
        Files.writeString(ledger, "[]")
        val truncated = Files.write(dir.resolve("truncated.db.gz"), Files.readAllBytes(valid).dropLast(8).toByteArray())
        shouldThrow<java.io.EOFException> { withRestoredSnapshot(truncated, ledger, dir) { error("unexpected") } }
        val empty = archive(withShop = false)
        shouldThrow<IllegalStateException> { withRestoredSnapshot(empty, ledger, dir) { error("unexpected") } }
            .message shouldBe "No shops in snapshot"
        val missing = archive(extra = listOf("DROP TABLE api_tokens"))
        shouldThrow<SQLException> { withRestoredSnapshot(missing, ledger, dir) { error("unexpected") } }
        val orphan = archive(extra = listOf(
            "PRAGMA foreign_keys = OFF",
            "INSERT INTO meal_record_shops VALUES ('$target','$shop',0)",
        ))
        shouldThrow<IllegalStateException> { withRestoredSnapshot(orphan, ledger, dir) { error("unexpected") } }
            .message shouldBe "Foreign key check failed"
        Files.list(dir).use { entries -> entries.noneMatch { Files.isDirectory(it) } } shouldBe true
    }
}
