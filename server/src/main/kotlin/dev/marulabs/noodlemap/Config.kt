package dev.marulabs.noodlemap

import dev.marulabs.noodlemap.db.sqliteSidecars
import java.net.URI
import java.nio.file.Files
import java.nio.file.Path
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.UUID
import org.slf4j.LoggerFactory

data class Config(
    val dbPath: String,
    val serverPort: Int,
    val googleOAuthClientId: String,
    val adminEmail: String,
    val cookieSecure: Boolean,
    val googlePlacesApiKey: String,
    val backup: BackupConfig,
    /** Origin of the public site, used for absolute share/OGP URLs. */
    val publicBaseUrl: String,
    /** R2 bucket that caches OGP images; null renders them on every request instead. */
    val ogR2: R2Config?,
    /** R2 bucket holding 記録の画像; null stores them on local disk next to the database instead. */
    val mealRecordImagesR2: R2Config?,
    /** Private R2 bucket holding unpublished draft images; never uses a public domain. */
    val mealRecordDraftImagesR2: PrivateR2Config? = null,
    val dbSeedPath: String? = null,
    val adminGoogleSub: String? = null,
    /** Where the monitor Worker answers with its history (stats/MonitoringHandler.kt); null without a monitor. */
    val monitorHistoryUrl: String? = null,
) {
    /** The request counts' own SQLite file (stats/RequestCounts.kt). */
    val requestCountsPath: String = requestCountsPath(dbPath)

    data class BackupConfig(
        val snapshotPath: String,
        val r2: BackupR2Config? = null,
        val prefix: String? = null,
    ) {
        val keyPrefix = prefix.orEmpty().trim { it == '/' || it.isWhitespace() }.ifEmpty { DEFAULT_PREFIX }

        init {
            // The HTTP client resolves dot segments before sending a PUT, changing the retention prefix.
            if (r2 != null) {
                check(keyPrefix.split('/').none { it == "." || it == ".." } && keyPrefix.none { it.isISOControl() }) {
                    "BACKUP_R2_PREFIX must not contain dot segments or control characters"
                }
                check(objectKey(Instant.EPOCH, UUID(0, 0)).encodeToByteArray().size <= MAX_KEY_BYTES) {
                    "BACKUP_R2_PREFIX makes the R2 object key exceed $MAX_KEY_BYTES bytes"
                }
            }
        }

        internal fun objectKey(started: Instant, id: UUID) =
            "$keyPrefix/${datePrefix.format(started)}/noodle_map-${fileStamp.format(started)}-$id.db.gz"

        companion object {
            const val DEFAULT_PREFIX = "db-backup"
            private const val MAX_KEY_BYTES = 1024
            private val fileStamp = DateTimeFormatter.ofPattern("yyyyMMdd-HHmmss").withZone(ZoneOffset.UTC)
            private val datePrefix = DateTimeFormatter.ofPattern("yyyy/MM/dd").withZone(ZoneOffset.UTC)
        }
    }

    /** Private backup storage; it has no public URL or public bucket requirement. */
    data class BackupR2Config(
        val bucket: String,
        val connection: R2ConnectionConfig,
    )

    /** Private R2 bucket reached only through the S3 API by the backend (no custom domain). */
    data class PrivateR2Config(
        val bucket: String,
        val connection: R2ConnectionConfig,
    )

    /** A Cloudflare R2 bucket reached through its S3 API and served from a public custom domain. */
    data class R2Config(
        val bucket: String,
        val connection: R2ConnectionConfig,
        val publicBaseUrl: String,
    )

    data class R2ConnectionConfig(
        val endpoint: String,
        val accessKeyId: String,
        val secretAccessKey: String,
    ) {
        override fun toString(): String =
            "R2ConnectionConfig(endpoint=$endpoint, accessKeyId=***, secretAccessKey=***)"
    }

    // Keep the Places key and R2 secret out of logs and error messages.
    override fun toString(): String =
        "Config(dbPath=$dbPath, serverPort=$serverPort, googleOAuthClientId=$googleOAuthClientId, " +
            "cookieSecure=$cookieSecure, googlePlacesApiKey=${if (googlePlacesApiKey.isEmpty()) "" else "***"}, backup=$backup, " +
            "publicBaseUrl=$publicBaseUrl, ogR2=$ogR2, mealRecordImagesR2=$mealRecordImagesR2, mealRecordDraftImagesR2=$mealRecordDraftImagesR2)"

    companion object {
        private val log = LoggerFactory.getLogger(Config::class.java)

        fun fromEnv(env: (String) -> String? = System::getenv): Config {
            val dbPath = required(env, "DB_PATH")
            val serverPort = required(env, "SERVER_PORT").let {
                it.toIntOrNull() ?: error("SERVER_PORT must be an integer: $it")
            }
            val googleOAuthClientId = required(env, "GOOGLE_OAUTH_CLIENT_ID")

            val adminEmail = env("ADMIN_EMAIL").orEmpty().trim()
            val adminGoogleSub = env("ADMIN_GOOGLE_SUB")?.trim()?.takeIf { it.isNotEmpty() }

            val cookieSecure = env("AUTH_COOKIE_SECURE")?.takeIf { it.isNotBlank() }?.let {
                it.toBooleanStrictOrNull() ?: error("AUTH_COOKIE_SECURE must be a boolean: $it")
            } ?: false

            val googlePlacesApiKey = env("GOOGLE_PLACES_API_KEY").orEmpty().trim()
            if (googlePlacesApiKey.isEmpty()) {
                log.warn("GOOGLE_PLACES_API_KEY is empty; Google Place search for admins is disabled")
            }

            val snapshotPath = env("BACKUP_PATH")?.takeIf { it.isNotBlank() } ?: "$dbPath.bak"
            val seedPath = env("DB_SEED_PATH")?.trim()?.takeIf { it.isNotEmpty() }
            checkDatabasePaths(dbPath, snapshotPath, seedPath)

            val publicBaseUrl = env("PUBLIC_BASE_URL")?.trim()?.trimEnd('/')?.takeIf { it.isNotEmpty() }
                ?.let(::publicSiteUrl)
                ?: "http://localhost:$serverPort".also {
                    log.warn("PUBLIC_BASE_URL is empty; OGP tags use {} for absolute URLs", it)
                }

            val r2Connection = r2Connection(env)
            val backupR2 = env("BACKUP_R2_BUCKET")?.trim()?.takeIf { it.isNotEmpty() }?.let {
                BackupR2Config(it, requireR2Connection(r2Connection, "BACKUP_R2_BUCKET"))
            }
            val backupPrefix = env("BACKUP_R2_PREFIX")?.trim()?.takeIf { it.trim('/').isNotBlank() }
            val ogR2 = r2(env, "OG_R2_", r2Connection)
            if (ogR2 == null) log.info("OG_R2_* not set; OGP images are rendered on every request")
            val mealRecordImagesR2 = r2(env, "MEAL_RECORD_IMAGES_R2_", r2Connection)
            if (mealRecordImagesR2 == null) log.info("MEAL_RECORD_IMAGES_R2_* not set; mealRecord images are stored on local disk")
            if (backupR2 != null && (backupR2.bucket == ogR2?.bucket || backupR2.bucket == mealRecordImagesR2?.bucket)) {
                error("BACKUP_R2_BUCKET must not be shared with a public image bucket")
            }
            val mealRecordDraftImagesR2 = env("MEAL_RECORD_DRAFT_IMAGES_R2_BUCKET")?.trim()?.takeIf { it.isNotEmpty() }?.let { bucket ->
                check(bucket != backupR2?.bucket) {
                    "MEAL_RECORD_DRAFT_IMAGES_R2_BUCKET must be separate from BACKUP_R2_BUCKET and its retention policy"
                }
                if (bucket == mealRecordImagesR2?.bucket || bucket == ogR2?.bucket) {
                    error("MEAL_RECORD_DRAFT_IMAGES_R2_BUCKET must be a dedicated private bucket, not shared with public buckets: $bucket")
                }
                PrivateR2Config(bucket, requireR2Connection(r2Connection, "MEAL_RECORD_DRAFT_IMAGES_R2_BUCKET"))
            }
            if (mealRecordDraftImagesR2 == null) log.info("MEAL_RECORD_DRAFT_IMAGES_R2_BUCKET not set; draft images use local disk on http or are disabled on https")

            return Config(
                dbPath = dbPath,
                serverPort = serverPort,
                googleOAuthClientId = googleOAuthClientId,
                adminEmail = adminEmail.lowercase(),
                adminGoogleSub = adminGoogleSub,
                cookieSecure = cookieSecure,
                googlePlacesApiKey = googlePlacesApiKey,
                backup = BackupConfig(
                    snapshotPath = snapshotPath,
                    r2 = backupR2,
                    prefix = backupPrefix ?: backupR2?.let { BackupConfig.DEFAULT_PREFIX },
                ),
                publicBaseUrl = publicBaseUrl,
                ogR2 = ogR2,
                mealRecordImagesR2 = mealRecordImagesR2,
                mealRecordDraftImagesR2 = mealRecordDraftImagesR2,
                dbSeedPath = seedPath,
                monitorHistoryUrl = env("MONITOR_HISTORY_URL")?.trim()?.takeIf { it.isNotEmpty() }
                    ?.let { httpUrl("MONITOR_HISTORY_URL", it) },
            )
        }

        private fun required(env: (String) -> String?, key: String): String =
            env(key)?.takeIf { it.isNotBlank() } ?: error("$key is missing")

        private fun requestCountsPath(dbPath: String) = Path.of(dbPath).resolveSibling("request_counts.db").toString()

        private fun checkDatabasePaths(dbPath: String, snapshotPath: String, seedPath: String?) {
            fun files(path: String): List<Path> {
                val main = Path.of(path).toFile().canonicalFile.toPath()
                return listOf(main) + main.sqliteSidecars()
            }
            fun overlap(first: List<Path>, second: List<Path>) = first.any { a ->
                second.any { b -> a == b || (Files.exists(a) && Files.exists(b) && Files.isSameFile(a, b)) }
            }

            val snapshot = files(snapshotPath)
            val live = files(dbPath)
            check(!overlap(snapshot, live)) { "BACKUP_PATH must be separate from DB_PATH and its SQLite sidecars" }
            val seed = seedPath?.let(::files)
            if (seed != null) {
                check(!overlap(seed, snapshot) && !overlap(seed, live)) {
                    "DB_SEED_PATH and its SQLite sidecars must be separate from DB_PATH and BACKUP_PATH"
                }
            }
            val counts = files(requestCountsPath(dbPath))
            check(listOfNotNull(live, snapshot, seed).none { overlap(counts, it) }) {
                "DB_PATH, BACKUP_PATH and DB_SEED_PATH must be separate from request_counts.db beside DB_PATH " +
                    "and its SQLite sidecars"
            }
        }

        private fun r2Connection(env: (String) -> String?): R2ConnectionConfig? {
            val keys = listOf("R2_ENDPOINT", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY")
            val values = keys.map { env(it)?.trim().orEmpty() }
            return when {
                values.all { it.isEmpty() } -> null
                values.any { it.isEmpty() } ->
                    error("Set all shared R2 connection variables or none; missing: ${keys.filterIndexed { i, _ -> values[i].isEmpty() }.joinToString()}")
                else -> R2ConnectionConfig(r2Endpoint(keys[0], values[0]), values[1], values[2])
            }
        }

        private fun requireR2Connection(connection: R2ConnectionConfig?, setting: String): R2ConnectionConfig =
            connection ?: error("$setting requires R2_ENDPOINT, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY")

        /** Returns [value] if it is an absolute http(s) URL with a host; otherwise refuses to boot. */
        private fun httpUrl(key: String, value: String): String {
            val uri = runCatching { URI(value) }.getOrNull()
            if (uri == null || uri.scheme?.lowercase() !in setOf("http", "https") || uri.host.isNullOrEmpty() ||
                uri.rawUserInfo != null || uri.rawQuery != null || uri.rawFragment != null || uri.port > 65535
            ) {
                error("$key must be an absolute http(s) URL without credentials, query or fragment")
            }
            return value
        }

        // The edge Worker compares OGP links with URL.origin, which omits default ports.
        private fun publicSiteUrl(value: String): String {
            val uri = URI(httpUrl("PUBLIC_BASE_URL", value))
            val scheme = uri.scheme.lowercase()
            val defaultPort = if (scheme == "https") 443 else 80
            val port = if (uri.port == -1 || uri.port == defaultPort) "" else ":${uri.port}"
            return "$scheme://${uri.host.lowercase()}$port${uri.rawPath}"
        }

        private fun r2(env: (String) -> String?, prefix: String, connection: R2ConnectionConfig?): R2Config? {
            val keys = listOf("BUCKET", "PUBLIC_BASE_URL").map { prefix + it }
            val values = keys.map { env(it)?.trim().orEmpty() }
            return when {
                values.all { it.isEmpty() } -> null
                values.any { it.isEmpty() } ->
                    error("Set all $prefix* variables or none; missing: ${keys.filterIndexed { i, _ -> values[i].isEmpty() }.joinToString()}")
                else -> R2Config(
                    values[0], requireR2Connection(connection, keys[0]), httpUrl(keys[1], values[1].trimEnd('/')),
                )
            }
        }

        /** The account-level S3 endpoint; the dashboard's bucket-suffixed URL would double the bucket in every key. */
        private fun r2Endpoint(key: String, value: String): String {
            val endpoint = httpUrl(key, value.trimEnd('/'))
            if (!URI(endpoint).rawPath.isNullOrEmpty()) {
                error("$key must be the account endpoint without a path (https://<account_id>.r2.cloudflarestorage.com)")
            }
            return endpoint
        }
    }
}
