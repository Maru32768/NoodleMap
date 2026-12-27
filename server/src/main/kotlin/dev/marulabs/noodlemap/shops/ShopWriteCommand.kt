package dev.marulabs.noodlemap.shops

import dev.marulabs.noodlemap.common.ShopDate
import dev.marulabs.noodlemap.common.parseCalendarDate
import dev.marulabs.noodlemap.errors.DomainException
import dev.marulabs.noodlemap.errors.FieldError
import dev.marulabs.noodlemap.errors.FieldErrorType
import dev.marulabs.noodlemap.generated.models.AddShopRequest
import dev.marulabs.noodlemap.generated.models.TemporaryClosure
import dev.marulabs.noodlemap.generated.models.TemporaryClosureInput
import dev.marulabs.noodlemap.generated.models.UpdateShopRequest
import dev.marulabs.noodlemap.generated.models.WishLevel
import java.time.LocalDate

private const val NAME_KANA_MAX_LENGTH = 100
internal const val PUBLIC_NOTE_MAX_LENGTH = 2000

internal sealed interface FieldUpdate<out T> {
    data object Keep : FieldUpdate<Nothing>
    data object Clear : FieldUpdate<Nothing>
    data class Set<T>(val value: T) : FieldUpdate<T>
}

private inline fun <I : Any, T : Any> I?.asUpdate(normalize: (I) -> T?): FieldUpdate<T> {
    if (this == null) return FieldUpdate.Keep
    val value = normalize(this) ?: return FieldUpdate.Clear
    return FieldUpdate.Set(value)
}

// JavaScript trim also treats a byte order mark as whitespace when reading the catalog.
internal fun hasCatalogText(value: String): Boolean = value.any { !it.isWhitespace() && it != '\uFEFF' }

private fun checkedShopName(name: String): String {
    if (!hasCatalogText(name)) {
        throw DomainException.InvalidRequestWithFields("shop name required", listOf(FieldError("name", FieldErrorType.REQUIRED)))
    }
    return name
}

private fun validateCoordinates(lat: Double, lng: Double) {
    val errors = buildList {
        if (lat !in -90.0..90.0) add(FieldError("lat", FieldErrorType.OUT_OF_RANGE))
        if (lng !in -180.0..180.0) add(FieldError("lng", FieldErrorType.OUT_OF_RANGE))
    }
    if (errors.isNotEmpty()) throw DomainException.InvalidRequestWithFields("invalid shop coordinates", errors)
}

internal class CreateShopCommand(req: AddShopRequest) {
    init {
        validateCoordinates(req.lat, req.lng)
    }

    val name = checkedShopName(req.name)
    val lat = req.lat
    val lng = req.lng
    val address = req.address
    val category = req.category
    val openedAt = ShopDate.encode(req.openedAt)
    val closedAt = ShopDate.encode(req.closedAt)
    val tagIds = req.tagIds
    val nameKana = normalizeNameKana(req.nameKana)
    // Blank means "entered by hand": stored as NULL so any number of such shops fit the UNIQUE column.
    val googlePlaceId = req.googlePlaceId?.trim()?.ifEmpty { null }
    val links = normalizeLinks(req.links.orEmpty())
    val wishLevel = req.wishLevel?.let(::parseWishLevel)
    val temporaryClosure = req.temporaryClosure?.let(::normalizeTemporaryClosure)
    val businessHours = req.businessHours?.let(::normalizeBusinessHours)
    val publicNote = normalizePublicNote(req.publicNote)
}

internal class UpdateShopCommand(req: UpdateShopRequest) {
    init {
        validateCoordinates(req.lat, req.lng)
    }

    val name = checkedShopName(req.name)
    val lat = req.lat
    val lng = req.lng
    val address = req.address
    val category = req.category
    val openedAt = ShopDate.encode(req.openedAt)
    val closedAt = ShopDate.encode(req.closedAt)
    val tagIds = req.tagIds
    val nameKana = req.nameKana.asUpdate(::normalizeNameKana)
    val googlePlaceId = req.googlePlaceId.asUpdate { it.trim().ifEmpty { null } }
    val links = req.links.asUpdate { normalizeLinks(it).ifEmpty { null } }
    val wishLevel = req.wishLevel.asUpdate { if (it.isEmpty()) null else parseWishLevel(it) }
    val temporaryClosure = req.temporaryClosure.asUpdate(::normalizeTemporaryClosure)
    val businessHours = req.businessHours.asUpdate(::normalizeBusinessHours)
    val publicNote = req.publicNote.asUpdate(::normalizePublicNote)
}

internal fun normalizeTemporaryClosure(input: TemporaryClosureInput): TemporaryClosure? {
    fun invalid(message: String, type: FieldErrorType): Nothing =
        throw DomainException.InvalidRequestWithFields(message, listOf(FieldError("temporaryClosure", type)))
    fun parse(raw: String?): LocalDate? = raw?.trim()?.takeIf { it.isNotEmpty() }?.let {
        parseCalendarDate(it) ?: invalid("invalid temporary closure date", FieldErrorType.INVALID_FORMAT)
    }

    val startsOn = parse(input.startsOn)
    val reopensOn = parse(input.reopensOn)
    if (startsOn == null) {
        if (reopensOn != null) invalid("temporary closure reopening without a start", FieldErrorType.REQUIRED)
        return null
    }
    if (reopensOn != null && !reopensOn.isAfter(startsOn)) {
        invalid("temporary closure reopens before it starts", FieldErrorType.OUT_OF_RANGE)
    }
    return TemporaryClosure(startsOn = startsOn.toString(), reopensOn = reopensOn?.toString())
}

private fun parseWishLevel(raw: String): WishLevel =
    WishLevel.fromValue(raw) ?: throw DomainException.InvalidRequestWithFields(
        "invalid wish level",
        listOf(FieldError("wishLevel", FieldErrorType.INVALID_FORMAT)),
    )

private fun normalizeNameKana(raw: String?): String? {
    val kana = raw?.trim()?.takeIf { it.isNotEmpty() } ?: return null
    if (kana.length > NAME_KANA_MAX_LENGTH) {
        throw DomainException.InvalidRequestWithFields(
            "name kana too long",
            listOf(FieldError("nameKana", FieldErrorType.TOO_LONG)),
        )
    }
    return kana
}

private fun normalizePublicNote(raw: String?): String? {
    val note = raw?.trim()?.takeIf { it.isNotEmpty() } ?: return null
    // OpenAPI maxLength counts Unicode code points, while String.length counts UTF-16 code units.
    if (note.codePointCount(0, note.length) > PUBLIC_NOTE_MAX_LENGTH) {
        throw DomainException.InvalidRequestWithFields(
            "public note too long",
            listOf(FieldError("publicNote", FieldErrorType.TOO_LONG)),
        )
    }
    return note
}
