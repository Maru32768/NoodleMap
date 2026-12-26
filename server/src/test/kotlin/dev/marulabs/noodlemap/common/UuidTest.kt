package dev.marulabs.noodlemap.common

import io.kotest.matchers.shouldBe
import java.util.UUID
import kotlin.random.Random
import org.junit.jupiter.api.Test

class UuidTest {
    @Test
    fun `UUID input accepts either case and every version but never abbreviated groups`() {
        val random = Random(42)
        repeat(256) {
            val id = UUID(random.nextLong(), random.nextLong())
            val text = id.toString()
            normalizedUuid(text.uppercase()) shouldBe text
            uuidOrNull(text.uppercase()) shouldBe id
            uuidOrNull(text) shouldBe id
            for (index in listOf(0, 9, 14, 19, 24)) {
                uuidOrNull(text.removeRange(index, index + 1)) shouldBe null
                uuidOrNull(text.replaceRange(index, index + 1, "+")) shouldBe null
            }
        }
        listOf(null, "", "0-0-0-0-0", "0000000-00000-0000-0000-000000000000").forEach {
            uuidOrNull(it) shouldBe null
        }
    }
}
