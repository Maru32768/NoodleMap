package dev.marulabs.noodlemap.backup

import aws.sdk.kotlin.services.s3.model.S3Exception
import aws.smithy.kotlin.runtime.content.ByteStream
import aws.smithy.kotlin.runtime.content.toInputStream
import com.sun.net.httpserver.HttpServer
import com.zaxxer.hikari.HikariConfig
import com.zaxxer.hikari.HikariDataSource
import dev.marulabs.noodlemap.Config
import dev.marulabs.noodlemap.TestDb
import dev.marulabs.noodlemap.errors.DomainException
import dev.marulabs.noodlemap.jobs.startBackgroundJobs
import dev.marulabs.noodlemap.session
import dev.marulabs.noodlemap.testApp
import dev.marulabs.noodlemap.withTestDb
import io.kotest.assertions.throwables.shouldThrow
import io.kotest.matchers.shouldBe
import io.kotest.matchers.string.shouldContain
import io.kotest.matchers.string.shouldEndWith
import io.kotest.matchers.string.shouldStartWith
import io.ktor.client.request.post
import io.ktor.http.ContentType
import io.ktor.http.HttpStatusCode
import io.ktor.http.contentType
import io.ktor.server.testing.testApplication
import java.net.InetSocketAddress
import java.nio.file.Files
import java.nio.file.Path
import java.sql.Connection
import java.sql.DriverManager
import java.sql.SQLException
import java.time.Instant
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.zip.GZIPInputStream
import javax.sql.DataSource
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.jupiter.api.Test

class BackupTest {
    private fun Path.userEmails(): List<String> = DriverManager.getConnection("jdbc:sqlite:$this").use { c ->
        c.createStatement().executeQuery("SELECT email FROM users ORDER BY email").use { rs ->
            buildList { while (rs.next()) add(rs.getString(1)) }
        }
    }

    private val TestDb.snapshot: Path get() = Path.of(config.backup.snapshotPath)

    @Test
    fun `an invalidated observer cannot suppress future scheduled backups or reuse its data version`() = withTestDb { t ->
        var observed: Connection? = null
        val pool = object : DataSource by t.dataSource {
            override fun getConnection(): Connection = t.dataSource.connection.also {
                if (observed == null) observed = it
            }
        }
        val backups = BackupService(pool, t.config.backup) { Instant.EPOCH }
        backups.use {
            runBlocking {
                backups.run() shouldBe true
                backups.run() shouldBe false
                observed!!.close()
                t.seedUser("later@example.com")
                backups.run() shouldBe true
                t.snapshot.userEmails() shouldBe listOf("later@example.com")
                backups.run() shouldBe false
            }
        }
        shouldThrow<IllegalStateException> { runBlocking { backups.run(force = true) } }
    }

    @Test
    fun `a failed data version read discards the observer and requires a new baseline`() = withTestDb { t ->
        val fail = AtomicBoolean()
        var first: Connection? = null
        val pool = object : DataSource by t.dataSource {
            override fun getConnection(): Connection {
                val connection = t.dataSource.connection
                if (first != null) return connection
                first = connection
                return object : Connection by connection {
                    override fun createStatement(): java.sql.Statement {
                        if (fail.get()) throw SQLException("observer failed")
                        return connection.createStatement()
                    }
                }
            }
        }
        BackupService(pool, t.config.backup) { Instant.EPOCH }.use { backups ->
            runBlocking {
                backups.run() shouldBe true
                val before = Files.readAllBytes(t.snapshot)
                fail.set(true)
                shouldThrow<SQLException> { backups.run() }.message shouldBe "observer failed"
                first!!.isClosed shouldBe true
                Files.readAllBytes(t.snapshot).contentEquals(before) shouldBe true
                backups.run() shouldBe true
                backups.run() shouldBe false
            }
        }
    }

    @Test
    fun `an unchanged database still gets a fresh snapshot each day`() = withTestDb { t ->
        var time = Instant.EPOCH
        BackupService(t.dataSource, t.config.backup) { time }.use { backups ->
            runBlocking {
                backups.run() shouldBe true
                time = time.plusSeconds(86_399)
                backups.run() shouldBe false
                time = time.plusSeconds(1)
                backups.run() shouldBe true
                backups.run() shouldBe false
            }
        }
    }

    @Test
    fun `without R2 the backup writes a readable snapshot and forced runs replace it without DB changes`() = withTestDb { t ->
        BackupService(t.dataSource, t.config.backup).use { backups ->
            t.seedUser("a@example.com")
            runBlocking { backups.run() } shouldBe true
            t.snapshot.userEmails() shouldBe listOf("a@example.com")
            runBlocking { backups.run() } shouldBe false
            Files.delete(t.snapshot)
            runBlocking { backups.run(force = true) } shouldBe true
            t.snapshot.userEmails() shouldBe listOf("a@example.com")
            t.seedUser("b@example.com")
            runBlocking { backups.run() } shouldBe true
            t.snapshot.userEmails() shouldBe listOf("a@example.com", "b@example.com")
        }
    }

    @Test
    fun `a new snapshot cannot inherit a WAL or journal from an older copy`() = withTestDb { t ->
        t.seedUser("before@example.com")
        BackupService(t.dataSource, t.config.backup).use { backups ->
            runBlocking { backups.run() } shouldBe true
            val before = Files.readAllBytes(t.snapshot)
            t.seedUser("after@example.com")
            for (suffix in listOf("-wal", "-shm", "-journal")) {
                val sidecar = Files.writeString(Path.of("${t.snapshot}$suffix"), "previous")
                shouldThrow<IllegalStateException> { runBlocking { backups.run() } }
                Files.readAllBytes(t.snapshot).contentEquals(before) shouldBe true
                Files.readString(sidecar) shouldBe "previous"
                Files.delete(sidecar)
            }
            runBlocking { backups.run() } shouldBe true
            t.snapshot.userEmails() shouldBe listOf("after@example.com", "before@example.com")
        }
    }

    @Test
    fun `an invalid VACUUM result cannot replace the last good snapshot`() = withTestDb { t ->
        BackupService(t.dataSource, t.config.backup).use { backups ->
            runBlocking { backups.run() } shouldBe true
            val before = Files.readAllBytes(t.snapshot)
            DriverManager.getConnection(t.dataSource.jdbcUrl).use { db ->
                db.createStatement().use { sql ->
                    sql.execute("PRAGMA ignore_check_constraints = ON")
                    sql.executeUpdate(
                        "INSERT INTO shops(id,name,lat,lng,address,rate) " +
                            "VALUES ('00000000-0000-4000-8000-0000000000a1','shop',35,139,'Tokyo',101)",
                    )
                    sql.execute("PRAGMA ignore_check_constraints = OFF")
                    shouldThrow<IllegalStateException> { runBlocking { backups.run() } }
                        .message shouldContain "integrity_check"
                    Files.readAllBytes(t.snapshot).contentEquals(before) shouldBe true
                    sql.execute("UPDATE shops SET rate = 100 WHERE rate = 101")
                }
            }
            runBlocking { backups.run() } shouldBe true
        }
    }

    @Test
    fun `backups refuse foreign key violations and nonrestorable rows without replacing the last good snapshot`() =
        withTestDb { t ->
            val owner = t.seedUser("owner@example.com")
            val session = t.seedSession(owner)
            BackupService(t.dataSource, t.config.backup).use { backups ->
                runBlocking { backups.run() } shouldBe true
                val before = Files.readAllBytes(t.snapshot)

                DriverManager.getConnection(t.dataSource.jdbcUrl).use { db ->
                    db.createStatement().use { sql ->
                        sql.execute("PRAGMA foreign_keys = OFF")
                        sql.executeUpdate("DELETE FROM users WHERE id = '$owner'") shouldBe 1
                        shouldThrow<IllegalStateException> { runBlocking { backups.run(force = true) } }
                            .message shouldContain "foreign key"
                        Files.readAllBytes(t.snapshot).contentEquals(before) shouldBe true

                        sql.executeUpdate("DELETE FROM sessions WHERE token_hash = '${dev.marulabs.noodlemap.common.sha256Hex(session)}'") shouldBe 1
                        sql.executeUpdate(
                            "INSERT INTO shops(id,name,lat,lng,address) " +
                                "VALUES ('00000000-0000-4000-8000-0000000000A1','shop',35,139,'Tokyo')",
                        ) shouldBe 1
                        shouldThrow<IllegalStateException> { runBlocking { backups.run(force = true) } }
                            .message shouldContain "Noncanonical UUID"
                        Files.readAllBytes(t.snapshot).contentEquals(before) shouldBe true

                        sql.executeUpdate("UPDATE shops SET id = lower(id)") shouldBe 1
                    }
                }
                runBlocking { backups.run(force = true) } shouldBe true
            }
        }

    @Test
    fun `a missing or modified local snapshot is repaired without waiting for a write or the next day`() =
        withTestDb { t ->
            t.seedUser("owner@example.com")
            BackupService(t.dataSource, t.config.backup) { Instant.EPOCH }.use { backups ->
                runBlocking {
                    backups.run() shouldBe true
                    backups.run() shouldBe false
                    val first = Files.readAllBytes(t.snapshot)
                    val modified = Files.getLastModifiedTime(t.snapshot)
                    Files.write(t.snapshot, first.copyOf(first.size / 2))
                    Files.setLastModifiedTime(t.snapshot, modified)
                    backups.run() shouldBe true
                    t.snapshot.userEmails() shouldBe listOf("owner@example.com")
                    Files.write(t.snapshot, ByteArray(first.size))
                    Files.setLastModifiedTime(t.snapshot, java.nio.file.attribute.FileTime.fromMillis(0))
                    backups.run() shouldBe true
                    t.snapshot.userEmails() shouldBe listOf("owner@example.com")
                    Files.delete(t.snapshot)
                    backups.run() shouldBe true
                    t.snapshot.userEmails() shouldBe listOf("owner@example.com")
                    backups.run() shouldBe false
                    val journal = Files.writeString(Path.of("${t.snapshot}-journal"), "previous")
                    shouldThrow<IllegalStateException> { backups.run() }
                    Files.readString(journal) shouldBe "previous"
                    Files.delete(journal)
                    backups.run() shouldBe false
                }
            }
        }

    @Test
    fun `a failed VACUUM preserves the last good snapshot and leaves no partial files`() = withTestDb { t ->
        val directory = Files.createDirectory(t.snapshot.resolveSibling("user's backups"))
        val snapshot = directory.resolve("last.db")
        val cfg = t.config.backup.copy(snapshotPath = snapshot.toString())
        t.seedUser("before@example.com")
        BackupService(t.dataSource, cfg).use { runBlocking { it.run() } shouldBe true }
        val before = Files.readAllBytes(snapshot)
        t.seedUser("after@example.com")

        HikariDataSource(HikariConfig().apply {
            jdbcUrl = t.dataSource.jdbcUrl
            connectionInitSql = "PRAGMA query_only = ON"
            maximumPoolSize = 2
        }).use { readOnly ->
            BackupService(readOnly, cfg).use { backups ->
                shouldThrow<java.sql.SQLException> { runBlocking { backups.run() } }
                    .message shouldContain "readonly"
            }
        }
        Files.list(directory).use { it.toList() } shouldBe listOf(snapshot)
        Files.readAllBytes(snapshot).contentEquals(before) shouldBe true
        snapshot.userEmails() shouldBe listOf("before@example.com")
        BackupService(t.dataSource, cfg).use { runBlocking { it.run() } shouldBe true }
        snapshot.userEmails() shouldBe listOf("after@example.com", "before@example.com")
    }

    @Test
    fun `a failed snapshot releases admission and remains eligible for the next scheduled run`() = withTestDb { t ->
        val missingDirectory = t.snapshot.resolveSibling("missing-directory")
        val cfg = t.config.backup.copy(snapshotPath = missingDirectory.resolve("snapshot.db").toString())
        BackupService(t.dataSource, cfg).use { backups ->
            shouldThrow<java.nio.file.NoSuchFileException> { runBlocking { backups.run() } }
            Files.createDirectory(missingDirectory)
            runBlocking { backups.run() } shouldBe true
            Path.of(cfg.snapshotPath).userEmails() shouldBe emptyList()
        }
    }

    @Test
    fun `background jobs clean expired sessions and snapshot the database on startup`() = withTestDb { t ->
        val user = t.seedUser("a@example.com")
        t.seedSession(user, expiresAt = Instant.now().minusSeconds(1))
        t.seedSession(user)
        BackupService(t.dataSource, t.config.backup).use { backups ->
            testApplication {
                application { startBackgroundJobs(t.sessions, backups) }
                startApplication()
                withTimeout(10_000) {
                    while (t.sessionCount() != 1L || !Files.exists(t.snapshot)) delay(50)
                }
            }
        }
        t.snapshot.userEmails() shouldBe listOf("a@example.com")
    }

    @Test
    fun `manual backup requires an admin and JSON content type then waits for a readable snapshot`() = testApp { t ->
        val endpoint = "/api/v1/auth/admin/backups"
        client.post(endpoint) { contentType(ContentType.Application.Json) }.status shouldBe HttpStatusCode.Unauthorized
        client.post(endpoint) { session(t.userToken()); contentType(ContentType.Application.Json) }.status shouldBe HttpStatusCode.Forbidden
        val admin = t.adminToken()
        client.post(endpoint) { session(admin) }.status shouldBe HttpStatusCode.BadRequest
        client.post(endpoint) { session(admin); contentType(ContentType.Application.Json) }.status shouldBe HttpStatusCode.NoContent
        t.snapshot.userEmails().contains("admin@example.com") shouldBe true
        Files.delete(t.snapshot)
        client.post(endpoint) { session(admin); contentType(ContentType.Application.Json) }.status shouldBe HttpStatusCode.NoContent
        Files.exists(t.snapshot) shouldBe true
    }

    @Test
    fun `compressed backups are replayable without buffering the database and leave no temporary file`() = withTestDb { t ->
        val dir = Files.createDirectory(t.snapshot.resolveSibling("private"))
        val bytes = kotlin.random.Random(42).nextBytes(256 * 1024 + 1)
        val snapshot = Files.write(dir.resolve("data.bak"), bytes)
        runBlocking {
            for (fail in listOf(true, false)) {
                var reads = 0
                suspend fun send() = withCompressedSnapshot(snapshot) { body ->
                    (body is ByteStream.SourceStream) shouldBe true
                    body.isOneShot shouldBe false
                    repeat(2) {
                        GZIPInputStream(body.toInputStream()).use { it.readAllBytes().contentEquals(bytes) shouldBe true }
                        reads++
                    }
                    if (fail) error("failed transfer")
                }
                if (fail) {
                    shouldThrow<IllegalStateException> { send() }.message shouldBe "failed transfer"
                } else {
                    send()
                }
                reads shouldBe 2
                Files.list(dir).use { it.toList() } shouldBe listOf(snapshot)
                Files.readAllBytes(snapshot).contentEquals(bytes) shouldBe true
            }
        }
    }

    @Test
    fun `R2 retries failed uploads under the retained prefix and dates keys at snapshot start`() = withTestDb { t ->
        val received = LinkedBlockingQueue<String>()
        val accept = AtomicBoolean(false)
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.createContext("/") { exchange ->
            exchange.use {
                it.requestBody.readAllBytes()
                received.add(it.requestURI.path)
                it.sendResponseHeaders(if (accept.get()) 200 else 403, -1)
            }
        }
        server.start()
        try {
            val start = Instant.parse("2025-12-31T23:59:59.999Z")
            val connection = Config.R2ConnectionConfig("http://127.0.0.1:${server.address.port}", "test-key", "test-secret")
            val r2 = Config.BackupR2Config("snapshots", connection)
            val longest = "記".repeat(313) + "🍜"
            for ((prefix, folder) in listOf(
                null to "db-backup",
                " / / " to "db-backup",
                " /nested/db/// " to "nested/db",
                "a//b" to "a//b",
                ".archive/%2E/..." to ".archive/%2E/...",
                " /記録/件数 + 100%/ " to "記録/件数 + 100%",
                longest to longest,
            )) {
                val cfg = t.config.backup.copy(r2 = r2, prefix = prefix)
                BackupService(t.dataSource, cfg) { start }.use { backups ->
                    if (!accept.get()) {
                        shouldThrow<S3Exception> { runBlocking { backups.run() } }
                        t.snapshot.userEmails() shouldBe emptyList()
                        received.remove()
                        accept.set(true)
                    }
                    runBlocking { backups.run() } shouldBe true
                    runBlocking { backups.run() } shouldBe false
                }
                val path = received.remove()
                path shouldStartWith "/snapshots/$folder/2025/12/31/noodle_map-20251231-235959-"
                path shouldEndWith ".db.gz"
                if (folder == longest) path.removePrefix("/snapshots/").encodeToByteArray().size shouldBe 1024
            }
        } finally {
            server.stop(0)
        }
    }

    @Test
    fun `an R2 archive replays deletions recorded after verification on every restore`() = withTestDb { t ->
        val removed = t.seedUser("removed@example.com")
        t.seedUser("kept@example.com")
        t.dataSource.connection.use { db ->
            db.createStatement().use { st ->
                st.executeUpdate("INSERT INTO shops(id,name,lat,lng,address) VALUES ('${UUID.randomUUID()}','麺',35,139,'東京')")
            }
        }
        val archive = t.snapshot.resolveSibling("download.db.gz")
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.createContext("/") { exchange ->
            exchange.use { request ->
                Files.newOutputStream(archive).use { output -> request.requestBody.copyTo(output) }
                request.sendResponseHeaders(200, -1)
            }
        }
        val instant = Instant.parse("2026-03-31T15:00:00Z")
        server.start()
        try {
            val connection = Config.R2ConnectionConfig("http://127.0.0.1:${server.address.port}", "test-key", "test-secret")
            val cfg = t.config.backup.copy(r2 = Config.BackupR2Config("snapshots", connection))
            BackupService(t.dataSource, cfg) { instant }.use { backups ->
                runBlocking { backups.run() } shouldBe true
            }
        } finally {
            server.stop(0)
        }

        val original = Files.readAllBytes(archive)
        val ledger = Files.writeString(t.snapshot.resolveSibling("deletions.json"), "[]")
        val target = Files.copy(t.snapshot, t.snapshot.resolveSibling("stopped.db"))
        main(arrayOf("verify", archive.toString(), ledger.toString()))
        target.userEmails() shouldBe listOf("kept@example.com", "removed@example.com")

        recordDeletion(
            ledger,
            """{"type":"account","deletedAt":"2026-04-01T00:00:00+09:00","userId":"${removed.toString().uppercase()}"}""",
        )
        readDeletions(ledger) shouldBe listOf(Deletion.Account(instant.toString(), removed.toString()))
        val events = Files.readString(ledger)
        repeat(2) {
            main(arrayOf("replace-stopped", archive.toString(), ledger.toString(), target.toString()))
            target.userEmails() shouldBe listOf("kept@example.com")
            Files.readString(ledger) shouldBe events
            Files.readAllBytes(archive).contentEquals(original) shouldBe true
        }
        t.snapshot.userEmails() shouldBe listOf("kept@example.com", "removed@example.com")
    }

    @Test
    fun `R2 uploads a signed gzip snapshot and rejects overlapping scheduled and forced runs`() = withTestDb { t ->
        val received = CountDownLatch(1)
        val release = CountDownLatch(1)
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        var path = ""
        var authorization = ""
        var encoding: String? = null
        var length: String? = null
        var uploaded = byteArrayOf()
        server.createContext("/") { exchange ->
            path = exchange.requestURI.path
            authorization = exchange.requestHeaders.getFirst("Authorization")
            encoding = exchange.requestHeaders.getFirst("Content-Encoding")
            length = exchange.requestHeaders.getFirst("Content-Length")
            uploaded = exchange.requestBody.readAllBytes()
            received.countDown()
            release.await(10, TimeUnit.SECONDS)
            exchange.sendResponseHeaders(200, -1)
            exchange.close()
        }
        server.start()
        try {
            t.seedUser("backup@example.com")
            // A small gzip body would not cross the SDK's aws-chunked threshold.
            t.dataSource.connection.use { conn ->
                conn.createStatement().use { it.execute("CREATE TABLE large_payload AS SELECT randomblob(2097152) AS data") }
            }
            val cfg = t.config.backup.copy(
                r2 = Config.BackupR2Config("private-backups", Config.R2ConnectionConfig("http://127.0.0.1:${server.address.port}", "test-key", "test-secret")),
                prefix = "db-backup",
            )
            val instant = Instant.parse("2026-12-31T23:59:59.999Z")
            BackupService(t.dataSource, cfg) { instant }.use { backups ->
                runBlocking {
                    val first = async(Dispatchers.IO) { backups.run() }
                    try {
                        received.await(10, TimeUnit.SECONDS) shouldBe true
                        shouldThrow<DomainException.BackupBusy> { backups.run(force = true) }
                        shouldThrow<DomainException.BackupBusy> { backups.run() }
                        t.seedUser("during-upload@example.com")
                    } finally {
                        release.countDown()
                    }
                    first.await() shouldBe true
                }
                path shouldContain "/private-backups/db-backup/"
                authorization shouldContain "Credential=test-key/"
                encoding shouldBe null
                length shouldBe uploaded.size.toString()
                val restored = t.snapshot.resolveSibling("restored.db")
                Files.write(restored, GZIPInputStream(uploaded.inputStream()).use { it.readAllBytes() })
                Files.mismatch(restored, t.snapshot) shouldBe -1L
                restored.userEmails() shouldBe listOf("backup@example.com")
                val firstPath = path
                runBlocking { backups.run() } shouldBe true
                Files.write(restored, GZIPInputStream(uploaded.inputStream()).use { it.readAllBytes() })
                restored.userEmails() shouldBe listOf("backup@example.com", "during-upload@example.com")
                val secondPath = path
                runBlocking { backups.run() } shouldBe false
                runBlocking { backups.run(force = true) } shouldBe true
                val paths = setOf(firstPath, secondPath, path)
                paths.size shouldBe 3
                paths.forEach { it shouldStartWith "/private-backups/db-backup/2026/12/31/noodle_map-20261231-235959-" }
            }
        } finally {
            release.countDown()
            server.stop(0)
        }
    }
}
