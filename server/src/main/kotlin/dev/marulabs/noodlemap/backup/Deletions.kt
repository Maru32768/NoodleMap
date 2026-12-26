package dev.marulabs.noodlemap.backup

import dev.marulabs.noodlemap.common.normalizedUuid
import java.nio.channels.FileChannel
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.Path
import java.nio.file.StandardCopyOption.ATOMIC_MOVE
import java.nio.file.StandardCopyOption.REPLACE_EXISTING
import java.nio.file.StandardOpenOption.CREATE
import java.nio.file.StandardOpenOption.WRITE
import java.sql.Connection
import java.sql.DriverManager
import java.time.DateTimeException
import java.time.OffsetDateTime
import java.time.ZoneOffset
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

@Serializable
internal sealed interface Deletion {
    val deletedAt: String

    @Serializable
    @SerialName("account")
    data class Account(override val deletedAt: String, val userId: String) : Deletion

    @Serializable
    @SerialName("photo")
    data class Photo(
        override val deletedAt: String,
        val imageId: String,
        val mealRecordId: String,
        val shopIds: List<String>,
    ) : Deletion

    @Serializable
    @SerialName("meal_record")
    data class Meal(
        override val deletedAt: String,
        val mealRecordId: String,
        val imageIds: List<String>,
        val shopIds: List<String>,
    ) : Deletion
}

private fun uuid(value: String): String = requireNotNull(normalizedUuid(value)) { "Invalid deletion UUID" }

private fun List<String>.normalizedIds() = map(::uuid).distinct().sorted()

private fun Deletion.normalized(): Deletion {
    val time = try {
        OffsetDateTime.parse(deletedAt).withOffsetSameInstant(ZoneOffset.UTC).toInstant().toString()
    } catch (_: DateTimeException) {
        throw IllegalArgumentException("Expected a deletion timestamp with a UTC offset")
    }
    return when (this) {
        is Deletion.Account -> copy(deletedAt = time, userId = uuid(userId))
        is Deletion.Photo -> copy(
            deletedAt = time, imageId = uuid(imageId), mealRecordId = uuid(mealRecordId), shopIds = shopIds.normalizedIds(),
        )
        is Deletion.Meal -> copy(
            deletedAt = time, mealRecordId = uuid(mealRecordId), imageIds = imageIds.normalizedIds(), shopIds = shopIds.normalizedIds(),
        )
    }
}

private inline fun <reified T> decodeRecord(text: String): T = try {
    Json.decodeFromString<T>(text).also {
        // The serializer otherwise accepts a repeated field and keeps just the last ID.
        DriverManager.getConnection("jdbc:sqlite::memory:").use { db ->
            db.prepareStatement(
                "SELECT 1 FROM json_tree(?) WHERE typeof(key) = 'text' GROUP BY parent, key HAVING count(*) > 1 LIMIT 1",
            ).use { st ->
                st.setString(1, text)
                st.executeQuery().use { rows -> require(!rows.next()) }
            }
        }
    }
} catch (_: IllegalArgumentException) {
    // Serialization errors can quote private input on the operator's console.
    throw IllegalArgumentException("Invalid deletion record format")
}

private fun photoOwners(events: List<Deletion>): Map<String, String> {
    val photos = mutableMapOf<String, String>()
    fun photo(image: String, meal: String) {
        check(photos.getOrPut(image) { meal } == meal) { "Conflicting photo ownership in deletion records" }
    }
    for (event in events) {
        when (event) {
            is Deletion.Account -> Unit
            is Deletion.Photo -> photo(event.imageId, event.mealRecordId)
            is Deletion.Meal -> event.imageIds.forEach { photo(it, event.mealRecordId) }
        }
    }
    return photos
}

internal fun readDeletions(file: Path): List<Deletion> =
    decodeRecord<List<Deletion>>(Files.readString(file)).map { it.normalized() }.also { photoOwners(it) }

// Replacing the ledger changes its inode, so all writers lock a separate, stable file.
internal fun <T> withDeletionLock(file: Path, action: () -> T): T {
    require(Files.isRegularFile(file, NOFOLLOW_LINKS)) { "Expected an existing private deletion file" }
    val lockFile = file.resolveSibling("${file.fileName}.lock")
    return FileChannel.open(lockFile, CREATE, WRITE, NOFOLLOW_LINKS).use { channel ->
        checkNotNull(channel.tryLock()) { "Deletion file is in use" }.use { action() }
    }
}

internal fun recordDeletion(file: Path, entry: String) = withDeletionLock<Unit>(file) {
    val events = readDeletions(file)
    val event = decodeRecord<Deletion>(entry).normalized()
    if (event in events) return@withDeletionLock
    val updated = events + event
    photoOwners(updated)
    val pending = Files.createTempFile(file.toAbsolutePath().parent, "deletions-", ".tmp")
    try {
        Files.writeString(pending, Json.encodeToString(updated))
        Files.move(pending, file, ATOMIC_MOVE, REPLACE_EXISTING)
    } finally {
        Files.deleteIfExists(pending)
    }
}

private fun Connection.storedId(table: String, id: String): String? =
    prepareStatement("SELECT id FROM $table WHERE id = ? COLLATE NOCASE").use { statement ->
        statement.setString(1, id)
        statement.executeQuery().use { rows ->
            if (!rows.next()) return null
            val stored = rows.getString(1)
            check(!rows.next()) { "Ambiguous UUID in $table" }
            stored
        }
    }

private fun Connection.change(sql: String, vararg values: String): Int =
    prepareStatement(sql).use { statement ->
        values.forEachIndexed { index, value -> statement.setString(index + 1, value) }
        statement.executeUpdate()
    }

internal fun Connection.checkDeletionsAbsent(events: List<Deletion>) {
    fun absent(table: String, id: String) {
        check(storedId(table, id) == null) { "A deletion target remains in $table" }
    }
    fun absentPhoto(id: String) {
        absent("meal_record_images", id)
        absent("meal_record_draft_images", id)
    }
    for (event in events) {
        when (event) {
            is Deletion.Account -> absent("users", event.userId)
            is Deletion.Photo -> absentPhoto(event.imageId)
            is Deletion.Meal -> {
                absent("meal_records", event.mealRecordId)
                absent("meal_record_drafts", event.mealRecordId)
                event.imageIds.forEach(::absentPhoto)
            }
        }
    }
}

// Before the first startup, pinLegacyAdmin can only bind an unambiguous email to a subject.
private fun Connection.legacyAdminCandidates(): Set<String> = createStatement().use { st ->
    st.executeQuery(
        """
        SELECT min(id) FROM users
        WHERE NOT EXISTS (SELECT 1 FROM legacy_admin WHERE id = 1)
        GROUP BY lower(email)
        HAVING count(*) = 1 AND min(google_sub) IS NOT NULL AND trim(min(google_sub)) <> ''
        """.trimIndent(),
    ).use { rows -> buildSet { while (rows.next()) add(rows.getString(1)) } }
}

internal fun Connection.replayDeletions(events: List<Deletion>) {
    // A key's timestamp cannot tell which concurrent deletions the snapshot captured.
    val accounts = events.filterIsInstance<Deletion.Account>().map { it.userId }.toSet()
    val meals = events.filterIsInstance<Deletion.Meal>().map { it.mealRecordId }.toSet()
    val photos = photoOwners(events)

    check(autoCommit)
    createStatement().use { it.execute("PRAGMA foreign_keys = ON") }
    autoCommit = false
    try {
        val eligible = if (accounts.isEmpty()) null else legacyAdminCandidates()
        for (user in accounts) {
            val id = storedId("users", user) ?: continue
            change("DELETE FROM api_tokens WHERE user_id = ?", id)
            change("DELETE FROM sessions WHERE user_id = ?", id)
            change(
                "UPDATE legacy_admin SET email = NULL, google_sub = NULL WHERE google_sub = (SELECT google_sub FROM users WHERE id = ?)",
                id,
            )
            check(change("DELETE FROM users WHERE id = ?", id) == 1)
        }
        if (eligible != null) {
            check(eligible.containsAll(legacyAdminCandidates())) { "Deletion would change legacy administrator eligibility" }
        }
        for ((image, meal) in photos) {
            val id = storedId("meal_record_images", image) ?: continue
            val owner = checkNotNull(storedId("meal_records", meal)) { "Missing photo owner" }
            check(change("DELETE FROM meal_record_images WHERE id = ? AND meal_record_id = ?", id, owner) == 1) {
                "Photo does not belong to the recorded meal"
            }
        }
        for (meal in meals) {
            val id = storedId("meal_records", meal) ?: continue
            change("DELETE FROM meal_record_shops WHERE meal_record_id = ?", id)
            change("DELETE FROM meal_record_menu_items WHERE meal_record_id = ?", id)
            change("DELETE FROM meal_record_images WHERE meal_record_id = ?", id)
            check(change("DELETE FROM meal_records WHERE id = ?", id) == 1)
        }
        checkDeletionsAbsent(events)
        createStatement().use { it.executeQuery("PRAGMA foreign_key_check").use { rows -> check(!rows.next()) } }
        commit()
    } catch (error: Throwable) {
        rollback()
        throw error
    } finally {
        autoCommit = true
    }
}
