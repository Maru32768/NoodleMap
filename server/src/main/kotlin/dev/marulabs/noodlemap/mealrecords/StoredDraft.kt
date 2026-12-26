package dev.marulabs.noodlemap.mealrecords

import dev.marulabs.noodlemap.common.storedUuidOrNull
import dev.marulabs.noodlemap.generated.models.MenuItem
import java.util.UUID
import kotlinx.serialization.json.Json

internal val draftJson = Json { ignoreUnknownKeys = true }

internal data class StoredDraft(
    val shopIds: List<UUID>,
    val rateShopIds: List<UUID>,
    val menuItems: List<MenuItem>,
)

private fun decodeIds(raw: String): List<UUID> {
    val ids = draftJson.decodeFromString<List<String>>(raw).map { value ->
        requireNotNull(storedUuidOrNull(value))
    }
    require(ids.distinct().size == ids.size)
    return ids
}

internal fun decodeStoredDraft(shops: String, rates: String, menu: String): StoredDraft {
    try {
        val shopIds = decodeIds(shops)
        val rateShopIds = decodeIds(rates)
        require(shopIds.containsAll(rateShopIds))
        return StoredDraft(shopIds, rateShopIds, draftJson.decodeFromString<List<MenuItem>>(menu))
    } catch (_: IllegalArgumentException) {
        // Decoder messages can include the private contents of the draft.
        error("Invalid stored draft data")
    }
}
