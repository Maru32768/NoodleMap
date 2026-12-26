package dev.marulabs.noodlemap.backup

import dev.marulabs.noodlemap.common.normalizedUuid
import dev.marulabs.noodlemap.db.loadMigrations
import dev.marulabs.noodlemap.db.migrate
import java.sql.Connection
import java.sql.DriverManager

private data class Schema(
    val version: Long,
    val objects: Set<List<String>>,
    val uuidColumns: List<Pair<String, String>>,
)

private fun Connection.shape(): Set<List<String>> = createStatement().use { st ->
    st.executeQuery(
        """
        SELECT type, tbl_name, name, CASE WHEN type = 'trigger' THEN sql ELSE '' END, '', '', '' FROM sqlite_schema
          WHERE name NOT LIKE 'sqlite_%' AND type IN ('table', 'index', 'trigger')
        UNION ALL
        SELECT 'index key', t.name, i.name, i."unique" || ':' || i.partial,
               k.seqno || ':' || count(*) OVER (PARTITION BY t.name, i.name), coalesce(k.name, ''), k.coll || ':' || k."desc"
          FROM sqlite_schema t, pragma_index_list(t.name) i, pragma_index_xinfo(i.name) k
          WHERE t.type = 'table' AND k."key" = 1 AND t.name NOT LIKE 'sqlite_%'
        UNION ALL
        SELECT 'column', t.name, c.name, c.type, c."notnull", c.pk, ''
          FROM sqlite_schema t, pragma_table_info(t.name) c
          WHERE t.type = 'table' AND t.name NOT LIKE 'sqlite_%' AND t.name <> 'goose_db_version'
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
    createStatement().use { st ->
        st.executeQuery("SELECT max(version_id) FROM goose_db_version WHERE is_applied = 1").use {
            check(it.next() && it.getLong(1) == expected.version) { "Unexpected snapshot schema version" }
        }
    }
    val actual = shape()
    val missing = expected.objects - actual
    check(missing.isEmpty()) { "Missing or changed schema object: ${missing.first().take(3).distinct().joinToString(" ")}" }
    check((actual - expected.objects).none { it.first() == "trigger" }) { "Unexpected trigger in snapshot" }
}

internal fun Connection.checkStoredUuids() {
    createStatement().use { st ->
        for ((table, column) in expected.uuidColumns) {
            st.executeQuery("SELECT $column, typeof($column) FROM $table WHERE $column IS NOT NULL").use { rows ->
                while (rows.next()) {
                    val id = rows.getString(1)
                    check(rows.getString(2) == "text" && normalizedUuid(id) == id) { "Noncanonical UUID in $table.$column" }
                }
            }
        }
    }
}
