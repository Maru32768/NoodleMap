package dev.marulabs.noodlemap.mealrecords

import aws.sdk.kotlin.services.s3.deleteObject
import aws.sdk.kotlin.services.s3.model.GetObjectRequest
import aws.sdk.kotlin.services.s3.model.NoSuchKey
import aws.sdk.kotlin.services.s3.putObject
import aws.smithy.kotlin.runtime.content.ByteStream
import aws.smithy.kotlin.runtime.content.toByteArray
import dev.marulabs.noodlemap.Config
import dev.marulabs.noodlemap.common.r2Client
import dev.marulabs.noodlemap.errors.DomainException
import java.io.Closeable
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.util.UUID
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.slf4j.LoggerFactory

/** Admin-authenticated GET route for private draft images; the rest of the path is the storage key. */
const val AUTH_DRAFT_IMAGES_PATH = "/api/v1/auth/meal-record-draft-images"

private val log = LoggerFactory.getLogger("MealRecordDraftImages")

val DRAFT_IMAGE_STORAGE_KEY = Regex(
    """drafts/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}(-thumb)?\.jpg""",
)

fun draftImageKey(draftId: UUID, imageId: UUID) = "drafts/$draftId/$imageId.jpg"

fun draftImageThumbKey(draftId: UUID, imageId: UUID) = "drafts/$draftId/$imageId-thumb.jpg"

/**
 * Private store for unpublished draft images: R2 private bucket when MEAL_RECORD_DRAFT_IMAGES_R2_BUCKET is set;
 * local private directory only on http (local dev / e2e); otherwise refuses uploads rather than writing drafts
 * into the public bucket.
 */
fun mealRecordDraftImageStoreFor(config: Config): MealRecordDraftImageStore = when {
    config.mealRecordDraftImagesR2 != null -> R2MealRecordDraftImageStore(config.mealRecordDraftImagesR2, config.publicBaseUrl)
    config.publicBaseUrl.startsWith("http://", ignoreCase = true) ->
        LocalMealRecordDraftImageStore.nextToDatabase(config.dbPath, config.publicBaseUrl)
    else -> UnconfiguredMealRecordDraftImageStore(config.publicBaseUrl).also {
        log.warn("MEAL_RECORD_DRAFT_IMAGES_R2_BUCKET not set on an https site; draft image uploads are refused until it is")
    }
}

interface MealRecordDraftImageStore : Closeable {
    val acceptsUploads: Boolean get() = true

    suspend fun put(key: String, jpeg: ByteArray)

    /** Returns stored JPEG bytes, or null if the key does not exist. */
    suspend fun readOrNull(key: String): ByteArray?

    suspend fun delete(key: String)

    /** Admin-authenticated backend URL; never a public CDN URL. */
    fun authUrl(key: String): String

    override fun close() {}
}

class R2MealRecordDraftImageStore(
    private val cfg: Config.PrivateR2Config,
    private val publicBaseUrl: String,
) : MealRecordDraftImageStore {
    private val s3 = r2Client(cfg.connection)

    override suspend fun put(key: String, jpeg: ByteArray) {
        s3.putObject {
            bucket = cfg.bucket
            this.key = key
            body = ByteStream.fromBytes(jpeg)
            contentType = "image/jpeg"
            cacheControl = "private, no-store"
        }
    }

    override suspend fun readOrNull(key: String): ByteArray? {
        if (!DRAFT_IMAGE_STORAGE_KEY.matches(key)) return null
        return try {
            s3.getObject(GetObjectRequest { bucket = cfg.bucket; this.key = key }) {
                val length = it.contentLength ?: throw IllegalStateException("draft image object $key has no length")
                if (length > MEAL_RECORD_IMAGE_MAX_BYTES) throw IllegalStateException("draft image object $key is $length bytes")
                it.body?.toByteArray() ?: throw IllegalStateException("empty draft image object $key")
            }
        } catch (_: NoSuchKey) {
            null
        }
    }

    override suspend fun delete(key: String) {
        s3.deleteObject { bucket = cfg.bucket; this.key = key }
    }

    override fun authUrl(key: String) = "$publicBaseUrl$AUTH_DRAFT_IMAGES_PATH/$key"

    override fun close() = s3.close()
}

class UnconfiguredMealRecordDraftImageStore(private val publicBaseUrl: String) : MealRecordDraftImageStore {
    override val acceptsUploads get() = false

    override suspend fun put(key: String, jpeg: ByteArray) = throw DomainException.MealRecordImagesStorageUnconfigured()

    override suspend fun readOrNull(key: String): ByteArray? = null

    override suspend fun delete(key: String) {}

    override fun authUrl(key: String) = "$publicBaseUrl$AUTH_DRAFT_IMAGES_PATH/$key"
}

class LocalMealRecordDraftImageStore(
    private val dir: Path,
    private val publicBaseUrl: String,
) : MealRecordDraftImageStore {
    override suspend fun put(key: String, jpeg: ByteArray) = withContext(Dispatchers.IO) {
        val target = dir.resolve(key)
        Files.createDirectories(target.parent)
        val tmp = Files.createTempFile(target.parent, "draft-upload", ".tmp")
        try {
            Files.write(tmp, jpeg)
            Files.move(tmp, target, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
        } finally {
            Files.deleteIfExists(tmp)
        }
        Unit
    }

    override suspend fun readOrNull(key: String): ByteArray? = withContext(Dispatchers.IO) {
        val file = key.takeIf { DRAFT_IMAGE_STORAGE_KEY.matches(it) }?.let(dir::resolve)?.takeIf { Files.isRegularFile(it) }
            ?: return@withContext null
        Files.readAllBytes(file)
    }

    override suspend fun delete(key: String) = withContext(Dispatchers.IO) {
        if (DRAFT_IMAGE_STORAGE_KEY.matches(key)) {
            Files.deleteIfExists(dir.resolve(key))
        }
        Unit
    }

    override fun authUrl(key: String) = "$publicBaseUrl$AUTH_DRAFT_IMAGES_PATH/$key"

    companion object {
        fun nextToDatabase(dbPath: String, publicBaseUrl: String): LocalMealRecordDraftImageStore {
            val parent = Path.of(dbPath).toAbsolutePath().parent
            return LocalMealRecordDraftImageStore(parent.resolve("meal-record-draft-images"), publicBaseUrl)
        }
    }
}
