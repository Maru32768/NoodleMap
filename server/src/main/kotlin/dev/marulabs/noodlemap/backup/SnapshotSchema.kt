package dev.marulabs.noodlemap.backup

import dev.marulabs.noodlemap.common.ShopDate
import dev.marulabs.noodlemap.common.normalizedUuid
import dev.marulabs.noodlemap.db.currentMigrationVersion
import dev.marulabs.noodlemap.db.loadMigrations
import dev.marulabs.noodlemap.db.migrate
import dev.marulabs.noodlemap.errors.DomainException
import dev.marulabs.noodlemap.errors.FieldError
import dev.marulabs.noodlemap.generated.models.BusinessHoursInput
import dev.marulabs.noodlemap.generated.models.MenuItemInput
import dev.marulabs.noodlemap.generated.models.ShopLinkInput
import dev.marulabs.noodlemap.generated.models.ShopLinkType
import dev.marulabs.noodlemap.generated.models.TemporaryClosureInput
import dev.marulabs.noodlemap.mealrecords.CAPTION_MAX_LENGTH
import dev.marulabs.noodlemap.mealrecords.EVENT_NAME_MAX_LENGTH
import dev.marulabs.noodlemap.mealrecords.MEAL_RECORD_IMAGES_PER_MEAL_RECORD_MAX
import dev.marulabs.noodlemap.mealrecords.MEAL_RECORD_IMAGE_MAX_EDGE
import dev.marulabs.noodlemap.mealrecords.MENU_ITEMS_MAX
import dev.marulabs.noodlemap.mealrecords.NOTE_MAX_LENGTH
import dev.marulabs.noodlemap.mealrecords.decodeStoredDraft
import dev.marulabs.noodlemap.mealrecords.draftImageKey
import dev.marulabs.noodlemap.mealrecords.draftImageThumbKey
import dev.marulabs.noodlemap.mealrecords.mealRecordImageKey
import dev.marulabs.noodlemap.mealrecords.mealRecordImageThumbKey
import dev.marulabs.noodlemap.mealrecords.normalizeMenuItems
import dev.marulabs.noodlemap.mealrecords.trimmedMealName
import dev.marulabs.noodlemap.shops.BusinessHoursColumn
import dev.marulabs.noodlemap.shops.PUBLIC_NOTE_MAX_LENGTH
import dev.marulabs.noodlemap.shops.SHOP_LINKS_MAX
import dev.marulabs.noodlemap.shops.hasCatalogText
import dev.marulabs.noodlemap.shops.normalizeBusinessHours
import dev.marulabs.noodlemap.shops.normalizeLinks
import dev.marulabs.noodlemap.shops.normalizeTemporaryClosure
import dev.marulabs.noodlemap.shops.validTagFields
import java.sql.Connection
import java.sql.DriverManager
import java.sql.ResultSet
import java.util.UUID

private class TextColumn(table: String, val name: String, private val uuid: Boolean) {
    private val field = "$table.$name"
    val problem = when {
        uuid -> "Noncanonical UUID in $field"
        name == "storage_key" || name == "thumb_storage_key" -> "Invalid stored image data"
        else -> "Invalid text in $field"
    }

    fun checkValue(value: String) {
        if (uuid) check(normalizedUuid(value) == value) { problem }
        when (field) {
            // The writer looks up venues by the trimmed name. A change can attach a meal to a different venue.
            "venues.name", "meal_record_drafts.venue_name" -> check(
                value.isNotEmpty() && value == trimmedMealName(value) &&
                    value.codePointCount(0, value.length) <= EVENT_NAME_MAX_LENGTH,
            ) { "Invalid stored venue name" }
            "shops.name" -> check(hasCatalogText(value)) { "Invalid stored shop name" }
            "shops.public_note" ->
                check(value.codePointCount(0, value.length) <= PUBLIC_NOTE_MAX_LENGTH) { "Invalid stored note" }
            "meal_records.public_note", "meal_records.private_note",
            "meal_record_drafts.public_note", "meal_record_drafts.private_note" ->
                check(value.codePointCount(0, value.length) <= NOTE_MAX_LENGTH) { "Invalid stored note" }
            // SQLite's length() stops at NUL, but the caption editor and API count the entire string.
            "meal_record_images.caption", "meal_record_draft_images.caption" ->
                check(value.codePointCount(0, value.length) <= CAPTION_MAX_LENGTH) { "Invalid stored image caption" }
        }
    }
}

private data class Schema(
    val version: Long,
    val objects: Set<List<String>>,
    val uuidColumns: List<Pair<String, String>>,
) {
    val textColumns = objects.filter { it[0] == "column" && it[3] == "TEXT" }
        .groupBy({ it[1] }) { (_, table, column) ->
            TextColumn(table, column, (table to column) in uuidColumns)
        }
}

// table_xinfo omits CHECK constraints, even ones that prevent an insert with all required fields.
private val schemaToken = Regex("""--[^\n]*|/\*[\s\S]*?\*/|'[^']*'|"[^"]*"|`[^`]*`|\[[^\]]*]|[\w$]+|\S""")

private fun checkExpressions(sql: String): String {
    val tokens = schemaToken.findAll(sql).map { it.value }
        .filterNot { it.startsWith("--") || it.startsWith("/*") }
        .map { if (it.first().isLetter()) it.lowercase() else it }
        .toList()
    val expressions = mutableListOf<String>()
    for ((i, token) in tokens.withIndex()) {
        if (token != "check" || tokens.getOrNull(i + 1) != "(") continue
        var depth = 0
        for (j in i + 1 until tokens.size) {
            when (tokens[j]) {
                "(" -> depth++
                ")" -> depth--
            }
            if (depth == 0) {
                expressions += tokens.subList(i + 1, j + 1).joinToString(" ")
                break
            }
        }
    }
    return expressions.sorted().joinToString("\n")
}

private fun Connection.shape(): Set<List<String>> = createStatement().use { st ->
    st.executeQuery(
        """
        SELECT type, tbl_name, name, CASE WHEN type IN ('table', 'trigger') THEN sql ELSE '' END, '', '', '' FROM sqlite_schema
          WHERE name NOT GLOB 'sqlite_*' AND type IN ('table', 'index', 'trigger')
        UNION ALL
        SELECT 'index key', t.name, i.name, i."unique" || ':' || i.partial,
               k.seqno || ':' || count(*) OVER (PARTITION BY t.name, i.name), coalesce(k.name, ''), k.coll || ':' || k."desc"
          FROM sqlite_schema t, pragma_index_list(t.name) i, pragma_index_xinfo(i.name) k
          WHERE t.type = 'table' AND k."key" = 1 AND t.name NOT GLOB 'sqlite_*'
        UNION ALL
        SELECT 'column', t.name, c.name, c.type, c."notnull", c.pk || ':' || c.hidden, coalesce(c.dflt_value, 'NULL')
          FROM sqlite_schema t, pragma_table_xinfo(t.name) c
          WHERE t.type = 'table' AND t.name NOT GLOB 'sqlite_*' AND t.name <> 'goose_db_version'
        UNION ALL
        SELECT 'foreign key', t.name, f."from", f."table", f."to", f.on_update, f.on_delete
          FROM sqlite_schema t, pragma_foreign_key_list(t.name) f
          WHERE t.type = 'table'
        """.trimIndent(),
    ).use { rows ->
        val whitespace = Regex("""\s+""")
        buildSet {
            while (rows.next()) {
                val entry = (1..7).map { rows.getString(it) }.toMutableList()
                if (entry[0] == "trigger") entry[3] = entry[3].replace(whitespace, " ")
                if (entry[0] == "table") entry[3] = checkExpressions(entry[3])
                add(entry)
            }
        }
    }
}

// A snapshot can pass integrity_check and report the latest version after losing a column or a foreign key.
private val expected by lazy {
    val migrations = loadMigrations()
    DriverManager.getConnection("jdbc:sqlite::memory:").use { db ->
        migrate(db, migrations)
        val columns = db.createStatement().use { st ->
            st.executeQuery(
                """
                SELECT t.name, c.name FROM sqlite_schema t, pragma_table_info(t.name) c
                WHERE t.type = 'table' AND c.type = 'TEXT'
                  AND (c.name = 'id' OR EXISTS (SELECT 1 FROM pragma_foreign_key_list(t.name) f WHERE f."from" = c.name))
                """.trimIndent(),
            ).use { rows -> buildList { while (rows.next()) add(rows.getString(1) to rows.getString(2)) } }
        }
        Schema(migrations.maxOf { it.version }, db.shape(), columns)
    }
}

internal fun Connection.checkRestorableSchema() {
    check(currentMigrationVersion() == expected.version) { "Unexpected snapshot schema version" }
    val actual = shape()
    val missing = expected.objects - actual
    check(missing.isEmpty()) { "Missing or changed schema object: ${missing.first().take(3).distinct().joinToString(" ")}" }
    val tables = expected.objects.filter { it.first() == "table" }.mapTo(mutableSetOf()) { it[1] }
    for (entry in actual - expected.objects) {
        check(entry.first() != "trigger") { "Unexpected trigger in snapshot" }
        // An unexpected cascade can erase unrelated rows and still pass foreign_key_check.
        check(entry.first() != "foreign key") { "Unexpected foreign key in snapshot" }
        if (entry[1] !in tables) continue
        // An extra required column or unique index can make the next ordinary write fail.
        when (entry.first()) {
            "column" -> {
                val required = entry[4] == "1" && entry[5].endsWith(":0") && entry[6].equals("NULL", ignoreCase = true)
                check(!required) { "Unexpected required column in snapshot" }
            }
            "index key" -> check(!entry[3].startsWith("1:")) { "Unexpected unique index in snapshot" }
        }
    }
}

private fun ResultSet.checkedText(index: Int, problem: String): String? {
    val value = getObject(index) ?: return null
    // SQLite can return a BLOB as text or silently substitute damaged UTF-8.
    check(value is String && getBytes(index).contentEquals(value.encodeToByteArray())) { problem }
    return value
}

private fun ResultSet.storedText(index: Int, problem: String) = checkNotNull(checkedText(index, problem)) { problem }

internal fun Connection.checkMealOrder(legacyDraftsOnly: Boolean = false) {
    val filter = if (legacyDraftsOnly) "WHERE meal_record_id IN (SELECT id FROM meal_records WHERE status = 'draft')" else ""
    createStatement().use { st ->
        for (table in listOf("meal_record_shops", "meal_record_menu_items")) {
            st.executeQuery(
                """
                SELECT 1 FROM $table $filter
                GROUP BY meal_record_id, sort_order
                HAVING typeof(sort_order) <> 'integer' OR count(*) > 1
                LIMIT 1
                """.trimIndent(),
            ).use { check(!it.next()) { "Invalid stored meal order" } }
        }
    }
}

private fun Connection.checkStoredMenus() {
    val problem = "Invalid stored menu item"
    createStatement().use { st ->
        st.executeQuery(
            """
            SELECT name, price, count(*) OVER (PARTITION BY meal_record_id) FROM meal_record_menu_items
            """.trimIndent(),
        ).use { rows ->
            while (rows.next()) {
                val price = rows.getObject(2)
                check((price == null || price is Int) && rows.getLong(3) <= MENU_ITEMS_MAX) { problem }
                val item = MenuItemInput(name = rows.storedText(1, problem), price = price as Int?)
                val errors = mutableListOf<FieldError>()
                val normalized = normalizeMenuItems(listOf(item), errors)
                check(errors.isEmpty() && normalized.single().name == item.name) { problem }
            }
        }
    }
}

private fun Connection.checkStoredDrafts() {
    createStatement().use { st ->
        st.executeQuery(
            "SELECT shop_ids, rate_shop_ids, menu_items, rate, version, typeof(version) FROM meal_record_drafts",
        ).use { rows ->
            while (rows.next()) {
                fun draftText(index: Int) = rows.storedText(index, "Invalid stored draft data")
                // Publication compares a Long version, and an overflowing SQLite increment produces a REAL.
                check(rows.getString(6) == "integer" && rows.getLong(5) in 0L until Long.MAX_VALUE) {
                    "Invalid stored draft data"
                }
                val rate = rows.getDouble(4).takeUnless { rows.wasNull() }
                val draft = decodeStoredDraft(draftText(1), draftText(2), draftText(3), rate)
                check(draft.menuItems.all { it.name == trimmedMealName(it.name) }) { "Invalid stored draft data" }
            }
        }
    }
}

internal fun Connection.checkStoredData() {
    checkStoredDrafts()
    checkStoredMenus()
    checkMealOrder()
    createStatement().use { st ->
        st.executeQuery(
            """
            SELECT 1 FROM meal_records m
            WHERE m.venue_id IS NULL
              AND NOT EXISTS (SELECT 1 FROM meal_record_shops s WHERE s.meal_record_id = m.id)
            LIMIT 1
            """.trimIndent(),
        ).use { check(!it.next()) { "Published meal has neither a shop nor a venue" } }
    }
    createStatement().use { st ->
        for ((table, columns) in expected.textColumns) {
            val names = columns.joinToString { it.name }
            st.executeQuery("SELECT $names FROM $table").use { rows ->
                while (rows.next()) {
                    for (index in columns.indices) {
                        val column = columns[index]
                        val value = rows.checkedText(index + 1, column.problem) ?: continue
                        column.checkValue(value)
                    }
                }
            }
        }
    }
    checkStoredTags()
    checkStoredLinks()
    checkStoredSchedules()
    checkImageData("meal_record_images", "meal_record_id", ::mealRecordImageKey, ::mealRecordImageThumbKey)
    checkImageData("meal_record_draft_images", "draft_id", ::draftImageKey, ::draftImageThumbKey)
}

private fun Connection.checkStoredSchedules() {
    val problem = "Invalid stored shop schedule"
    createStatement().use { st ->
        st.executeQuery(
            """
            SELECT business_hours, temporary_closure_starts_on, temporary_closure_reopens_on, opened_at, closed_at
            FROM shops
            WHERE business_hours IS NOT NULL OR temporary_closure_starts_on IS NOT NULL OR temporary_closure_reopens_on IS NOT NULL
               OR opened_at IS NOT NULL OR closed_at IS NOT NULL
            """.trimIndent(),
        ).use { rows ->
            while (rows.next()) {
                for (index in 4..5) {
                    val stored = rows.checkedText(index, "Invalid stored shop date") ?: continue
                    val date = ShopDate.decode(stored)
                    check(date != null && ShopDate.encode(date) == date) { "Invalid stored shop date" }
                }
                val starts = rows.getString(2)
                val reopens = rows.getString(3)
                try {
                    val closure = normalizeTemporaryClosure(TemporaryClosureInput(starts, reopens))
                    check(closure?.startsOn == starts && closure?.reopensOn == reopens) { problem }
                    // The live catalog deliberately falls back to unknown hours for unreadable data.
                    val hours = BusinessHoursColumn.decodeStored(rows.getString(1) ?: continue)
                    normalizeBusinessHours(BusinessHoursInput(hours.kind, hours.days, hours.note, hours.checkedOn))
                } catch (_: DomainException.InvalidRequestWithFields) {
                    error(problem)
                } catch (_: IllegalArgumentException) {
                    error(problem)
                }
            }
        }
    }
}

private fun Connection.checkStoredLinks() {
    val problem = "Invalid stored shop link"
    createStatement().use { st ->
        // ShopCatalog orders types first. Only links of the same type rely on the stored order.
        st.executeQuery(
            """
            SELECT type, label, url, count(*) OVER (PARTITION BY shop_id),
                   typeof(sort_order) = 'integer' AND count(*) OVER (PARTITION BY shop_id, type, sort_order) = 1
            FROM shop_links
            """.trimIndent(),
        ).use { rows ->
            while (rows.next()) {
                check(rows.getLong(4) <= SHOP_LINKS_MAX && rows.getBoolean(5)) { problem }
                val type = checkNotNull(ShopLinkType.fromValue(rows.getString(1))) { problem }
                val link = ShopLinkInput(type, rows.getString(2), rows.getString(3))
                try {
                    check(normalizeLinks(listOf(link)).single() == link) { problem }
                } catch (_: DomainException.InvalidRequestWithFields) {
                    error(problem)
                }
            }
        }
    }
}

private fun Connection.checkStoredTags() {
    createStatement().use { st ->
        st.executeQuery("SELECT label, slug, color, sort_order FROM tags").use { rows ->
            while (rows.next()) {
                check(
                    rows.getObject(4) is Int && validTagFields(rows.getString(1), rows.getString(2), rows.getString(3)),
                ) { "Invalid stored tag" }
            }
        }
    }
}

private fun Connection.checkImageData(
    table: String,
    parentColumn: String,
    originalKey: (UUID, UUID) -> String,
    thumbKey: (UUID, UUID) -> String,
) {
    createStatement().use { st ->
        st.executeQuery(
            """
            SELECT $parentColumn, id, storage_key, thumb_storage_key,
                   typeof(width) = 'integer' AND width BETWEEN 1 AND $MEAL_RECORD_IMAGE_MAX_EDGE
                   AND typeof(height) = 'integer' AND height BETWEEN 1 AND $MEAL_RECORD_IMAGE_MAX_EDGE
                   AND typeof(sort_order) = 'integer' AND sort_order >= 0 AND sort_order < ${Long.MAX_VALUE}
                   AND count(*) OVER (PARTITION BY $parentColumn, sort_order) = 1
                   AND count(*) OVER (PARTITION BY $parentColumn) <= $MEAL_RECORD_IMAGES_PER_MEAL_RECORD_MAX AS valid_image
            FROM $table
            """.trimIndent(),
        ).use { rows ->
            while (rows.next()) {
                val parent = UUID.fromString(rows.getString(1))
                val id = UUID.fromString(rows.getString(2))
                val thumb = rows.getObject(4)
                check(
                    rows.getObject(3) == originalKey(parent, id) &&
                        (thumb == null || thumb == thumbKey(parent, id)) &&
                        rows.getBoolean("valid_image"),
                ) { "Invalid stored image data" }
            }
        }
    }
}
