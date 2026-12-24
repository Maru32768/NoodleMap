package dev.marulabs.noodlemap.jobs

import dev.marulabs.noodlemap.auth.SessionService
import dev.marulabs.noodlemap.backup.BackupService
import dev.marulabs.noodlemap.common.BitmapWorkGate
import dev.marulabs.noodlemap.db.NoodleMapDb
import dev.marulabs.noodlemap.mealrecords.MealRecordImageStore
import dev.marulabs.noodlemap.mealrecords.createThumbnailJpeg
import dev.marulabs.noodlemap.mealrecords.deleteStoredMealRecordImages
import dev.marulabs.noodlemap.mealrecords.mealRecordImageThumbKey
import io.ktor.server.application.Application
import java.time.Duration
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.slf4j.LoggerFactory

private val log = LoggerFactory.getLogger("BackgroundJobs")
private val SESSION_CLEANUP_INTERVAL = Duration.ofHours(6)
private val BACKUP_INTERVAL = Duration.ofMinutes(30)
private val THUMB_BACKFILL_INTERVAL = Duration.ofMinutes(5)
private const val THUMB_BACKFILL_BATCH_SIZE = 20L
private const val THUMB_BACKFILL_PAUSE_MS = 100L

/**
 * Generates missing 400 px thumbnails for images uploaded before thumbnail derivation existed.
 * Runs behind [bitmapWork] so live uploads and OGP renders stay bounded within container memory.
 */
internal suspend fun backfillMealRecordImageThumbnails(
    db: NoodleMapDb,
    store: MealRecordImageStore,
    bitmapWork: BitmapWorkGate,
    batchSize: Long = THUMB_BACKFILL_BATCH_SIZE,
    pauseMillis: Long = THUMB_BACKFILL_PAUSE_MS,
): Int {
    if (!store.acceptsUploads) return 0
    val pending = withContext(Dispatchers.IO) {
        db.mealRecordImagesQueries.findMealRecordImagesWithoutThumb(batchSize).executeAsList()
    }
    var generated = 0
    for (row in pending) {
        try {
            val thumbBytes = bitmapWork.withSlotOrNull {
                val fullBytes = store.read(row.storage_key)
                bitmapWork.exclusive { createThumbnailJpeg(fullBytes) }
            } ?: break
            val thumbKey = mealRecordImageThumbKey(row.meal_record_id, row.id)
            store.put(thumbKey, thumbBytes)
            val updated = withContext(Dispatchers.IO) {
                db.mealRecordImagesQueries.setMealRecordImageThumbKey(thumbKey, row.id).value
            }
            if (updated == 0L) {
                deleteStoredMealRecordImages(store, listOf(thumbKey))
            } else {
                generated++
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            log.warn("thumbnail backfill failed for image {}", row.id, e)
        }
        if (pauseMillis > 0) delay(pauseMillis)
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
) {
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
            while (isActive) {
                val generated = try {
                    backfillMealRecordImageThumbnails(db, mealRecordImages, bitmapWork)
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
