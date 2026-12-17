package dev.marulabs.noodlemap.places

import java.text.Normalizer

/**
 * Writes a Japanese address the way shops store it: half-width digits and symbols, the block
 * number as 3-1-1, a space between the building name and its floor or room, and floors as 1F/B1F.
 * Numbers that belong to a town name (西堀通8番町, 道頓堀1丁目東) or a building name
 * (玉川三丁目マンション) stay as they are.
 */
fun normalizeJapaneseAddress(raw: String): String {
    var s = toHalfWidth(raw)
    if (!JAPANESE.containsMatchIn(s)) return s
    s = s.replace(COMMA, " ")
    CHOME.find(s)?.let { m ->
        val head = m.groupValues[1]
        val rest = s.substring(m.range.last + 1)
        if ("番地" !in head && !HYPHENATED.containsMatchIn(head) && LOT_NUMBER.containsMatchIn(rest)) {
            s = head + m.groupValues[2] + "-" + rest.trimStart()
        }
    }
    s = s.replaceFirst(BANCHI_BEFORE_NUMBER, "$1-").replaceFirst(BANCHI_AT_END, "$1")
    s = s.replaceFirst(SPACE_IN_TOWN, "$1")
    s = s.replaceFirst(BLOCK_THEN_BUILDING, "$1 ")

    s = s.replace(KANJI_BASEMENT_ONE, "地下1階").replace(KANJI_FIRST_FLOOR, "1階")
        .replace(SPACE_BEFORE_KAI, "$1階").replace(LOWERCASE_FLOOR, "$1F")
    s = s.replace(BEFORE_FLOOR) { m -> if (s.startsWith("地下", m.range.first - 2)) "" else " " }
    s = s.replace(LATIN_BEFORE_FLOOR) { m ->
        val i = m.range.first
        if (s[i - 1] == 'B' && s[i].isDigit()) "" else " "
    }
    s = s.replaceFirst(BEFORE_BASEMENT_AT_END, " ")
    s = s.replace(FLOOR_THEN_ROOM, "$1 ")
    ROOM_AT_END.find(s)?.let { m -> if (' ' in s.substring(0, m.range.first)) s = s.replaceRange(m.range, " ") }
    s = s.replaceFirst(BEFORE_LOT_AT_END, " ")
    return s.replace(SPACES, " ").trim().replace(BASEMENT, "B$1F").replace(KAI, "$1F")
}

private fun toHalfWidth(s: String): String = buildString {
    for (c in Normalizer.normalize(s, Normalizer.Form.NFC)) append(if (c in '！'..'～') c - 0xFEE0 else c)
}.replace(MIDDLE_DOT, "･").replace('−', '-').replace(DASH_BETWEEN_DIGITS, "-")
    .replace(HYPHEN_BEFORE_FLOOR, " ").replace(WHITESPACE, " ").trim()

private val MIDDLE_DOT = Regex("[・·]")
private val DASH_BETWEEN_DIGITS = Regex("(?<=\\d)[\\s　]*[‐‑‒–—―ーｰ-][\\s　]*(?=\\d)")
private val HYPHEN_BEFORE_FLOOR = Regex("(?<=\\d)-(?=B?\\d+F(?![a-z]))")
// Java's \s does not match the full-width space U+3000.
private val WHITESPACE = Regex("[\\s　]+")
private val JAPANESE = Regex("[都道府県市]")
private val COMMA = Regex(", ?")
// 丁目 becomes a hyphen only when a lot number follows it, so 2丁目 alone and 京王フレンテ新宿3丁目
// keep it. The lookaheads keep 道頓堀1丁目東6-18, whose town is 道頓堀1丁目東.
private val CHOME = Regex("^(.*?\\D)(\\d+)丁目?(?!目)(?!東\\d)")
private val HYPHENATED = Regex("\\d-\\d")
// After a space, a number must look like a lot number, so that 4丁目 2F keeps its floor.
private val LOT_NUMBER = Regex("^(?:\\d| \\d+(?:-\\d+)*(?= |$|番地))")
private val BANCHI_BEFORE_NUMBER = Regex("(\\d)番地(?=\\d)")
private val BANCHI_AT_END = Regex("(\\d)番地(?= |$)")
private val SPACE_IN_TOWN = Regex("^(\\D*[町村]) (?=字|\\d)")
private val BLOCK_THEN_BUILDING = Regex("^(\\D*(?:\\d+条\\D*)?\\d+(?:-\\d+)+)(?=[^\\d\\s-])")
private val KANJI_BASEMENT_ONE = Regex("地下 ?一階")
private val KANJI_FIRST_FLOOR = Regex("(?<= )一階")
private val SPACE_BEFORE_KAI = Regex("(\\d) 階")
private val LOWERCASE_FLOOR = Regex("(\\d)f(?![a-z])")
// 中 is excluded so that 中2階, a mezzanine, stays one word.
private val BEFORE_FLOOR = Regex("(?<=[^\\s\\dA-Z(･~/｢「中-])(?=(?:地下 ?)?[BM]?\\d+(?:階|F(?![a-z])))")
private val LATIN_BEFORE_FLOOR = Regex("(?<=[A-Z]{2})(?=B?\\d+(?:F|階))")
private val BEFORE_BASEMENT_AT_END = Regex("(?<=[ァ-ヶ一-龠ー])(?=B\\d+$)")
private val FLOOR_THEN_ROOM = Regex("(階|\\dF)(?=\\d|[A-Z](?:\\d|号|$))")
private val ROOM_AT_END = Regex("(?<=[^\\x00-\\x7f])(?=\\d{3}(?:号室?)?$)")
private val BEFORE_LOT_AT_END = Regex("(?<=\\D)(?<! )(?=\\d+号地$)")
private val SPACES = Regex(" +")
private val BASEMENT = Regex("(?:地下 ?|(?<![0-9A-Za-z])B)(\\d+)(?:階|F)")
private val KAI = Regex("(?<![中\\d])(\\d+)階")
