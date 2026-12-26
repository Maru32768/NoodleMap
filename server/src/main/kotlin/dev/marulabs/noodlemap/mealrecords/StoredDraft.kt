package dev.marulabs.noodlemap.mealrecords

import dev.marulabs.noodlemap.common.storedUuidOrNull
import dev.marulabs.noodlemap.errors.FieldError
import dev.marulabs.noodlemap.generated.models.MenuItem
import dev.marulabs.noodlemap.generated.models.MenuItemInput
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

internal fun decodeStoredDraft(shops: String, rates: String, menu: String, rate: Double?): StoredDraft {
    try {
        val shopIds = decodeIds(shops)
        val rateShopIds = decodeIds(rates)
        require(shopIds.containsAll(rateShopIds))
        require(rate != null || rateShopIds.isEmpty())
        val menuItems = draftJson.decodeFromString<List<MenuItem>>(menu)
        val errors = mutableListOf<FieldError>()
        normalizeMenuItems(menuItems.map { MenuItemInput(name = it.name, isLimited = it.isLimited, price = it.price) }, errors)
        require(errors.isEmpty())
        return StoredDraft(shopIds, rateShopIds, menuItems)
    } catch (_: IllegalArgumentException) {
        // Decoder messages can include the private contents of the draft.
        error("Invalid stored draft data")
    }
}
