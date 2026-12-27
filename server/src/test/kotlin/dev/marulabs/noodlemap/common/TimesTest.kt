package dev.marulabs.noodlemap.common

import io.kotest.matchers.shouldBe
import java.time.Instant
import java.time.Year
import org.junit.jupiter.api.Test

class TimesTest {

    @Test
    fun `ShopDate encode keeps valid ISO dates and drops everything else`() {
        ShopDate.encode("2024-02-29") shouldBe "2024-02-29"
        for (year in listOf("0000", "0001", "0099", "0100", "2000", "9999")) {
            val date = "$year-01-05"
            ShopDate.decode(ShopDate.encode(date)) shouldBe date
        }
        for (date in listOf("-0001-02-03", "+10000-01-01", "+02026-12-25")) {
            ShopDate.encode(date) shouldBe null
        }
        ShopDate.encode("  2024-01-05\t") shouldBe "2024-01-05"
        listOf(null, "", "   ", "2023-02-29", "2024-1-5", "2024/01/05", "2024-01-05T00:00:00").forEach {
            ShopDate.encode(it) shouldBe null
        }
    }

    @Test
    fun `ShopDate decode reads the calendar date from new and legacy values`() {
        ShopDate.decode("2024-01-05") shouldBe "2024-01-05"
        ShopDate.decode("2024-01-05 00:00:00+09:00") shouldBe "2024-01-05"
        ShopDate.decode(null) shouldBe null
        ShopDate.decode("2024-01") shouldBe null
    }

    @Test
    fun `SessionTime formats instants as sortable UTC text`() {
        SessionTime.format(Instant.parse("2024-01-05T23:59:59.900Z")) shouldBe "2024-01-05 23:59:59"
    }

    @Test
    fun `SessionTime rejects invalid calendar days and hours across a Gregorian cycle`() {
        for (year in 2000..2399) {
            val leapDay = "$year-02-29T12:34:56Z"
            val parsed = SessionTime.parseOrNull(leapDay)
            parsed shouldBe if (Year.isLeap(year.toLong())) Instant.parse(leapDay) else null
            SessionTime.parseOrNull("$year-04-31 12:00:00") shouldBe null
            SessionTime.parseOrNull("$year-12-31 24:00:00") shouldBe null
            val t = Instant.parse("$year-03-01T00:00:00Z")
            SessionTime.parseOrNull(SessionTime.format(t)) shouldBe t
        }
    }

    @Test
    fun `SessionTime parseOrNull reads only full UTC timestamps`() {
        val t = Instant.parse("2024-01-05T23:59:59Z")
        listOf("2024-01-05 23:59:59", "2024-01-05T23:59:59", "2024-01-05T23:59:59Z", "2024-01-05 23:59:59.123")
            .forEach { SessionTime.parseOrNull(it) shouldBe t }
        listOf(
            "", "garbage", "2024-01-05", "2024-01-05 23:59", "2024-13-45 23:59:59",
            "2024-01-05 23:59:59 +0000 UTC", " 2024-01-05 23:59:59",
        ).forEach { SessionTime.parseOrNull(it) shouldBe null }
    }
}
