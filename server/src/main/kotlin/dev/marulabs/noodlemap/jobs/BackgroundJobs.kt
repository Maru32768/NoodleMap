package dev.marulabs.noodlemap.jobs

import dev.marulabs.noodlemap.auth.SessionService
import dev.marulabs.noodlemap.backup.BackupService
import dev.marulabs.noodlemap.common.BitmapWorkGate
import dev.marulabs.noodlemap.db.NoodleMapDb
import dev.marulabs.noodlemap.mealrecords.MealRecordImageStore
import dev.marulabs.noodlemap.mealrecords.createThumbnailJpeg
import dev.marulabs.noodlemap.mealrecords.deleteStoredMealRecordImages
import dev.marulabs.noodlemap.mealrecords.mealRecordImageThumbKey
import dev.marulabs.noodlemap.stats.HostMetrics
import dev.marulabs.noodlemap.stats.RequestCounts
import io.ktor.server.application.Application
import java.time.Duration
import java.util.UUID
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.slf4j.LoggerFactory

private val log = LoggerFactory.getLogger("BackgroundJobs")
private val SESSION_CLEANUP_INTERVAL = Duration.ofHours(6)
private val BACKUP_INTERVAL = Duration.ofMinutes(30)
private val THUMB_BACKFILL_INTERVAL = Duration.ofMinutes(5)
private val REQUEST_COUNT_FLUSH_INTERVAL = Duration.ofMinutes(5)
private val HOST_SAMPLE_INTERVAL = Duration.ofMinutes(1)
private const val THUMB_BACKFILL_BATCH_SIZE = 20L
private const val THUMB_BACKFILL_PAUSE_MS = 100L
private val THUMB_BACKFILL_RETRY_COOLDOWN_MS = Duration.ofHours(6).toMillis()

/**
 * Generates missing 400 px thumbnails for images uploaded before thumbnail derivation existed.
 * Walks pages with a keyset cursor so unreadable rows never starve older images, and skips
 * recently failed ids until [retryCooldownMillis] elapses.
 */
internal suspend fun backfillMealRecordImageThumbnails(
    db: NoodleMapDb,
    store: MealRecordImageStore,
    bitmapWork: BitmapWorkGate,
    batchSize: Long = THUMB_BACKFILL_BATCH_SIZE,
    pauseMillis: Long = THUMB_BACKFILL_PAUSE_MS,
    failedUntil: MutableMap<UUID, Long> = mutableMapOf(),
    nowMillis: () -> Long = System::currentTimeMillis,
    retryCooldownMillis: Long = THUMB_BACKFILL_RETRY_COOLDOWN_MS,
): Int {
    if (!store.acceptsUploads) return 0
    val now = nowMillis()
    failedUntil.entries.removeIf { it.value <= now }

    var generated = 0
    var cursorCreatedAt: String? = null
    var cursorId: UUID? = null
    var attempted = 0L

    while (attempted < batchSize) {
        val page = withContext(Dispatchers.IO) {
            if (cursorCreatedAt == null || cursorId == null) {
                db.mealRecordImagesQueries.findMealRecordImagesWithoutThumb(batchSize).executeAsList()
                    .map { Triple(it.id, it.meal_record_id, it.storage_key to it.created_at) }
            } else {
                db.mealRecordImagesQueries.findMealRecordImagesWithoutThumbBefore(cursorCreatedAt, cursorId, batchSize).executeAsList()
                    .map { Triple(it.id, it.meal_record_id, it.storage_key to it.created_at) }
            }
        }
        if (page.isEmpty()) break

        for ((id, mealRecordId, keyAndCreated) in page) {
            val (storageKey, createdAt) = keyAndCreated
            cursorCreatedAt = createdAt
            cursorId = id
            if ((failedUntil[id] ?: 0L) > now) continue
            if (attempted >= batchSize) break
            attempted++

            try {
                val thumbBytes = bitmapWork.withSlotOrNull {
                    val fullBytes = store.read(storageKey)
                    bitmapWork.exclusive { createThumbnailJpeg(fullBytes) }
                } ?: return generated
                val thumbKey = mealRecordImageThumbKey(mealRecordId, id)
                store.put(thumbKey, thumbBytes)
                val updated = withContext(Dispatchers.IO) {
                    db.mealRecordImagesQueries.setMealRecordImageThumbKey(thumbKey, id).value
                }
                if (updated == 0L) {
                    // Only remove the uploaded thumb if the image row was deleted; if another
                    // worker already populated the same deterministic thumbKey, keep it intact.
                    val stillExists = withContext(Dispatchers.IO) {
                        db.mealRecordImagesQueries.findMealRecordImage(id).executeAsOneOrNull() != null
                    }
                    if (!stillExists) {
                        withContext(NonCancellable) {
                            deleteStoredMealRecordImages(store, listOf(thumbKey))
                        }
                    }
                } else {
                    generated++
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                failedUntil[id] = nowMillis() + retryCooldownMillis
                log.warn("thumbnail backfill failed for image {}: {}", id, e.message)
            }
            if (pauseMillis > 0) delay(pauseMillis)
        }
        if (page.size < batchSize) break
    }
    return generated
}

/** Schedulers share the manual endpoint's backup service and stop on application shutdown. */
fun Application.startBackgroundJobs(
    sessions: SessionService,
    backups: BackupService,
    db: NoodleMapDb? = null,
    mealRecordImages: MealRecordImageStore? = null,
    bitmapWork: BitmapWorkGate? = null,
    requestCounts: RequestCounts? = null,
    hostMetrics: HostMetrics? = null,
) {
    if (hostMetrics != null) {
        launch {
            while (isActive) {
                try {
                    withContext(Dispatchers.IO) { hostMetrics.sample() }
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    log.warn("host sample failed", e)
                }
                delay(HOST_SAMPLE_INTERVAL.toMillis())
            }
        }
    }
    if (requestCounts != null) {
        launch {
            while (isActive) {
                delay(REQUEST_COUNT_FLUSH_INTERVAL.toMillis())
                try {
                    withContext(Dispatchers.IO) { requestCounts.flush() }
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    log.warn("request count flush failed", e)
                }
            }
        }
    }
    launch {
        while (isActive) {
            try {
                withContext(Dispatchers.IO) { sessions.deleteExpired() }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                log.warn("session cleanup failed", e)
            }
            delay(SESSION_CLEANUP_INTERVAL.toMillis())
        }
    }
    launch {
        while (isActive) {
            try {
                backups.run()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                log.warn("backup failed", e)
            }
            delay(BACKUP_INTERVAL.toMillis())
        }
    }
    if (db != null && mealRecordImages != null && bitmapWork != null) {
        launch {
            val failedUntil = mutableMapOf<UUID, Long>()
            while (isActive) {
                val generated = try {
                    backfillMealRecordImageThumbnails(db, mealRecordImages, bitmapWork, failedUntil = failedUntil)
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    log.warn("thumbnail backfill pass failed", e)
                    0
                }
                if (generated == 0) {
                    delay(THUMB_BACKFILL_INTERVAL.toMillis())
                }
            }
        }
    }
}
