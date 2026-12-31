package dev.marulabs.noodlemap.shops

import dev.marulabs.noodlemap.addShopRequest
import dev.marulabs.noodlemap.errors.DomainException
import dev.marulabs.noodlemap.generated.models.BusinessDay
import dev.marulabs.noodlemap.generated.models.BusinessDayHours
import dev.marulabs.noodlemap.generated.models.BusinessHoursInput
import dev.marulabs.noodlemap.generated.models.BusinessHoursKind
import dev.marulabs.noodlemap.generated.models.BusinessPeriod
import dev.marulabs.noodlemap.generated.models.ShopLinkInput
import dev.marulabs.noodlemap.generated.models.ShopLinkType
import io.kotest.assertions.throwables.shouldThrow
import io.kotest.matchers.shouldBe
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import org.junit.jupiter.api.Test

@Serializable
private data class ShopLimits(
    val nameKanaMaxLength: Int,
    val publicNoteMaxLength: Int,
    val businessHoursNoteMaxLength: Int,
    val businessHoursPeriodsMax: Int,
    val linksMax: Int,
    val linkUrlMaxLength: Int,
    val linkLabelMaxLength: Int,
    val minPinSeparationMeters: Int,
    // Only the Web form and scripts/separate-shop-pins.mjs shift pins; listed because the decoder rejects unknown keys.
    val pinShiftDistanceMeters: Int,
)

class ShopLimitsTest {
    private val limits = Json.decodeFromString<ShopLimits>(
        checkNotNull(ShopLimitsTest::class.java.getResourceAsStream("/shop-limits.json")).bufferedReader().readText(),
    )

    private fun weekly(note: String? = null, mondayPeriods: Int = 1): BusinessHoursInput {
        val periods = (0 until mondayPeriods).map { i ->
            val start = "%02d:00".format(i * 2)
            val end = "%02d:00".format(i * 2 + 1)
            BusinessPeriod(start, end)
        }
        return BusinessHoursInput(
            kind = BusinessHoursKind.WEEKLY,
            days = listOf(
                BusinessDayHours(BusinessDay.MON, periods),
                BusinessDayHours(BusinessDay.TUE, emptyList()),
                BusinessDayHours(BusinessDay.WED, emptyList()),
                BusinessDayHours(BusinessDay.THU, emptyList()),
                BusinessDayHours(BusinessDay.FRI, emptyList()),
                BusinessDayHours(BusinessDay.SAT, emptyList()),
                BusinessDayHours(BusinessDay.SUN, emptyList()),
            ),
            note = note,
        )
    }

    @Test
    fun `shop link labels and URLs use the code point limits in the API`() {
        val prefix = "https://a.example/"
        val label = "🍜".repeat(limits.linkLabelMaxLength)
        val url = prefix + "𠮷".repeat(limits.linkUrlMaxLength - prefix.length)
        val link = ShopLinkInput(ShopLinkType.OFFICIAL, label = label, url = url)
        CreateShopCommand(addShopRequest().copy(links = listOf(link))).links shouldBe listOf(link)
        for (invalid in listOf(link.copy(url = url + "麺"), link.copy(label = label + "麺"))) {
            shouldThrow<DomainException.InvalidRequestWithFields> {
                CreateShopCommand(addShopRequest().copy(links = listOf(invalid)))
            }
        }
    }

    @Test
    fun `server validation enforces every shared shop limit boundary`() {
        val base = addShopRequest()
        CreateShopCommand(base.copy(nameKana = "あ".repeat(limits.nameKanaMaxLength))).nameKana?.length shouldBe limits.nameKanaMaxLength
        shouldThrow<DomainException.InvalidRequestWithFields> {
            CreateShopCommand(base.copy(nameKana = "あ".repeat(limits.nameKanaMaxLength + 1)))
        }

        CreateShopCommand(base.copy(publicNote = "あ".repeat(limits.publicNoteMaxLength))).publicNote?.length shouldBe limits.publicNoteMaxLength
        shouldThrow<DomainException.InvalidRequestWithFields> {
            CreateShopCommand(base.copy(publicNote = "あ".repeat(limits.publicNoteMaxLength + 1)))
        }

        CreateShopCommand(base.copy(businessHours = weekly(note = "あ".repeat(limits.businessHoursNoteMaxLength))))
        shouldThrow<DomainException.InvalidRequestWithFields> {
            CreateShopCommand(base.copy(businessHours = weekly(note = "あ".repeat(limits.businessHoursNoteMaxLength + 1))))
        }

        CreateShopCommand(base.copy(businessHours = weekly(mondayPeriods = limits.businessHoursPeriodsMax)))
        shouldThrow<DomainException.InvalidRequestWithFields> {
            CreateShopCommand(base.copy(businessHours = weekly(mondayPeriods = limits.businessHoursPeriodsMax + 1)))
        }

        val okLink = ShopLinkInput(ShopLinkType.OFFICIAL, url = "https://a.example/")
        CreateShopCommand(base.copy(links = List(limits.linksMax) { okLink })).links.size shouldBe limits.linksMax
        shouldThrow<DomainException.InvalidRequestWithFields> {
            CreateShopCommand(base.copy(links = List(limits.linksMax + 1) { okLink }))
        }

        val prefix = "https://a.example/"
        CreateShopCommand(base.copy(links = listOf(okLink.copy(url = prefix + "a".repeat(limits.linkUrlMaxLength - prefix.length)))))
        shouldThrow<DomainException.InvalidRequestWithFields> {
            CreateShopCommand(base.copy(links = listOf(okLink.copy(url = prefix + "a".repeat(limits.linkUrlMaxLength - prefix.length + 1)))))
        }

        CreateShopCommand(base.copy(links = listOf(okLink.copy(label = "あ".repeat(limits.linkLabelMaxLength)))))
        shouldThrow<DomainException.InvalidRequestWithFields> {
            CreateShopCommand(base.copy(links = listOf(okLink.copy(label = "あ".repeat(limits.linkLabelMaxLength + 1)))))
        }

        MIN_PIN_SEPARATION_METERS shouldBe limits.minPinSeparationMeters.toDouble()
    }
}
