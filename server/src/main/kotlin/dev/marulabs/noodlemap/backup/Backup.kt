package dev.marulabs.noodlemap.backup

import aws.sdk.kotlin.services.s3.putObject
import aws.smithy.kotlin.runtime.content.ByteStream
import aws.smithy.kotlin.runtime.content.asByteStream
import dev.marulabs.noodlemap.Config
import dev.marulabs.noodlemap.common.r2Client
import dev.marulabs.noodlemap.db.checkDatabaseCopy
import dev.marulabs.noodlemap.db.checkNoSidecars
import dev.marulabs.noodlemap.db.sqliteSidecars
import dev.marulabs.noodlemap.errors.DomainException
import java.io.Closeable
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.NoSuchFileException
import java.nio.file.Path
import java.nio.file.StandardCopyOption.ATOMIC_MOVE
import java.nio.file.StandardCopyOption.REPLACE_EXISTING
import java.nio.file.attribute.BasicFileAttributes
import java.nio.file.attribute.FileTime
import java.sql.Connection
import java.sql.SQLException
import java.time.Duration
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean
import java.util.zip.GZIPOutputStream
import javax.sql.DataSource
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import org.slf4j.LoggerFactory

private val log = LoggerFactory.getLogger("Backup")
private val fileStamp = DateTimeFormatter.ofPattern("yyyyMMdd-HHmmss").withZone(ZoneOffset.UTC)
private val datePrefix = DateTimeFormatter.ofPattern("yyyy/MM/dd").withZone(ZoneOffset.UTC)

/** One admission guard for scheduled and manual snapshots, including their R2 upload. */
class BackupService(
    private val dataSource: DataSource,
    private val cfg: Config.BackupConfig,
    private val now: () -> Instant = Instant::now,
) : Closeable {
    private val running = AtomicBoolean()
    private val snapshot = Path.of(cfg.snapshotPath).toAbsolutePath()
    private var lastVersion: Long? = null
    private var lastSnapshot: SnapshotStamp? = null

    private data class SnapshotStamp(val size: Long, val modified: FileTime, val fileKey: Any?)

    private fun stamp(path: Path): SnapshotStamp? = try {
        val file = Files.readAttributes(path, BasicFileAttributes::class.java, NOFOLLOW_LINKS)
        if (file.isRegularFile) SnapshotStamp(file.size(), file.lastModifiedTime(), file.fileKey()) else null
    } catch (_: NoSuchFileException) {
        null
    }
    private var nextRefresh = Instant.MIN
    // SQLite data_version values can only be compared on the same connection. Keep this
    // observer out of the pool until shutdown; it never starts a transaction or writes.
    private var observer: Connection? = null
    private var closed = false

    @Synchronized
    private fun readVersion(): Long {
        check(!closed) { "Backup service is closed" }
        try {
            val connection = observer?.takeUnless { it.isClosed } ?: dataSource.connection.also {
                observer = it
                lastVersion = null
            }
            return connection.createStatement().use { st ->
                st.executeQuery("PRAGMA data_version").use { rs -> rs.getLong(1) }
            }
        } catch (failure: SQLException) {
            val invalid = observer
            observer = null
            runCatching { invalid?.close() }.onFailure(failure::addSuppressed)
            throw failure
        }
    }

    /** Returns false when an unchanged snapshot is still fresh; forced runs always snapshot. */
    suspend fun run(force: Boolean = false): Boolean {
        if (!running.compareAndSet(false, true)) throw DomainException.BackupBusy()
        try {
            return withContext(Dispatchers.IO) {
                val version = readVersion()
                val started = now()
                // R2 expires snapshots even when no one edits the database.
                checkNoSidecars(snapshot)
                if (!force && version == lastVersion && started < nextRefresh &&
                    lastSnapshot != null && stamp(snapshot) == lastSnapshot
                ) {
                    log.info("backup: no changes since last backup, skipping")
                    return@withContext false
                }
                val published = writeSnapshot(started)
                currentCoroutineContext().ensureActive()
                lastSnapshot = published
                lastVersion = version
                nextRefresh = started.plus(Duration.ofDays(1))
                true
            }
        } finally {
            running.set(false)
        }
    }

    private suspend fun writeSnapshot(started: Instant): SnapshotStamp {
        val published: SnapshotStamp
        val pending = Files.createTempFile(snapshot.parent, "snapshot-", ".tmp")
        try {
            dataSource.connection.use { conn ->
                conn.prepareStatement("VACUUM INTO ?").use {
                    it.setString(1, pending.toString())
                    it.execute()
                }
            }
            currentCoroutineContext().ensureActive()
            checkDatabaseCopy(pending, "Backup snapshot", allowLegacyOrphans = true)
            currentCoroutineContext().ensureActive()
            published = checkNotNull(stamp(pending))
            checkNoSidecars(snapshot)
            Files.move(pending, snapshot, ATOMIC_MOVE, REPLACE_EXISTING)
        } finally {
            pending.sqliteSidecars().forEach { Files.deleteIfExists(it) }
            Files.deleteIfExists(pending)
        }
        log.info("backup: snapshot written to {}", cfg.snapshotPath)
        currentCoroutineContext().ensureActive()

        val r2 = cfg.r2 ?: run {
            log.info("backup: R2 not configured, keeping local snapshot only")
            return published
        }
        val key = buildString {
            append(cfg.keyPrefix).append('/').append(datePrefix.format(started)).append('/')
            append("noodle_map-").append(fileStamp.format(started)).append('-').append(UUID.randomUUID()).append(".db.gz")
        }
        withCompressedSnapshot(snapshot) { compressed ->
            r2Client(r2.connection).use { s3 ->
                s3.putObject {
                    bucket = r2.bucket
                    this.key = key
                    body = compressed
                    contentType = "application/gzip"
                }
            }
        }
        log.info("backup: uploaded to R2 bucket {}/{}", r2.bucket, key)
        return published
    }

    @Synchronized
    override fun close() {
        closed = true
        observer?.close()
        observer = null
    }
}

// Signing and retrying an upload may read the body more than once. Keep both copies off the heap.
internal suspend fun withCompressedSnapshot(snapshot: Path, upload: suspend (ByteStream) -> Unit) {
    val archive = Files.createTempFile(snapshot.parent, "snapshot-", ".db.gz.tmp")
    try {
        Files.newOutputStream(archive).use { output ->
            GZIPOutputStream(output).use { gzip -> Files.copy(snapshot, gzip) }
        }
        currentCoroutineContext().ensureActive()
        upload(archive.asByteStream())
    } finally {
        Files.deleteIfExists(archive)
    }
}
