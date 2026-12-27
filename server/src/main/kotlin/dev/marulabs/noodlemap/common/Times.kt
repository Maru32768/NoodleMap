package dev.marulabs.noodlemap.common

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.time.format.ResolverStyle

private val ISO_DATE = Regex("""\d{4}-\d{2}-\d{2}""")

// LocalDate also accepts signed, expanded years that cannot round-trip through a YYYY-MM-DD field.
internal fun parseCalendarDate(raw: String): LocalDate? =
    raw.takeIf { ISO_DATE.matches(it) }?.let { runCatching { LocalDate.parse(it) }.getOrNull() }

/** Calendar days (新店/閉店, the latest allowed mealRecord date) follow the Japanese day the app is used in. */
val JST: ZoneId = ZoneId.of("Asia/Tokyo")

/**
 * Session timestamps are written as sortable UTC text. A legacy T separator sorts
 * after a space, so SQL only prefilters rows. Check the instant before granting access.
 */
object SessionTime {
    private val fmt = DateTimeFormatter.ofPattern("uuuu-MM-dd HH:mm:ss")
        .withResolverStyle(ResolverStyle.STRICT)
        .withZone(ZoneOffset.UTC)
    fun format(instant: Instant): String = fmt.format(instant)
    fun now(): String = format(Instant.now())

    /**
     * Reads a stored UTC timestamp: exactly "yyyy-MM-dd HH:mm:ss" (or a `T` separator), with
     * optional fractional seconds and a trailing `Z`. Null for anything else, so callers can
     * skip an odd row instead of failing.
     */
    fun parseOrNull(stored: String): Instant? {
        val m = STORED.matchEntire(stored) ?: return null
        return runCatching { Instant.from(fmt.parse("${m.groupValues[1]} ${m.groupValues[2]}")) }.getOrNull()
    }

    private val STORED = Regex("""(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.\d+)?Z?""")
}

/**
 * Shop open/close calendar dates (ISO YYYY-MM-DD on the wire).
 *
 * The Go service anchored these at JST midnight inside a DATETIME column; rendered back
 * in JST they are just the date. Any legacy value therefore begins with the JST
 * calendar date, so [decode] takes the first 10 chars and works for both legacy rows
 * and values this service writes. [encode] validates and stores the literal date.
 */
object ShopDate {
    fun encode(date: String?): String? = date?.trim()?.let(::parseCalendarDate)?.toString()

    fun decode(stored: String?): String? = stored?.takeIf { it.length >= 10 }?.substring(0, 10)
}
