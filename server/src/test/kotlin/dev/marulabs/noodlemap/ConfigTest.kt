package dev.marulabs.noodlemap

import io.kotest.assertions.throwables.shouldThrow
import io.kotest.matchers.shouldBe
import io.kotest.matchers.string.shouldContain
import io.kotest.matchers.string.shouldNotContain
import java.nio.file.Files
import java.nio.file.Path
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.io.TempDir

class ConfigTest {

    @Test
    fun `Google subjects are case sensitive and do not appear in config logs`() {
        val config = load("ADMIN_GOOGLE_SUB" to "  Ab123  ")
        config.adminGoogleSub shouldBe "Ab123"
        config.toString() shouldNotContain "Ab123"
        load("ADMIN_GOOGLE_SUB" to " ").adminGoogleSub shouldBe null
    }

    private val required = mapOf("DB_PATH" to "/data/app.db", "SERVER_PORT" to "8080", "GOOGLE_OAUTH_CLIENT_ID" to "cid")

    private fun load(vararg env: Pair<String, String>) = (required + env).let { Config.fromEnv { key -> it[key] } }

    private val connection = Config.R2ConnectionConfig("https://acct.r2.cloudflarestorage.com", "kid", "r2-secret")
    private val sharedR2 = arrayOf(
        "R2_ENDPOINT" to "https://acct.r2.cloudflarestorage.com/",
        "R2_ACCESS_KEY_ID" to "kid", "R2_SECRET_ACCESS_KEY" to "r2-secret",
    )

    @Test
    fun `database seed is opt in and blank disables it`() {
        load().dbSeedPath shouldBe null
        load("DB_SEED_PATH" to " ").dbSeedPath shouldBe null
        load("DB_SEED_PATH" to " /data/default.db ").dbSeedPath shouldBe "/data/default.db"
    }

    @Test
    fun `minimal env yields documented defaults`() {
        load() shouldBe Config(
            dbPath = "/data/app.db",
            serverPort = 8080,
            googleOAuthClientId = "cid",
            adminEmail = "",
            cookieSecure = false,
            googlePlacesApiKey = "",
            backup = Config.BackupConfig(snapshotPath = "/data/app.db.bak"),
            publicBaseUrl = "http://localhost:8080",
            ogR2 = null,
            mealRecordImagesR2 = null,
        )
    }

    @Test
    fun `public base url drops the trailing slash`() {
        load("PUBLIC_BASE_URL" to " https://noodle.example/ ").publicBaseUrl shouldBe "https://noodle.example"
    }

    @Test
    fun `site URLs for OGP use the browser's origin spelling without rewriting a path`() {
        for ((url, expected) in listOf(
            "HTTPS://NOODLE.Example:443/" to "https://noodle.example",
            "HtTP://LOCALHOST:80///" to "http://localhost",
            "HTTPS://NOODLE.Example:8443/Mixed%20Case/" to "https://noodle.example:8443/Mixed%20Case",
            "HTTP://[::1]:8080/" to "http://[::1]:8080",
        )) {
            load("PUBLIC_BASE_URL" to url).publicBaseUrl shouldBe expected
        }
    }

    @Test
    fun `shared R2 connection requires all settings and validates the account endpoint`() {
        for (key in sharedR2.map { it.first }) {
            shouldThrow<IllegalStateException> { load(*sharedR2, key to " ") }.message shouldContain "missing: $key"
        }
        shouldThrow<IllegalStateException> { load(*sharedR2, "R2_ENDPOINT" to "acct.r2.cloudflarestorage.com") }
            .message shouldContain "R2_ENDPOINT"
        shouldThrow<IllegalStateException> { load(*sharedR2, "R2_ENDPOINT" to "https://acct.r2.cloudflarestorage.com/og") }
            .message shouldContain "R2_ENDPOINT must be the account endpoint without a path"
        val cfg = load(*sharedR2)
        cfg.ogR2 shouldBe null
        cfg.mealRecordImagesR2 shouldBe null
        cfg.backup.r2 shouldBe null
    }

    @Test
    fun `public buckets require a bucket and public URL together plus the shared connection`() {
        for (prefix in listOf("OG_R2_", "MEAL_RECORD_IMAGES_R2_")) {
            shouldThrow<IllegalStateException> { load(*sharedR2, "${prefix}BUCKET" to "images") }
                .message shouldContain "missing: ${prefix}PUBLIC_BASE_URL"
            shouldThrow<IllegalStateException> { load(*sharedR2, "${prefix}PUBLIC_BASE_URL" to "https://images.example") }
                .message shouldContain "missing: ${prefix}BUCKET"
            shouldThrow<IllegalStateException> {
                load("${prefix}BUCKET" to "images", "${prefix}PUBLIC_BASE_URL" to "https://images.example")
            }.message shouldContain "requires R2_ENDPOINT, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY"
            shouldThrow<IllegalStateException> {
                load(*sharedR2, "${prefix}BUCKET" to "images", "${prefix}PUBLIC_BASE_URL" to "ftp://images.example")
            }.message shouldContain "${prefix}PUBLIC_BASE_URL"
        }
    }

    @Test
    fun `all stores share one connection while preserving their bucket and publication settings`() {
        val cfg = load(
            *sharedR2,
            "OG_R2_BUCKET" to "og", "OG_R2_PUBLIC_BASE_URL" to "https://og.example/",
            "MEAL_RECORD_IMAGES_R2_BUCKET" to "images", "MEAL_RECORD_IMAGES_R2_PUBLIC_BASE_URL" to "https://images.example/",
            "BACKUP_R2_BUCKET" to "backups",
        )
        cfg.ogR2 shouldBe Config.R2Config("og", connection, "https://og.example")
        cfg.mealRecordImagesR2 shouldBe Config.R2Config("images", connection, "https://images.example")
        cfg.backup.r2 shouldBe Config.BackupR2Config("backups", connection)
        cfg.toString() shouldNotContain "r2-secret"
        cfg.ogR2.toString() shouldNotContain "r2-secret"
        cfg.mealRecordImagesR2.toString() shouldNotContain "r2-secret"
        cfg.backup.toString() shouldNotContain "r2-secret"
        connection.toString() shouldNotContain "r2-secret"
    }

    @Test
    fun `public URLs and R2 endpoints reject embedded secrets without quoting them in errors`() {
        val settings = mapOf(
            "PUBLIC_BASE_URL" to emptyArray<Pair<String, String>>(),
            "R2_ENDPOINT" to emptyArray<Pair<String, String>>(),
            "OG_R2_PUBLIC_BASE_URL" to arrayOf("OG_R2_BUCKET" to "og"),
            "MEAL_RECORD_IMAGES_R2_PUBLIC_BASE_URL" to arrayOf("MEAL_RECORD_IMAGES_R2_BUCKET" to "images"),
        )
        for ((key, extra) in settings) {
            for (url in listOf(
                "https://user:private-input@host.test",
                "https://host.test/?token=private-input",
                "https://host.test/#private-input",
                "not a url private-input",
                "https://host.test:65536",
            )) {
                val failure = shouldThrow<IllegalStateException> { load(*sharedR2, *extra, key to url) }
                failure.message shouldContain key
                failure.message shouldNotContain "private-input"
            }
        }
        shouldThrow<IllegalStateException> { load(*sharedR2, "R2_ENDPOINT" to "https://host.test/private-input") }
            .message shouldNotContain "private-input"
        load(*sharedR2, "BACKUP_R2_BUCKET" to "backups").toString() shouldNotContain "kid"
        connection.toString() shouldNotContain "kid"
    }

    @Test
    fun `public base url must be an absolute http url`() {
        load("PUBLIC_BASE_URL" to "http://localhost:5173").publicBaseUrl shouldBe "http://localhost:5173"
        for (bad in listOf("noodle-map.marulabs.dev", "/r", "https://")) {
            shouldThrow<IllegalStateException> { load("PUBLIC_BASE_URL" to bad) }.message shouldContain "PUBLIC_BASE_URL"
        }
    }

    @Test
    fun `each required var must be present and non-blank`() {
        for (key in required.keys) {
            shouldThrow<IllegalStateException> { Config.fromEnv { (required - key)[it] } }.message shouldContain key
            shouldThrow<IllegalStateException> { load(key to " ") }.message shouldContain key
        }
    }

    @Test
    fun `SERVER_PORT must be an integer`() {
        shouldThrow<IllegalStateException> { load("SERVER_PORT" to "http") }.message shouldContain "SERVER_PORT"
    }

    @Test
    fun `AUTH_COOKIE_SECURE accepts only true or false`() {
        load("AUTH_COOKIE_SECURE" to "true").cookieSecure shouldBe true
        load("AUTH_COOKIE_SECURE" to "false").cookieSecure shouldBe false
        load("AUTH_COOKIE_SECURE" to "").cookieSecure shouldBe false
        shouldThrow<IllegalStateException> { load("AUTH_COOKIE_SECURE" to "yes") }.message shouldContain "AUTH_COOKIE_SECURE"
        shouldThrow<IllegalStateException> { load("AUTH_COOKIE_SECURE" to "TRUE") }
    }

    @Test
    fun `google places api key is optional and trimmed`() {
        load("GOOGLE_PLACES_API_KEY" to " key ").googlePlacesApiKey shouldBe "key"
        load("GOOGLE_PLACES_API_KEY" to "secret-key").toString() shouldNotContain "secret-key"
    }

    @Test
    fun `admin email is trimmed and lowercased`() {
        load("ADMIN_EMAIL" to "  Admin@Example.COM ").adminEmail shouldBe "admin@example.com"
    }

    @Test
    fun `backup paths must not replace the live database or its SQLite sidecars`(@TempDir dir: Path) {
        val db = dir.resolve("data.db")
        val setting = "DB_PATH" to db.toString()
        for (suffix in listOf("", "-wal", "-shm", "-journal")) {
            val alias = dir.resolve("other/../data.db$suffix")
            shouldThrow<IllegalStateException> { load(setting, "BACKUP_PATH" to alias.toString()) }
                .message shouldContain "BACKUP_PATH"
        }
        Files.createFile(db)
        val link = Files.createLink(dir.resolve("linked.db"), db)
        shouldThrow<IllegalStateException> { load(setting, "BACKUP_PATH" to link.toString()) }
            .message shouldContain "BACKUP_PATH"
        load(setting).backup.snapshotPath shouldBe "$db.bak"
    }

    @Test
    fun `the request counts file beside the database cannot be the database, its snapshot or the seed`(@TempDir dir: Path) {
        val db = dir.resolve("data.db")
        val counts = dir.resolve("request_counts.db")
        for (key in listOf("BACKUP_PATH", "DB_SEED_PATH")) {
            for (suffix in listOf("", "-wal", "-shm", "-journal")) {
                shouldThrow<IllegalStateException> { load("DB_PATH" to db.toString(), key to "$counts$suffix") }
                    .message shouldContain "request_counts.db"
            }
        }
        shouldThrow<IllegalStateException> { load("DB_PATH" to counts.toString()) }
            .message shouldContain "request_counts.db"
        load("DB_PATH" to db.toString()).requestCountsPath shouldBe counts.toString()
    }

    @Test
    fun `the seed cannot be a write target for SQLite or a backup`(@TempDir dir: Path) {
        val seed = dir.resolve("default.db")
        val database = dir.resolve("live.db")
        val settings = arrayOf("DB_PATH" to database.toString(), "DB_SEED_PATH" to seed.toString())
        for (suffix in listOf("", "-wal", "-shm", "-journal", ".bak")) {
            shouldThrow<IllegalStateException> {
                load(*settings, "DB_SEED_PATH" to "$database$suffix")
            }.message shouldContain "DB_SEED_PATH"
        }
        Files.writeString(seed, "template")
        val alias = Files.createLink(dir.resolve("alias.db"), seed)
        for (key in listOf("DB_PATH", "BACKUP_PATH")) {
            for (path in listOf(dir.resolve("sub/../default.db"), alias)) {
                shouldThrow<IllegalStateException> { load(*settings, key to path.toString()) }
                    .message shouldContain "DB_SEED_PATH"
            }
        }
        load(*settings).dbSeedPath shouldBe seed.toString()
        Files.readString(seed) shouldBe "template"
    }

    @Test
    fun `database seed and snapshot cannot alias one another's SQLite sidecars in either direction`(@TempDir dir: Path) {
        val paths = mapOf("DB_PATH" to "app.db", "BACKUP_PATH" to "backup.db", "DB_SEED_PATH" to "template.db")
            .mapValues { dir.resolve(it.value).toString() }
        load(*paths.toList().toTypedArray())
        for ((source, path) in paths) {
            for (destination in paths.keys - source) {
                for (suffix in listOf("-wal", "-shm", "-journal")) {
                    shouldThrow<IllegalStateException> {
                        load(*paths.toList().toTypedArray(), destination to "$path$suffix")
                    }
                }
            }
        }

        val seedWal = Files.writeString(dir.resolve("template.db-wal"), "template WAL")
        Files.createLink(dir.resolve("backup.db-journal"), seedWal)
        shouldThrow<IllegalStateException> { load(*paths.toList().toTypedArray()) }
            .message shouldContain "DB_SEED_PATH"
        Files.readString(seedWal) shouldBe "template WAL"
    }

    @Test
    fun `backup bucket must not share either public image bucket`() {
        for (prefix in listOf("OG_R2_", "MEAL_RECORD_IMAGES_R2_")) {
            shouldThrow<IllegalStateException> {
                load(
                    *sharedR2,
                    "${prefix}BUCKET" to "images", "${prefix}PUBLIC_BASE_URL" to "https://images.example",
                    "BACKUP_R2_BUCKET" to " images ",
                )
            }.message shouldContain "BACKUP_R2_BUCKET"
        }
    }

    @Test
    fun `R2 backups default to the prefix covered by the retention policy`() {
        val bucket = "BACKUP_R2_BUCKET" to "backups"
        load(*sharedR2, bucket).backup.prefix shouldBe "db-backup"
        load(*sharedR2, bucket, "BACKUP_R2_PREFIX" to "  ").backup.prefix shouldBe "db-backup"
        load(*sharedR2, bucket, "BACKUP_R2_PREFIX" to "/").backup.prefix shouldBe "db-backup"
    }

    @Test
    fun `backup prefixes cannot be normalized into another retention path`() {
        val bucket = "BACKUP_R2_BUCKET" to "backups"
        for (prefix in listOf(".", "..", " /./ ", "a/./b", "a/../b", "/a//../b", "a/..", "a\nb", "a\tb")) {
            shouldThrow<IllegalStateException> {
                load(*sharedR2, bucket, "BACKUP_R2_PREFIX" to prefix)
            }.message shouldContain "BACKUP_R2_PREFIX"
        }
        for (prefix in listOf("a//b", ".archive/v1.0", "a/.../b", "a/%2E/b", "記録/件数 + 100%")) {
            load(*sharedR2, bucket, "BACKUP_R2_PREFIX" to " /$prefix/ ").backup.keyPrefix shouldBe prefix
        }
    }

    @Test
    fun `the complete R2 key fits the byte limit including its dated name and UUID`() {
        val bucket = "BACKUP_R2_BUCKET" to "backups"
        val suffix = "/2026/12/31/noodle_map-20261231-235959-aaaaaaaa-1111-4222-8333-444455556666.db.gz"
        for (unit in listOf("a", "é", "記", "🍜", "件 + 100%/記")) {
            val size = 1024 - suffix.length
            val bytes = unit.encodeToByteArray().size
            val prefix = unit.repeat(size / bytes) + "x".repeat(size % bytes)
            (prefix + suffix).encodeToByteArray().size shouldBe 1024
            load(*sharedR2, bucket, "BACKUP_R2_PREFIX" to " /$prefix/// ").backup.keyPrefix shouldBe prefix
            shouldThrow<IllegalStateException> {
                load(*sharedR2, bucket, "BACKUP_R2_PREFIX" to "${prefix}x")
            }.message shouldContain "BACKUP_R2_PREFIX"
            load("BACKUP_R2_PREFIX" to "${prefix}x").backup.r2 shouldBe null
        }
    }

    @Test
    fun `backup only requires its bucket and shared connection without any public URL`() {
        val cfg = load(*sharedR2, "BACKUP_R2_BUCKET" to " backups ", "BACKUP_PATH" to "/backups/snap.db", "BACKUP_R2_PREFIX" to "noodle/")
        cfg.backup shouldBe Config.BackupConfig(
            "/backups/snap.db", Config.BackupR2Config("backups", connection), "noodle/",
        )
        cfg.ogR2 shouldBe null
        cfg.mealRecordImagesR2 shouldBe null
        load("BACKUP_PATH" to " ").backup shouldBe Config.BackupConfig("/data/app.db.bak")
        load(*sharedR2, "BACKUP_R2_PREFIX" to "noodle/").backup.r2 shouldBe null
        shouldThrow<IllegalStateException> { load("BACKUP_R2_BUCKET" to "backups") }
            .message shouldContain "requires R2_ENDPOINT, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY"
    }

    @Test
    fun `private draft images are outside the backup retention bucket`() {
        val draft = "MEAL_RECORD_DRAFT_IMAGES_R2_BUCKET" to " draft-images "
        val backup = "BACKUP_R2_BUCKET" to "draft-images"
        for (prefix in listOf("db-backup", "drafts", " /drafts/ ")) {
            val failure = shouldThrow<IllegalStateException> {
                load(*sharedR2, draft, backup, "BACKUP_R2_PREFIX" to prefix)
            }
            failure.message shouldContain "MEAL_RECORD_DRAFT_IMAGES_R2_BUCKET"
            failure.message shouldContain "BACKUP_R2_BUCKET"
        }
        load(*sharedR2, draft, "BACKUP_R2_BUCKET" to "backups").backup.r2?.bucket shouldBe "backups"
    }

    @Test
    fun `draft images bucket requires shared connection and rejects collision with public buckets`() {
        val cfg = load(
            *sharedR2,
            "OG_R2_BUCKET" to "og", "OG_R2_PUBLIC_BASE_URL" to "https://og.example",
            "MEAL_RECORD_IMAGES_R2_BUCKET" to "images", "MEAL_RECORD_IMAGES_R2_PUBLIC_BASE_URL" to "https://images.example",
            "MEAL_RECORD_DRAFT_IMAGES_R2_BUCKET" to " draft-images ",
        )
        cfg.mealRecordDraftImagesR2 shouldBe Config.PrivateR2Config("draft-images", connection)
        cfg.mealRecordDraftImagesR2.toString() shouldNotContain "r2-secret"

        shouldThrow<IllegalStateException> { load("MEAL_RECORD_DRAFT_IMAGES_R2_BUCKET" to "draft-images") }
            .message shouldContain "requires R2_ENDPOINT, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY"
        shouldThrow<IllegalStateException> {
            load(
                *sharedR2,
                "MEAL_RECORD_IMAGES_R2_BUCKET" to "images", "MEAL_RECORD_IMAGES_R2_PUBLIC_BASE_URL" to "https://images.example",
                "MEAL_RECORD_DRAFT_IMAGES_R2_BUCKET" to "images",
            )
        }.message shouldContain "dedicated private bucket"
        shouldThrow<IllegalStateException> {
            load(
                *sharedR2,
                "OG_R2_BUCKET" to "og", "OG_R2_PUBLIC_BASE_URL" to "https://og.example",
                "MEAL_RECORD_DRAFT_IMAGES_R2_BUCKET" to "og",
            )
        }.message shouldContain "dedicated private bucket"
    }
}
