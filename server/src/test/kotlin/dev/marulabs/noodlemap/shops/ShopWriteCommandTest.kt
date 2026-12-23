package dev.marulabs.noodlemap.shops

import dev.marulabs.noodlemap.addShopRequest
import dev.marulabs.noodlemap.errors.DomainException
import dev.marulabs.noodlemap.generated.models.BusinessHours
import dev.marulabs.noodlemap.generated.models.BusinessHoursInput
import dev.marulabs.noodlemap.generated.models.BusinessHoursKind
import dev.marulabs.noodlemap.generated.models.ShopLinkInput
import dev.marulabs.noodlemap.generated.models.ShopLinkType
import dev.marulabs.noodlemap.generated.models.TemporaryClosure
import dev.marulabs.noodlemap.generated.models.TemporaryClosureInput
import dev.marulabs.noodlemap.generated.models.WishLevel
import dev.marulabs.noodlemap.toUpdate
import io.kotest.assertions.throwables.shouldThrow
import io.kotest.matchers.shouldBe
import org.junit.jupiter.api.Test

class ShopWriteCommandTest {
    private val omitted = addShopRequest(placeId = null).toUpdate()

    @Test
    fun `optional updates distinguish omission, clearing and normalized values`() {
        val link = ShopLinkInput(ShopLinkType.OFFICIAL, label = " Home ", url = " https://example.org ")
        val keep = UpdateShopCommand(omitted)
        val clear = UpdateShopCommand(omitted.copy(
            nameKana = "  ", googlePlaceId = " ", publicNote = " ", wishLevel = "",
            temporaryClosure = TemporaryClosureInput(), businessHours = BusinessHoursInput(), links = emptyList(),
        ))
        val set = UpdateShopCommand(omitted.copy(
            nameKana = " たろう ", googlePlaceId = " place ", publicNote = " note ", wishLevel = "high",
            temporaryClosure = TemporaryClosureInput(" 2025-03-01 "),
            businessHours = BusinessHoursInput(BusinessHoursKind.IRREGULAR, note = " 日曜 "),
            links = listOf(link),
        ))

        fun <T> checkField(field: (UpdateShopCommand) -> FieldUpdate<T>, expected: T) {
            field(keep) shouldBe FieldUpdate.Keep
            field(clear) shouldBe FieldUpdate.Clear
            field(set) shouldBe FieldUpdate.Set(expected)
        }
        checkField(UpdateShopCommand::nameKana, "たろう")
        checkField(UpdateShopCommand::googlePlaceId, "place")
        checkField(UpdateShopCommand::publicNote, "note")
        checkField(UpdateShopCommand::wishLevel, WishLevel.HIGH)
        checkField(UpdateShopCommand::temporaryClosure, TemporaryClosure("2025-03-01"))
        checkField(UpdateShopCommand::businessHours, BusinessHours(BusinessHoursKind.IRREGULAR, emptyList(), note = "日曜"))
        checkField(UpdateShopCommand::links, listOf(link.copy(label = "Home", url = "https://example.org")))
    }

    @Test
    fun `dates and tags are always replaced on update`() {
        for ((raw, date) in listOf(null to null, "2025-02-29" to null, " 2024-02-29 " to "2024-02-29")) {
            val input = addShopRequest(openedAt = raw, closedAt = raw)
            val create = CreateShopCommand(input)
            val update = UpdateShopCommand(input.toUpdate())
            create.openedAt shouldBe date
            create.closedAt shouldBe date
            update.openedAt shouldBe date
            update.closedAt shouldBe date
            update.tagIds shouldBe emptyList<String>()
        }
        UpdateShopCommand(omitted.copy(tagIds = listOf(SHIO))).tagIds shouldBe listOf(SHIO)
    }

    @Test
    fun `only the empty string clears a wish level and only on update`() {
        shouldThrow<DomainException.InvalidRequestWithFields> { UpdateShopCommand(omitted.copy(wishLevel = " ")) }
        shouldThrow<DomainException.InvalidRequestWithFields> { CreateShopCommand(addShopRequest().copy(wishLevel = "")) }
    }
}
