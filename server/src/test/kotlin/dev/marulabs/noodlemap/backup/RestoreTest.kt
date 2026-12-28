package dev.marulabs.noodlemap.backup

import dev.marulabs.noodlemap.db.loadMigrations
import dev.marulabs.noodlemap.db.migrate
import dev.marulabs.noodlemap.db.sqliteSidecars
import dev.marulabs.noodlemap.db.withQueryOnlyCopy
import io.kotest.assertions.throwables.shouldThrow
import io.kotest.matchers.shouldBe
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.FileSystems
import java.nio.file.Files
import java.nio.file.Path
import java.sql.DriverManager
import java.sql.SQLException
import java.util.zip.GZIPOutputStream
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.io.TempDir

class RestoreTest {
    @TempDir
    lateinit var dir: Path

    private val target = "aabbccdd-1111-4222-8333-444455556666"
    private val shop = "11111111-1111-4222-8333-444455556666"
    private val ledger get() = dir.resolve("private.json")

    private fun archive(version: Long = Long.MAX_VALUE, withShop: Boolean = true, extra: List<String> = emptyList()): Path {
        val source = Files.createTempFile(dir, "source-", ".db")
        DriverManager.getConnection("jdbc:sqlite:$source").use { db ->
            migrate(db, loadMigrations().filter { it.version <= version })
            db.createStatement().use { st ->
                if (withShop) st.executeUpdate("INSERT INTO shops(id,name,lat,lng,address) VALUES ('$shop','shop',35,139,'Tokyo')")
                extra.forEach { st.execute(it) }
            }
        }
        val compressed = Files.createTempFile(dir, "backup-", ".db.gz")
        GZIPOutputStream(Files.newOutputStream(compressed)).use { Files.copy(source, it) }
        return compressed
    }

    @Test
    fun `verification migrates only the private copy and tolerates a snapshot before registration`() {
        Files.writeString(ledger, """[{"type":"account","userId":"$target","deletedAt":"2026-01-01T00:00:00Z"}]""")
        for (registered in listOf(false, true)) {
            val users = if (registered) {
                listOf("INSERT INTO users(id,email,google_sub) VALUES ('$target','test@example.com','subject')")
            } else {
                emptyList()
            }
            val compressed = archive(version = 23, extra = users)
            val original = Files.readAllBytes(compressed)
            withRestoredSnapshot(compressed, ledger, dir) { staged ->
                DriverManager.getConnection("jdbc:sqlite:$staged").use { db ->
                    db.createStatement().use { st ->
                        st.executeQuery("SELECT 1 FROM users").use { it.next() shouldBe false }
                        st.executeQuery("SELECT 1 FROM api_tokens").use { it.next() shouldBe false }
                        st.executeQuery("SELECT 1 FROM legacy_admin").use { it.next() shouldBe false }
                        st.executeQuery("SELECT id FROM shops").use { it.getString(1) shouldBe shop }
                    }
                }
            }
            Files.readAllBytes(compressed).contentEquals(original) shouldBe true
            Files.list(dir).use { entries -> entries.noneMatch { Files.isDirectory(it) } } shouldBe true
        }
    }

    @Test
    fun `replaying an account deletion cannot turn an ambiguous legacy email into a new administrator`() {
        val sibling = "dddddddd-1111-4222-8333-444455556666"
        val owners = listOf(
            "INSERT INTO users(id,email,google_sub) VALUES ('$target','Owner@example.test','subject-a')",
            "INSERT INTO users(id,email,google_sub) VALUES ('$sibling','owner@example.test','subject-b')",
        )
        fun account(id: String) = """{"type":"account","userId":"$id","deletedAt":"2026-12-25T12:00:00Z"}"""
        Files.writeString(ledger, "[${account(target)}]")
        val originals = stoppedFiles()
        val legacy = archive(version = 27, extra = owners)
        val compressed = Files.readAllBytes(legacy)
        for (backup in listOf(legacy, archive(extra = owners))) {
            shouldThrow<IllegalStateException> { restoreStoppedDatabase(backup, ledger, dir.resolve("current.db")) }
                .message shouldBe "Deletion would change legacy administrator eligibility"
            for ((file, bytes) in originals) Files.readAllBytes(file).contentEquals(bytes) shouldBe true
        }
        Files.readAllBytes(legacy).contentEquals(compressed) shouldBe true

        val pinned = archive(extra = owners + "INSERT INTO legacy_admin VALUES (1,'owner@example.test','subject-b')")
        withRestoredSnapshot(pinned, ledger, dir) { candidate ->
            DriverManager.getConnection("jdbc:sqlite:$candidate").use { db ->
                db.createStatement().use { st ->
                    st.executeQuery("SELECT google_sub FROM legacy_admin").use { it.getString(1) shouldBe "subject-b" }
                    st.executeQuery("SELECT id FROM users").use {
                        it.next() shouldBe true
                        it.getString(1) shouldBe sibling
                        it.next() shouldBe false
                    }
                }
            }
        }
        Files.writeString(ledger, "[${account(target)},${account(sibling)}]")
        withRestoredSnapshot(legacy, ledger, dir) { candidate ->
            DriverManager.getConnection("jdbc:sqlite:$candidate").use { db ->
                db.createStatement().use { st -> st.executeQuery("SELECT 1 FROM users").use { it.next() shouldBe false } }
            }
        }
    }

    private fun stoppedFiles(root: Path = dir): Map<Path, ByteArray> = listOf("", "-wal", "-shm", "-journal").associate { suffix ->
        val bytes = "original$suffix".toByteArray()
        Files.write(root.resolve("current.db$suffix"), bytes) to bytes
    }

    @Test
    fun `both restore commands check the photo owner even when both meals exist at the same shop`() {
        val sibling = "dddddddd-1111-4222-8333-444455556666"
        val photo = "eeeeeeee-1111-4222-8333-444455556666"
        val backup = archive(extra = listOf(
            "INSERT INTO meal_records(id) VALUES ('$target'),('$sibling')",
            "INSERT INTO meal_record_shops VALUES ('$target','$shop',0),('$sibling','$shop',0)",
            "INSERT INTO meal_record_images(id,meal_record_id,storage_key,width,height,sort_order) " +
                "VALUES ('$photo','$target','meal-records/$target/$photo.jpg',320,240,0)",
        ))
        val original = Files.readAllBytes(backup)
        val originals = stoppedFiles()
        val db = dir.resolve("current.db")
        val verify = arrayOf("verify", backup.toString(), ledger.toString())
        val replace = arrayOf("replace-stopped", backup.toString(), ledger.toString(), db.toString())
        fun entry(owner: String) = """
            [{"type":"photo","deletedAt":"2026-10-01T00:00:00Z","imageId":"${photo.uppercase()}",
              "mealRecordId":"${owner.uppercase()}","shopIds":["$shop"]}]
        """.trimIndent()

        Files.writeString(ledger, entry(sibling))
        for (args in listOf(verify, replace)) {
            shouldThrow<IllegalStateException> { main(args) }.message shouldBe "Photo does not belong to the recorded meal"
            for ((file, bytes) in originals) Files.readAllBytes(file).contentEquals(bytes) shouldBe true
            Files.readString(ledger) shouldBe entry(sibling)
        }

        Files.writeString(ledger, entry(target))
        main(verify)
        for ((file, bytes) in originals) Files.readAllBytes(file).contentEquals(bytes) shouldBe true
        main(replace)
        Files.readAllBytes(backup).contentEquals(original) shouldBe true
        Files.readString(ledger) shouldBe entry(target)
        DriverManager.getConnection("jdbc:sqlite:$db").use { conn ->
            conn.createStatement().use { st ->
                st.executeQuery("SELECT 1 FROM meal_record_images").use { it.next() shouldBe false }
                st.executeQuery("SELECT meal_record_id FROM meal_record_shops WHERE shop_id = '$shop' ORDER BY 1").use {
                    it.next() shouldBe true
                    it.getString(1) shouldBe target
                    it.next() shouldBe true
                    it.getString(1) shouldBe sibling
                    it.next() shouldBe false
                }
            }
        }
    }

    @Test
    fun `a visit-era backup retains the correct photo keys after migration and deletion replay`() {
        val keep = "bbbbbbbb-1111-4222-8333-444455556666"
        val delete = "cccccccc-1111-4222-8333-444455556666"
        val oldMeal = "dddddddd-1111-4222-8333-444455556666"
        val oldPhoto = "eeeeeeee-1111-4222-8333-444455556666"
        fun visit(id: String) = "INSERT INTO visit_logs(id,shop_id) VALUES ('$id','$shop')"
        fun image(id: String, parent: String, order: Int) =
            "INSERT INTO visit_images(id,visit_log_id,storage_key,width,height,sort_order) " +
                "VALUES ('$id','$parent','visits/$parent/$id.jpg',2048,1200,$order)"
        val backup = archive(version = 15, withShop = false, extra = listOf(
            "INSERT INTO shops(id,name,lat,lng,postal_code,address) VALUES ('$shop','shop',35,139,'1000001','Tokyo')",
            visit(target), image(delete, target, 0), image(keep, target, 1),
            visit(oldMeal), image(oldPhoto, oldMeal, 0),
        ))
        val original = Files.readAllBytes(backup)
        Files.writeString(ledger, """
            [
              {"type":"photo","deletedAt":"2026-01-01T00:00:00Z","imageId":"${delete.uppercase()}","mealRecordId":"$target","shopIds":["$shop"]},
              {"type":"meal_record","deletedAt":"2026-01-01T00:00:00Z","mealRecordId":"$oldMeal","imageIds":["$oldPhoto"],"shopIds":["$shop"]}
            ]
        """.trimIndent())
        repeat(2) {
            withRestoredSnapshot(backup, ledger, dir) { staged ->
                DriverManager.getConnection("jdbc:sqlite:$staged").use { conn ->
                    conn.createStatement().use { st ->
                        st.executeQuery("SELECT storage_key,thumb_storage_key FROM meal_record_images").use { row ->
                            row.next() shouldBe true
                            row.getString(1) shouldBe "meal-records/$target/$keep.jpg"
                            row.getString(2) shouldBe null
                            row.next() shouldBe false
                        }
                        st.executeQuery("SELECT meal_record_id,shop_id FROM meal_record_shops").use { row ->
                            row.next() shouldBe true
                            row.getString(1) shouldBe target
                            row.getString(2) shouldBe shop
                            row.next() shouldBe false
                        }
                    }
                }
            }
        }
        Files.readAllBytes(backup).contentEquals(original) shouldBe true
    }

    @Test
    fun `a legacy draft photo must not silently disappear during a restore`() {
        Files.writeString(ledger, "[]")
        val draft = "INSERT INTO meal_records(id,status) VALUES ('$target','draft')"
        val photo = "INSERT INTO meal_record_images(id,meal_record_id,storage_key,width,height,sort_order) " +
            "VALUES ('aaaaaaaa-1111-4222-8333-444455556666','$target','meal-records/$target/aaaaaaaa-1111-4222-8333-444455556666.jpg',1,1,0)"
        val compressed = archive(version = 26, extra = listOf(draft, photo))
        val archiveBytes = Files.readAllBytes(compressed)
        val originals = stoppedFiles()
        val error = shouldThrow<IllegalStateException> {
            restoreStoppedDatabase(compressed, ledger, dir.resolve("current.db"))
        }
        error.message shouldBe "Legacy draft photos require separate recovery before migration"
        originals.forEach { (path, bytes) -> Files.readAllBytes(path).contentEquals(bytes) shouldBe true }
        Files.readAllBytes(compressed).contentEquals(archiveBytes) shouldBe true

        val published = "INSERT INTO meal_records(id,status) VALUES ('$target','published')"
        val secondDraft = "INSERT INTO meal_records(id,status) VALUES ('$shop','draft')"
        val linked = "INSERT INTO meal_record_shops VALUES ('$target','$shop',0)"
        val valid = archive(version = 26, extra = listOf(published, linked, photo, secondDraft))
        withRestoredSnapshot(valid, ledger, dir) { staged ->
            DriverManager.getConnection("jdbc:sqlite:$staged").use { db ->
                db.createStatement().use { st ->
                    st.executeQuery("SELECT id FROM meal_record_drafts").use { it.getString(1) shouldBe shop }
                    st.executeQuery("SELECT meal_record_id FROM meal_record_images").use { it.getString(1) shouldBe target }
                }
            }
        }
    }

    @Test
    fun `matching a deletion ID in private drafts stops replay and the final swap without erasing it`() {
        val db = dir.resolve("current.db")
        val originals = stoppedFiles()
        val draft = "INSERT INTO meal_record_drafts(id) VALUES ('$shop')"
        val photo = "INSERT INTO meal_record_draft_images(id,draft_id,storage_key,width,height,sort_order) " +
            "VALUES ('$target','$shop','drafts/$shop/$target.jpg',1,1,0)"
        val mealEvent = """[{"type":"meal_record","deletedAt":"2026-12-25T00:00:00Z","mealRecordId":"$target","imageIds":[],"shopIds":[]}]"""
        Files.writeString(ledger, mealEvent)
        val legacy = archive(version = 26, extra = listOf("INSERT INTO meal_records(id,status) VALUES ('$target','draft')"))
        shouldThrow<IllegalStateException> { restoreStoppedDatabase(legacy, ledger, db) }
            .message shouldBe "A deletion target remains in meal_record_drafts"

        val other = "bbbbbbbb-1111-4222-8333-444455556666"
        val events = listOf(
            """[{"type":"photo","deletedAt":"2026-12-25T00:00:00Z","mealRecordId":"$other","imageId":"$target","shopIds":[]}]""",
            """[{"type":"meal_record","deletedAt":"2026-12-25T00:00:00Z","mealRecordId":"$other","imageIds":["$target"],"shopIds":[]}]""",
        )
        val backup = archive(extra = listOf(draft, photo))
        for (event in events) {
            Files.writeString(ledger, event)
            shouldThrow<IllegalStateException> { restoreStoppedDatabase(backup, ledger, db) }
                .message shouldBe "A deletion target remains in meal_record_draft_images"
            Files.writeString(ledger, "[]")
            withRestoredSnapshot(backup, ledger, dir) { staged ->
                Files.writeString(ledger, event)
                shouldThrow<IllegalStateException> { replaceStoppedDatabase(db, staged, ledger) }
                    .message shouldBe "A deletion target remains in meal_record_draft_images"
            }
        }
        originals.forEach { (path, bytes) -> Files.readAllBytes(path).contentEquals(bytes) shouldBe true }
    }

    @Test
    fun `unusable map coordinates block both replay and the final swap even when SQLite accepts them`() {
        val db = dir.resolve("current.db")
        val originals = stoppedFiles()
        Files.writeString(ledger, "[]")
        val valid = archive(extra = listOf("UPDATE shops SET lat = -90, lng = 180"))
        for (value in listOf("lat = 90.0001", "lng = -181", "lat = 1e999", "lng = 'unknown'")) {
            val update = "UPDATE shops SET $value"
            val damaged = archive(extra = listOf(update))
            shouldThrow<IllegalStateException> { restoreStoppedDatabase(damaged, ledger, db) }
                .message shouldBe "Invalid shop coordinates in snapshot"
            withRestoredSnapshot(valid, ledger, dir) { staged ->
                DriverManager.getConnection("jdbc:sqlite:$staged").use { conn ->
                    conn.createStatement().use { it.executeUpdate(update) }
                }
                shouldThrow<IllegalStateException> { replaceStoppedDatabase(db, staged, ledger) }
                    .message shouldBe "Invalid shop coordinates in snapshot"
            }
            originals.forEach { (path, bytes) -> Files.readAllBytes(path).contentEquals(bytes) shouldBe true }
        }
    }

    @Test
    fun `restore requires usable draft fields and a version that can still advance`() {
        val db = dir.resolve("current.db")
        val originals = stoppedFiles()
        Files.writeString(ledger, "[]")
        val draft = """INSERT INTO meal_record_drafts(id,shop_ids,rate,rate_shop_ids,menu_items,version)
            VALUES ('$shop','["$shop","$target"]',85,'["$target"]','[{"name":"麺","isLimited":false,"price":800}]',2147483648)"""
        val valid = archive(extra = listOf(draft))
        for (set in listOf(
            """shop_ids = '["$shop","${target.uppercase()}"]'""",
            """shop_ids = '["$shop","$shop"]'""",
            """shop_ids = '["not-a-uuid"]'""",
            """shop_ids = '["$shop"]'""",
            """rate_shop_ids = '["$target","$target"]'""",
            """rate_shop_ids = '{}'""",
            """menu_items = '[{"name":"private-input"}]'""",
            """menu_items = 'not-json'""",
            """menu_items = '[{"name":"麺","isLimited":false,"price":10000001}]'""",
            """menu_items = '[{"name":"  ","isLimited":true}]'""",
            """menu_items = '[{"name":" 麺 ","isLimited":true}]'""",
            """menu_items = '[{"name":"麺\uFEFF","isLimited":false}]'""",
            """rate = NULL""",
            "version = '5x'",
            "version = X'35'",
            "version = 0.5",
            "version = -1",
            "version = 9223372036854775807",
            "shop_ids = CAST(shop_ids AS BLOB)",
            "rate_shop_ids = CAST(rate_shop_ids AS BLOB)",
            "menu_items = CAST(menu_items AS BLOB)",
            """menu_items = CAST('[{"name":"' || X'FF' || '","isLimited":false}]' AS TEXT)""",
        )) {
            val update = "UPDATE meal_record_drafts SET $set"
            val broken = archive(extra = listOf(draft, update))
            shouldThrow<IllegalStateException> { restoreStoppedDatabase(broken, ledger, db) }
                .message shouldBe "Invalid stored draft data"
            withRestoredSnapshot(valid, ledger, dir) { staged ->
                DriverManager.getConnection("jdbc:sqlite:$staged").use { conn ->
                    conn.createStatement().use { it.executeUpdate(update) }
                }
                shouldThrow<IllegalStateException> { replaceStoppedDatabase(db, staged, ledger) }
                    .message shouldBe "Invalid stored draft data"
            }
            originals.forEach { (path, bytes) -> Files.readAllBytes(path).contentEquals(bytes) shouldBe true }
        }

        // A shop may have been removed since the draft was saved.
        restoreStoppedDatabase(valid, ledger, db)
        DriverManager.getConnection("jdbc:sqlite:$db").use { conn ->
            conn.createStatement().use { st ->
                st.executeQuery("SELECT shop_ids,rate_shop_ids,menu_items,version FROM meal_record_drafts").use {
                    it.getString(1) shouldBe """["$shop","$target"]"""
                    it.getString(2) shouldBe """["$target"]"""
                    it.getString(3) shouldBe """[{"name":"麺","isLimited":false,"price":800}]"""
                    it.getLong(4) shouldBe 2147483648L
                }
            }
        }
    }

    @Test
    fun `shop and meal notes must fit the API on the next save`() {
        val longest = "🍜".repeat(2000)
        val valid = listOf(
            "UPDATE shops SET public_note = '$longest'",
            "INSERT INTO meal_records(id,public_note,private_note) VALUES ('$target','$longest','$longest')",
            "INSERT INTO meal_record_shops VALUES ('$target','$shop',0)",
            "INSERT INTO meal_record_drafts(id,public_note,private_note) VALUES ('$shop','$longest','$longest')",
        )
        val invalid = listOf("meal_records", "meal_record_drafts").flatMap { table ->
            listOf("public_note", "private_note").map { "UPDATE $table SET $it = $it || '麺'" }
        } + "UPDATE shops SET public_note = public_note || '麺'"
        checkRejectedAtBothStages(valid, invalid, "Invalid stored note")
    }

    @Test
    fun `venue names still identify the same venue on the next save`() {
        val longest = "🍜".repeat(100)
        val valid = listOf(
            "INSERT INTO venues(id,name) VALUES ('$shop','$longest')",
            "INSERT INTO meal_records(id,venue_id) VALUES ('$target','$shop')",
            "INSERT INTO meal_record_drafts(id,venue_name) VALUES ('$shop','$longest'),('$target',NULL)",
        )
        val invalid = listOf("", "　", " 店", "店　", "\uFEFF", "\uFEFF店", "店\uFEFF", "${longest}麺").flatMap { name ->
            listOf(
                "UPDATE venues SET name = '$name' WHERE id = '$shop'",
                "UPDATE meal_record_drafts SET venue_name = '$name' WHERE id = '$shop'",
            )
        }
        checkRejectedAtBothStages(valid, invalid, "Invalid stored venue name")
    }

    @Test
    fun `a published meal needs a shop or a venue after replay and at the final swap`() {
        Files.writeString(ledger, "[]")
        val db = dir.resolve("current.db")
        val originals = stoppedFiles()
        val meal = "INSERT INTO meal_records(id) VALUES ('$target')"
        val draft = "INSERT INTO meal_record_drafts(id) VALUES ('$shop')"
        val orphan = archive(extra = listOf(meal, draft))
        shouldThrow<IllegalStateException> { restoreStoppedDatabase(orphan, ledger, db) }
            .message shouldBe "Published meal has neither a shop nor a venue"

        for ((linked, detach) in listOf(
            listOf(meal, "INSERT INTO meal_record_shops VALUES ('$target','$shop',0)") to "DELETE FROM meal_record_shops",
            listOf("INSERT INTO venues VALUES ('$shop','催事')", "INSERT INTO meal_records(id,venue_id) VALUES ('$target','$shop')") to
                "UPDATE meal_records SET venue_id = NULL",
        )) {
            val archive = archive(extra = linked + draft)
            withRestoredSnapshot(archive, ledger, dir) { staged ->
                DriverManager.getConnection("jdbc:sqlite:$staged").use { conn ->
                    conn.createStatement().use { it.execute(detach) }
                }
                shouldThrow<IllegalStateException> { replaceStoppedDatabase(db, staged, ledger) }
                    .message shouldBe "Published meal has neither a shop nor a venue"
            }
        }
        originals.forEach { (path, bytes) -> Files.readAllBytes(path).contentEquals(bytes) shouldBe true }
        Files.writeString(ledger, """[{"type":"meal_record","deletedAt":"2026-12-25T00:00:00Z","mealRecordId":"$target","imageIds":[],"shopIds":[]}]""")
        restoreStoppedDatabase(orphan, ledger, db)
        DriverManager.getConnection("jdbc:sqlite:$db").use { conn ->
            conn.createStatement().use { st ->
                st.executeQuery("SELECT count(*) FROM meal_records").use { it.getInt(1) shouldBe 0 }
                st.executeQuery("SELECT id FROM meal_record_drafts").use { it.getString(1) shouldBe shop }
            }
        }
    }

    @Test
    fun `caption lengths include all characters after an embedded NUL`() {
        val longest = "🍜".repeat(100)
        val valid = listOf(
            "INSERT INTO meal_records(id) VALUES ('$target')",
            "INSERT INTO meal_record_shops VALUES ('$target','$shop',0)",
            "INSERT INTO meal_record_drafts(id) VALUES ('$shop')",
            "INSERT INTO meal_record_images(id,meal_record_id,storage_key,width,height,sort_order,caption) " +
                "VALUES ('$shop','$target','meal-records/$target/$shop.jpg',320,240,0,'$longest')",
            "INSERT INTO meal_record_draft_images(id,draft_id,storage_key,width,height,sort_order,caption) " +
                "VALUES ('$target','$shop','drafts/$shop/$target.jpg',320,240,0,'$longest')",
        )
        val invalid = listOf("meal_record_images", "meal_record_draft_images").map {
            "UPDATE $it SET caption = char(0) || caption"
        }
        checkRejectedAtBothStages(valid, invalid, "Invalid stored image caption")
    }

    @Test
    fun `an image cannot reuse another record's object key or carry unusable dimensions`() {
        val publicKey = "meal-records/$target/$shop"
        val privateKey = "drafts/$shop/$target"
        val images = listOf(
            "INSERT INTO meal_records(id) VALUES ('$target')",
            "INSERT INTO meal_record_shops VALUES ('$target','$shop',0)",
            "INSERT INTO meal_record_drafts(id) VALUES ('$shop')",
            "INSERT INTO meal_record_images(id,meal_record_id,storage_key,width,height,sort_order) " +
                "VALUES ('$shop','$target','$publicKey.jpg',2048,1,0)",
            "INSERT INTO meal_record_draft_images(id,draft_id,storage_key,thumb_storage_key,width,height,sort_order) " +
                "VALUES ('$target','$shop','$privateKey.jpg','$privateKey-thumb.jpg',120,80,0)",
        )
        val changes = listOf(
            "UPDATE meal_record_images SET storage_key = 'meal-records/$target/$target.jpg'",
            "UPDATE meal_record_images SET thumb_storage_key = 'meal-records/$shop/$shop-thumb.jpg'",
            "UPDATE meal_record_draft_images SET storage_key = '$publicKey.jpg'",
            "UPDATE meal_record_draft_images SET thumb_storage_key = '$privateKey.jpg'",
            "UPDATE meal_record_images SET storage_key = cast(storage_key AS BLOB)",
            "UPDATE meal_record_draft_images SET thumb_storage_key = cast(thumb_storage_key AS BLOB)",
            "UPDATE meal_record_images SET width = 2049",
            "UPDATE meal_record_draft_images SET height = 2147483648",
            "UPDATE meal_record_images SET height = 2.5",
        )
        checkRejectedAtBothStages(images, changes, "Invalid stored image data")
    }

    @Test
    fun `photo lists with gaps stay editable but excess or ambiguous images stop restore`() {
        fun image(index: Int, draft: Boolean): String {
            val id = "aaaaaaaa-1111-4222-8333-${index.toString().padStart(12, '0')}"
            val table = if (draft) "meal_record_draft_images" else "meal_record_images"
            val column = if (draft) "draft_id" else "meal_record_id"
            val root = if (draft) "drafts/$shop" else "meal-records/$target"
            val parent = if (draft) shop else target
            return "INSERT INTO $table(id,$column,storage_key,width,height,sort_order) " +
                "VALUES ('$id','$parent','$root/$id.jpg',120,100,${index * 2})"
        }
        val valid = listOf(
            "INSERT INTO meal_records(id) VALUES ('$target')",
            "INSERT INTO meal_record_shops VALUES ('$target','$shop',0)",
            "INSERT INTO meal_record_drafts(id) VALUES ('$shop')",
        ) + (0..9).flatMap { listOf(image(it, draft = false), image(it, draft = true)) }
        val changes = listOf(
            image(10, draft = false),
            image(10, draft = true),
            "UPDATE meal_record_images SET sort_order = 2 WHERE sort_order = 0",
            "UPDATE meal_record_draft_images SET sort_order = 9223372036854775807 WHERE sort_order = 0",
            "UPDATE meal_record_images SET sort_order = -1 WHERE sort_order = 0",
            "UPDATE meal_record_draft_images SET sort_order = 0.5 WHERE sort_order = 0",
            "UPDATE meal_record_images SET sort_order = 'first' WHERE sort_order = 0",
        )
        checkRejectedAtBothStages(valid, changes, "Invalid stored image data")
    }

    private fun checkRejectedAtBothStages(valid: List<String>, changes: List<String>, error: String) {
        Files.writeString(ledger, "[]")
        val db = dir.resolve("current.db")
        val originals = stoppedFiles()
        val snapshot = archive(extra = valid)
        for (change in changes) {
            val broken = archive(extra = valid + change)
            shouldThrow<IllegalStateException> { restoreStoppedDatabase(broken, ledger, db) }.message shouldBe error
            withRestoredSnapshot(snapshot, ledger, dir) { staged ->
                DriverManager.getConnection("jdbc:sqlite:$staged").use { conn ->
                    conn.createStatement().use { it.executeUpdate(change) }
                }
                shouldThrow<IllegalStateException> { replaceStoppedDatabase(db, staged, ledger) }.message shouldBe error
            }
            originals.forEach { (path, bytes) -> Files.readAllBytes(path).contentEquals(bytes) shouldBe true }
        }
        restoreStoppedDatabase(snapshot, ledger, db)
    }

    @Test
    fun `shop and menu positions must be unambiguous within each meal before and after migration`() {
        val secondShop = "22222222-1111-4222-8333-444455556666"
        val sibling = "bbbbbbbb-1111-4222-8333-444455556666"
        val valid = listOf(
            "INSERT INTO shops(id,name,lat,lng,address) VALUES ('$secondShop','店',35,139,'東京')",
            "INSERT INTO meal_records(id) VALUES ('$target'),('$sibling')",
            "INSERT INTO meal_record_shops VALUES ('$target','$shop',9),('$target','$secondShop',3),('$sibling','$shop',3)",
            "INSERT INTO meal_record_menu_items(id,meal_record_id,name,sort_order) " +
                "VALUES ('$shop','$target','麺',9),('$secondShop','$target','丼',3),('$sibling','$sibling','麺',3)",
        )
        val invalid = listOf("meal_record_shops", "meal_record_menu_items").flatMap { table ->
            listOf("3", "1.5", "'last'").map { "UPDATE $table SET sort_order = $it WHERE sort_order = 9" }
        }
        checkRejectedAtBothStages(valid, invalid, "Invalid stored meal order")

        val legacy = valid + "UPDATE meal_records SET status = 'draft' WHERE id = '$target'"
        for (change in invalid) {
            val broken = archive(version = 26, extra = legacy + change)
            shouldThrow<IllegalStateException> { withRestoredSnapshot(broken, ledger, dir) {} }
                .message shouldBe "Invalid stored meal order"
        }
        withRestoredSnapshot(archive(version = 26, extra = legacy), ledger, dir) { staged ->
            DriverManager.getConnection("jdbc:sqlite:$staged").use { db ->
                db.createStatement().use { st ->
                    st.executeQuery(
                        "SELECT shop_ids, json_extract(menu_items, '$[0].name'), json_extract(menu_items, '$[1].name') " +
                            "FROM meal_record_drafts WHERE id = '$target'",
                    ).use {
                        it.next() shouldBe true
                        it.getString(1) shouldBe """["$secondShop","$shop"]"""
                        it.getString(2) shouldBe "丼"
                        it.getString(3) shouldBe "麺"
                    }
                }
            }
        }

        Files.writeString(
            ledger,
            """[{"type":"meal_record","deletedAt":"2026-12-25T00:00:00Z","mealRecordId":"$target","imageIds":[],"shopIds":[]}]""",
        )
        val deleted = archive(version = 26, extra = valid + invalid.first())
        withRestoredSnapshot(deleted, ledger, dir) { staged ->
            DriverManager.getConnection("jdbc:sqlite:$staged").use { db ->
                db.createStatement().use { st ->
                    st.executeQuery("SELECT id FROM meal_records").use {
                        it.next() shouldBe true
                        it.getString(1) shouldBe sibling
                        it.next() shouldBe false
                    }
                }
            }
        }
    }

    @Test
    fun `tag fields must survive a catalog read and the next full replacement`() {
        val valid = listOf(
            "INSERT INTO tags(id,label,slug,color,sort_order) VALUES ('$target','🍜','restore-tag','#fff',-2147483648)",
            "UPDATE tags SET sort_order = 2147483647 WHERE id <> '$target'",
            "INSERT INTO shops_tags(id,shop_id,tag_id) VALUES ('$shop','$shop','$target')",
        )
        val changes = listOf(
            "label = '　'", "slug = char(65279)", "color = ''", "sort_order = -2147483649",
            "sort_order = 2147483648", "sort_order = 1.5", "sort_order = '2nd'",
        ).map { "UPDATE tags SET $it WHERE id = '$target'" }
        checkRejectedAtBothStages(valid, changes, "Invalid stored tag")
    }

    @Test
    fun `shop names must remain readable by catalog clients after restore`() {
        val valid = listOf("UPDATE shops SET name = '  𠮷野 麺店　'")
        val invalid = listOf("", "  ", "\n\t", "　", "\u00a0", "\uFEFF", " \uFEFF　\t").map {
            "UPDATE shops SET name = '$it'"
        }
        checkRejectedAtBothStages(valid, invalid, "Invalid stored shop name")
    }

    @Test
    fun `shop links must load and remain editable as a complete list for each shop`() {
        val prefix = "https://a.example/"
        val urlAtLimit = prefix + "𠮷".repeat(2048 - prefix.length)
        val labelAtLimit = "🍜".repeat(100)

        fun link(index: Int, owner: String, type: String = "official", position: Int = index): String {
            val id = "aaaaaaaa-1111-4222-8333-${index.toString().padStart(12, '0')}"
            return "INSERT INTO shop_links(id,shop_id,type,label,url,sort_order) " +
                "VALUES ('$id','$owner','$type','本店','https://らーめん.jp/献立/$index',$position)"
        }
        val valid = listOf(
            "INSERT INTO shops(id,name,lat,lng,address) VALUES ('$target','店',35,139,'東京')",
            link(11, target),
            link(12, target, type = "other", position = 11),
            link(13, target, position = 20),
            "UPDATE shop_links SET label = NULL WHERE sort_order = 20",
            "UPDATE shop_links SET label = '$labelAtLimit', url = '$urlAtLimit' WHERE type = 'other'",
        ) + (0..9).map { link(it, shop) }
        val changes = listOf(
            link(10, shop),
            "UPDATE shop_links SET sort_order = 0 WHERE sort_order = 1",
            "UPDATE shop_links SET sort_order = 0.5 WHERE sort_order = 1",
            "UPDATE shop_links SET sort_order = 'first' WHERE sort_order = 1",
            "UPDATE shop_links SET url = 'broken'",
            "UPDATE shop_links SET url = ' ' || url",
            "UPDATE shop_links SET label = ''",
            "UPDATE shop_links SET label = '　'",
            "UPDATE shop_links SET label = label || '　'",
            "UPDATE shop_links SET url = 'https://192.0.2.09/'",
            "UPDATE shop_links SET url = 'https://example.org/' || printf('%02048d', 0)",
            "UPDATE shop_links SET label = printf('%0101d', 0)",
        )
        checkRejectedAtBothStages(valid, changes, "Invalid stored shop link")
    }

    @Test
    fun `shop dates remain readable in legacy and current formats at both restore stages`() {
        val legacy = "2024-02-29 00:00:00+09:00"
        val valid = listOf(
            "UPDATE shops SET opened_at = '$legacy', closed_at = '2025-01-01'",
            "INSERT INTO shops(id,name,lat,lng,address,closed_at) VALUES ('$target','別店',35,139,'東京','2023-10-01 17:05:12')",
        )
        val changes = listOf(
            "opened_at = '2023-02-29 00:00:00+09:00'",
            "opened_at = '+10000-01-01'",
            "closed_at = '2026-11'",
            "closed_at = 20260328",
            "closed_at = CAST('2025-01-01' AS BLOB)",
        ).map { "UPDATE shops SET $it WHERE id = '$shop'" }
        checkRejectedAtBothStages(valid, changes, "Invalid stored shop date")
        DriverManager.getConnection("jdbc:sqlite:${dir.resolve("current.db")}").use { db ->
            db.createStatement().use { st ->
                st.executeQuery("SELECT opened_at, closed_at FROM shops WHERE id = '$shop'").use {
                    it.getString(1) shouldBe legacy
                    it.getString(2) shouldBe "2025-01-01"
                }
            }
        }
    }

    @Test
    fun `restore checks business hours and closure dates without rewriting a valid schedule`() {
        val days = listOf("mon", "tue", "wed", "thu", "fri", "sat", "sun").joinToString(",") {
            """{"day":"$it","periods":[{"opensAt":"18:00","closesAt":"25:00"}],"closedWeeks":[1,5]}"""
        }
        val weekly = """{"kind":"weekly","days":[$days],"checkedOn":"2024-02-29","note":"夜営業","future":true}"""
        val valid = listOf(
            "UPDATE shops SET business_hours = '$weekly', " +
                "temporary_closure_starts_on = '2024-02-29', temporary_closure_reopens_on = '2024-03-01'",
            """INSERT INTO shops(id,name,lat,lng,address,business_hours,temporary_closure_starts_on)
               VALUES ('$target','別店',35,139,'東京','{"kind":"irregular","days":[]}', '2026-10-01')""",
        )
        val changes = listOf(
            """business_hours = '{"kind":'""",
            """business_hours = '{"kind":"weekly","days":[]}'""",
            """business_hours = '{"kind":"irregular"}'""",
            "business_hours = replace(business_hours,'25:00','17:00')",
            "business_hours = replace(business_hours,'[1,5]','[1,6]')",
            "business_hours = replace(business_hours,'2024-02-29','2026-02-29')",
            "temporary_closure_starts_on = NULL",
            "temporary_closure_starts_on = '2026-02-29'",
            "temporary_closure_reopens_on = '2024-02-29'",
            "temporary_closure_reopens_on = '2024-02-28'",
        ).map { "UPDATE shops SET $it WHERE id = '$shop'" }
        checkRejectedAtBothStages(valid, changes, "Invalid stored shop schedule")
        DriverManager.getConnection("jdbc:sqlite:${dir.resolve("current.db")}").use { db ->
            db.createStatement().use { st ->
                st.executeQuery("SELECT business_hours FROM shops WHERE id = '$shop'").use { it.getString(1) shouldBe weekly }
            }
        }
    }

    @Test
    fun `restored menu items must still be editable without losing names or truncating prices`() {
        Files.writeString(ledger, "[]")
        val db = dir.resolve("current.db")
        val originals = stoppedFiles()
        fun menuItem(index: Int) =
            "INSERT INTO meal_record_menu_items(id,meal_record_id,name,price,sort_order) " +
                "VALUES ('aaaaaaaa-1111-4222-8333-${index.toString().padStart(12, '0')}','$target','麺$index',${if (index == 0) "NULL" else "10000000"},$index)"
        val valid = listOf(
            "INSERT INTO meal_records(id) VALUES ('$target')",
            "INSERT INTO meal_record_shops VALUES ('$target','$shop',0)",
        ) + (0..9).map(::menuItem)
        val snapshot = archive(extra = valid)
        for (change in listOf(
            "UPDATE meal_record_menu_items SET price = 500.5",
            "UPDATE meal_record_menu_items SET name = '　 '",
            "UPDATE meal_record_menu_items SET name = ' 麺 '",
            "UPDATE meal_record_menu_items SET name = '餃子　'",
            "UPDATE meal_record_menu_items SET name = char(65279) || '麺'",
            "UPDATE meal_record_menu_items SET name = '旧' || char(0) || '名'",
            "UPDATE meal_record_menu_items SET name = CAST(name AS BLOB)",
            "UPDATE meal_record_menu_items SET name = CAST(X'FF' AS TEXT)",
            menuItem(10),
        )) {
            shouldThrow<IllegalStateException> { restoreStoppedDatabase(archive(extra = valid + change), ledger, db) }
                .message shouldBe "Invalid stored menu item"
            withRestoredSnapshot(snapshot, ledger, dir) { staged ->
                DriverManager.getConnection("jdbc:sqlite:$staged").use { conn ->
                    conn.createStatement().use { it.execute(change) }
                }
                shouldThrow<IllegalStateException> { replaceStoppedDatabase(db, staged, ledger) }
                    .message shouldBe "Invalid stored menu item"
            }
        }
        originals.forEach { (path, bytes) -> Files.readAllBytes(path).contentEquals(bytes) shouldBe true }
    }

    @Test
    fun `restore rejects SQLite text that would change on a read and write round trip`() {
        Files.writeString(ledger, "[]")
        val db = dir.resolve("current.db")
        val originals = stoppedFiles()
        val valid = listOf(
            "INSERT INTO meal_records(id, private_note) VALUES ('$target','麺🍜')",
            "INSERT INTO meal_record_shops VALUES ('$target','$shop',0)",
            "INSERT INTO meal_record_drafts(id) VALUES ('$shop')",
        )
        val snapshot = archive(extra = valid)
        for ((table, column) in listOf(
            "shops" to "name",
            "meal_records" to "private_note",
            "meal_record_drafts" to "public_note",
        )) {
            for (value in listOf("CAST('private-input' AS BLOB)", "CAST('private-input' || X'FF' AS TEXT)")) {
                val change = "UPDATE $table SET $column = $value"
                val message = "Invalid text in $table.$column"
                shouldThrow<IllegalStateException> { restoreStoppedDatabase(archive(extra = valid + change), ledger, db) }
                    .message shouldBe message
                withRestoredSnapshot(snapshot, ledger, dir) { staged ->
                    DriverManager.getConnection("jdbc:sqlite:$staged").use { conn ->
                        conn.createStatement().use { it.execute(change) }
                    }
                    shouldThrow<IllegalStateException> { replaceStoppedDatabase(db, staged, ledger) }
                        .message shouldBe message
                }
            }
        }
        originals.forEach { (path, bytes) -> Files.readAllBytes(path).contentEquals(bytes) shouldBe true }
    }

    @Test
    fun `a failed atomic move puts every detached sidecar back`() {
        Files.writeString(ledger, "[]")
        FileSystems.newFileSystem(dir.resolve("other.zip"), mapOf("create" to "true")).use { other ->
            val originals = stoppedFiles(other.getPath("/"))
            withRestoredSnapshot(archive(), ledger, dir) { staged ->
                shouldThrow<AtomicMoveNotSupportedException> {
                    replaceStoppedDatabase(other.getPath("/current.db"), staged, ledger)
                }
            }
            for ((file, bytes) in originals) Files.readAllBytes(file).contentEquals(bytes) shouldBe true
        }
    }

    @Test
    fun `offline replacement accepts a closed WAL database and refuses to overwrite its inputs`() {
        val backup = archive(extra = listOf("PRAGMA journal_mode = WAL"))
        Files.writeString(ledger, "[]")
        val original = Files.readAllBytes(backup)
        for (input in listOf(backup, ledger)) {
            shouldThrow<IllegalStateException> { restoreStoppedDatabase(backup, ledger, input) }
        }
        val db = Files.writeString(dir.resolve("current.db"), "original")
        restoreStoppedDatabase(backup, ledger, db)
        Files.readAllBytes(backup).contentEquals(original) shouldBe true
        Files.readString(ledger) shouldBe "[]"
        DriverManager.getConnection("jdbc:sqlite:$db").use { conn ->
            conn.createStatement().use { it.executeQuery("SELECT id FROM shops").use { rows -> rows.getString(1) shouldBe shop } }
        }
    }

    @Test
    fun `replace saves each original byte including sidecars and installs only the verified copy`() {
        val originals = stoppedFiles()
        val db = dir.resolve("current.db")
        Files.writeString(ledger, """[{"type":"account","userId":"$target","deletedAt":"2026-12-25T23:59:59Z"}]""")
        val backup = archive(extra = listOf("INSERT INTO users(id,email) VALUES ('$target','test@example.com')"))
        withRestoredSnapshot(backup, ledger, dir) { staged ->
            val saved = replaceStoppedDatabase(db, staged, ledger)
            for ((file, bytes) in originals) {
                Files.readAllBytes(saved.resolve(file.fileName)).contentEquals(bytes) shouldBe true
                Files.exists(file) shouldBe (file == db)
            }
            Files.exists(staged) shouldBe false
        }
        DriverManager.getConnection("jdbc:sqlite:$db").use { conn ->
            conn.createStatement().use { st ->
                st.executeQuery("SELECT id FROM shops").use { it.getString(1) shouldBe shop }
                st.executeQuery("SELECT 1 FROM users").use { it.next() shouldBe false }
                st.executeQuery("PRAGMA integrity_check").use { it.getString(1) shouldBe "ok" }
            }
        }
    }

    @Test
    fun `the final inspection checks constraints without permitting writes to the staged database`() {
        val originals = stoppedFiles()
        val db = dir.resolve("current.db")
        val backup = archive()
        Files.writeString(ledger, "[]")
        for (invalid in listOf("rate = 101", "category = 'other'", "wish_level = 'unknown'")) {
            withRestoredSnapshot(backup, ledger, dir) { staged ->
                withQueryOnlyCopy(staged) { inspection ->
                    inspection.createStatement().use { st ->
                        shouldThrow<SQLException> { st.executeUpdate("DELETE FROM shops") }
                    }
                }
                DriverManager.getConnection("jdbc:sqlite:$staged").use { conn ->
                    conn.createStatement().use { st ->
                        st.execute("PRAGMA ignore_check_constraints = ON")
                        st.executeUpdate("UPDATE shops SET $invalid")
                    }
                }
                val broken = Files.readAllBytes(staged)
                shouldThrow<IllegalStateException> { replaceStoppedDatabase(db, staged, ledger) }
                    .message shouldBe "SQLite integrity check failed"
                Files.readAllBytes(staged).contentEquals(broken) shouldBe true
            }
            originals.forEach { (path, bytes) -> Files.readAllBytes(path).contentEquals(bytes) shouldBe true }
        }
    }

    @Test
    fun `changes after replay abort replacement without disturbing the stopped database`() {
        val originals = stoppedFiles()
        val db = dir.resolve("current.db")
        val backup = archive()
        Files.writeString(ledger, """[{"type":"account","userId":"$target","deletedAt":"2026-12-25T23:59:59Z"}]""")
        val changes = listOf(
            "DELETE FROM shops",
            "INSERT INTO meal_record_shops VALUES ('$target','$shop',0)",
            "INSERT INTO users(id,email) VALUES ('$target','test@example.com')",
            "DELETE FROM goose_db_version",
            "UPDATE goose_db_version SET version_id = version_id || 'x' WHERE version_id = (SELECT max(version_id) FROM goose_db_version)",
            "UPDATE goose_db_version SET is_applied = 2 WHERE version_id = 0",
            "ALTER TABLE shops RENAME COLUMN address TO missing_address",
            "DROP TRIGGER update_shops_modtime",
            "DROP INDEX idx_tags_category_sort_order",
            "UPDATE shops SET id = '${target.uppercase()}'",
            "UPDATE tags SET id = 'bad-key' WHERE id = (SELECT id FROM tags LIMIT 1)",
        )
        for (sql in changes) {
            withRestoredSnapshot(backup, ledger, dir) { staged ->
                DriverManager.getConnection("jdbc:sqlite:$staged").use { conn ->
                    conn.createStatement().use { st ->
                        st.execute("PRAGMA foreign_keys = OFF")
                        st.executeUpdate(sql)
                    }
                }
                shouldThrow<IllegalStateException> { replaceStoppedDatabase(db, staged, ledger) }
            }
            for ((file, bytes) in originals) Files.readAllBytes(file).contentEquals(bytes) shouldBe true
        }
        for (suffix in listOf("-journal", "-wal", "-shm")) {
            withRestoredSnapshot(backup, ledger, dir) { staged ->
                Files.writeString(Path.of("$staged$suffix"), "unmerged")
                shouldThrow<IllegalStateException> { replaceStoppedDatabase(db, staged, ledger) }
            }
            for ((file, bytes) in originals) Files.readAllBytes(file).contentEquals(bytes) shouldBe true
        }
        withRestoredSnapshot(backup, ledger, dir) { staged ->
            Files.writeString(staged, "not SQLite")
            shouldThrow<SQLException> { replaceStoppedDatabase(db, staged, ledger) }
        }
        for ((file, bytes) in originals) Files.readAllBytes(file).contentEquals(bytes) shouldBe true
    }

    @Test
    fun `a restored database must still accept application inserts that rely on defaults`() {
        val db = dir.resolve("current.db")
        val originals = stoppedFiles()
        Files.writeString(ledger, "[]")
        val backup = archive()
        for (changes in listOf(
            listOf("ALTER TABLE users DROP COLUMN created_at", "ALTER TABLE users ADD COLUMN created_at DATETIME NOT NULL"),
            listOf("ALTER TABLE users ADD COLUMN unexpected TEXT NOT NULL"),
            listOf("ALTER TABLE users ADD COLUMN unexpected TEXT NOT NULL DEFAULT (null)"),
            listOf("ALTER TABLE users ADD COLUMN external_id TEXT CHECK (external_id IS NOT NULL)"),
            listOf("ALTER TABLE users ADD COLUMN external_id TEXT cHeCk /* import */ (coalesce(trim(external_id), '') <> '')"),
            listOf(
                "ALTER TABLE meal_record_images DROP COLUMN width",
                "ALTER TABLE meal_record_images ADD COLUMN width INTEGER NOT NULL CHECK (width > 100)",
            ),
            listOf("CREATE UNIQUE INDEX unexpected_unique ON shops(name)"),
        )) {
            val changed = archive(extra = changes)
            shouldThrow<IllegalStateException> { restoreStoppedDatabase(changed, ledger, db) }
            withRestoredSnapshot(backup, ledger, dir) { staged ->
                DriverManager.getConnection("jdbc:sqlite:$staged").use { conn ->
                    conn.createStatement().use { st -> changes.forEach { st.execute(it) } }
                }
                shouldThrow<IllegalStateException> { replaceStoppedDatabase(db, staged, ledger) }
            }
            originals.forEach { (path, bytes) -> Files.readAllBytes(path).contentEquals(bytes) shouldBe true }
        }

        val extraLookup = archive(extra = listOf(
            "CREATE INDEX local_lookup ON shops(name)",
            "ALTER TABLE users ADD COLUMN extra TEXT NOT NULL DEFAULT 'null'",
            "ALTER TABLE users ADD COLUMN derived TEXT GENERATED ALWAYS AS (lower(email)) NOT NULL",
            "ALTER TABLE users ADD COLUMN hint TEXT DEFAULT 'CHECK (external_id IS NOT NULL)'",
            "ALTER TABLE meal_record_images DROP COLUMN width",
            "ALTER TABLE meal_record_images ADD COLUMN width INTEGER NOT NULL cHeCk /* imported */ (WIDTH /* px */ > 0)",
        ))
        withRestoredSnapshot(extraLookup, ledger, dir) { staged ->
            DriverManager.getConnection("jdbc:sqlite:$staged").use { conn ->
                conn.createStatement().use { st ->
                    st.executeUpdate("INSERT INTO users(id,email) VALUES ('$target','user@example.test')") shouldBe 1
                }
            }
        }
    }

    @Test
    fun `additional foreign keys cannot cascade account deletion into unrelated data`() {
        val originals = stoppedFiles()
        val db = dir.resolve("current.db")
        Files.writeString(ledger, """[{"type":"account","userId":"$target","deletedAt":"2026-12-25T23:59:59Z"}]""")
        val foreignKey = "ALTER TABLE shops ADD COLUMN imported_by TEXT REFERENCES users(id) ON DELETE CASCADE"
        val affected = archive(extra = listOf(
            foreignKey,
            "INSERT INTO users(id,email) VALUES ('$target','test@example.com')",
            "UPDATE shops SET imported_by = '$target'",
            "INSERT INTO shops(id,name,lat,lng,address) VALUES ('$target','other',35,139,'Tokyo')",
        ))
        shouldThrow<IllegalStateException> { restoreStoppedDatabase(affected, ledger, db) }

        withRestoredSnapshot(archive(), ledger, dir) { staged ->
            DriverManager.getConnection("jdbc:sqlite:$staged").use { conn ->
                conn.createStatement().use { it.execute(foreignKey) }
            }
            shouldThrow<IllegalStateException> { replaceStoppedDatabase(db, staged, ledger) }
        }
        originals.forEach { (path, bytes) -> Files.readAllBytes(path).contentEquals(bytes) shouldBe true }
    }

    @Test
    fun `an index must retain its uniqueness and exact keys at restore and at the final swap`() {
        val originals = stoppedFiles()
        val target = dir.resolve("current.db")
        Files.writeString(ledger, "[]")
        val backup = archive()
        val drop = "DROP INDEX users_google_sub_unique"
        for (definition in listOf(
            "CREATE INDEX users_google_sub_unique ON users(google_sub)",
            "CREATE UNIQUE INDEX users_google_sub_unique ON users(email)",
            "CREATE UNIQUE INDEX users_google_sub_unique ON users(google_sub, email)",
            "CREATE UNIQUE INDEX users_google_sub_unique ON users(google_sub COLLATE NOCASE)",
            "CREATE UNIQUE INDEX users_google_sub_unique ON users(google_sub) WHERE google_sub IS NULL",
        )) {
            val damaged = archive(extra = listOf(drop, definition))
            shouldThrow<IllegalStateException> { restoreStoppedDatabase(damaged, ledger, target) }
                .message shouldBe "Missing or changed schema object: index key users users_google_sub_unique"
            withRestoredSnapshot(backup, ledger, dir) { staged ->
                DriverManager.getConnection("jdbc:sqlite:$staged").use { conn ->
                    conn.createStatement().use { st ->
                        st.execute(drop)
                        st.execute(definition)
                    }
                }
                shouldThrow<IllegalStateException> { replaceStoppedDatabase(target, staged, ledger) }
                    .message shouldBe "Missing or changed schema object: index key users users_google_sub_unique"
            }
            for ((file, bytes) in originals) Files.readAllBytes(file).contentEquals(bytes) shouldBe true
        }
    }

    @Test
    fun `restore refuses different trigger bodies and additional triggers before replay`() {
        val original = Files.writeString(dir.resolve("db"), "stopped")
        Files.writeString(ledger, "[]")
        for (extra in listOf(
            listOf(
                "DROP TRIGGER update_shops_modtime",
                "CREATE TRIGGER update_shops_modtime AFTER UPDATE ON shops BEGIN SELECT 1; END",
            ),
            listOf("CREATE TRIGGER unexpected AFTER DELETE ON users BEGIN SELECT 1; END"),
            listOf("CREATE TRIGGER sqliteAudit AFTER INSERT ON shops BEGIN SELECT 1; END"),
        )) {
            val damaged = archive(extra = extra)
            shouldThrow<IllegalStateException> { restoreStoppedDatabase(damaged, ledger, original) }
            Files.readString(original) shouldBe "stopped"
        }
    }

    @Test
    fun `replay removes a case variant of its target but never installs unusable surviving UUIDs`() {
        Files.writeString(ledger, """[{"type":"account","userId":"$target","deletedAt":"2026-01-01T00:00:00Z"}]""")
        val account = "INSERT INTO users(id,email) VALUES ('${target.uppercase()}','test@example.com')"
        val original = Files.writeString(dir.resolve("db"), "stopped")
        val broken = archive(extra = listOf(account, "UPDATE shops SET id = '${target.uppercase()}'"))
        shouldThrow<IllegalStateException> { restoreStoppedDatabase(broken, ledger, original) }
        Files.readString(original) shouldBe "stopped"
        restoreStoppedDatabase(archive(extra = listOf(account)), ledger, original)
        DriverManager.getConnection("jdbc:sqlite:$original").use { db ->
            db.createStatement().use { st ->
                st.executeQuery("SELECT count(*) FROM users").use { it.getInt(1) shouldBe 0 }
                st.executeQuery("SELECT id FROM shops").use { it.getString(1) shouldBe shop }
            }
        }
    }

    @Test
    fun `a blob that decodes to a valid UUID must not evade a recorded deletion`() {
        Files.writeString(ledger, """[{"type":"account","userId":"$target","deletedAt":"2026-01-01T00:00:00Z"}]""")
        val insert = "INSERT INTO users(id,email) VALUES (CAST('$target' AS BLOB),'user@example.test')"
        val original = dir.resolve("current.db")
        val originals = stoppedFiles()
        shouldThrow<IllegalStateException> {
            restoreStoppedDatabase(archive(extra = listOf(insert)), ledger, original)
        }.message shouldBe "Noncanonical UUID in users.id"

        withRestoredSnapshot(archive(), ledger, dir) { staged ->
            DriverManager.getConnection("jdbc:sqlite:$staged").use { db ->
                db.createStatement().use { st ->
                    st.executeUpdate(insert)
                    st.executeQuery("SELECT id, id = '$target' COLLATE NOCASE FROM users").use { rows ->
                        rows.next() shouldBe true
                        rows.getString(1) shouldBe target
                        rows.getBoolean(2) shouldBe false
                    }
                }
            }
            shouldThrow<IllegalStateException> { replaceStoppedDatabase(original, staged, ledger) }
                .message shouldBe "Noncanonical UUID in users.id"
        }
        originals.forEach { (path, bytes) -> Files.readAllBytes(path).contentEquals(bytes) shouldBe true }
    }

    @Test
    fun `an appended file is not part of a SQLite snapshot even when integrity check passes`() {
        val db = dir.resolve("current.db")
        val originals = stoppedFiles()
        Files.writeString(ledger, "[]")
        val archive = archive()
        val combined = dir.resolve("combined.db.gz")
        val first = Files.readAllBytes(archive)
        Files.write(combined, first + first)
        shouldThrow<IllegalStateException> { restoreStoppedDatabase(combined, ledger, db) }
            .message shouldBe "Unexpected SQLite file length"
        for (extra in listOf(1, 4096)) {
            withRestoredSnapshot(archive, ledger, dir) { candidate ->
                Files.write(candidate, ByteArray(extra), java.nio.file.StandardOpenOption.APPEND)
                DriverManager.getConnection("jdbc:sqlite:$candidate").use { conn ->
                    conn.createStatement().use { statement ->
                        statement.executeQuery("PRAGMA integrity_check").use { rows ->
                            rows.next() shouldBe true
                            rows.getString(1) shouldBe "ok"
                        }
                    }
                }
                shouldThrow<IllegalStateException> { replaceStoppedDatabase(db, candidate, ledger) }
                    .message shouldBe "Unexpected SQLite file length"
            }
        }
        originals.forEach { (path, bytes) -> Files.readAllBytes(path).contentEquals(bytes) shouldBe true }
    }

    @Test
    fun `incomplete archives and a missing deletion file never produce a replacement`() {
        val valid = archive()
        shouldThrow<java.nio.file.NoSuchFileException> { withRestoredSnapshot(valid, ledger, dir) { error("unexpected") } }
        Files.writeString(ledger, "[]")
        val truncated = Files.write(dir.resolve("truncated.db.gz"), Files.readAllBytes(valid).dropLast(8).toByteArray())
        shouldThrow<java.io.EOFException> { withRestoredSnapshot(truncated, ledger, dir) { error("unexpected") } }
        val empty = archive(withShop = false)
        shouldThrow<IllegalStateException> { withRestoredSnapshot(empty, ledger, dir) { error("unexpected") } }
            .message shouldBe "No shops in snapshot"
        val missing = archive(extra = listOf("DROP TABLE api_tokens"))
        shouldThrow<IllegalStateException> { withRestoredSnapshot(missing, ledger, dir) { error("unexpected") } }
            .message shouldBe "Missing or changed schema object: table api_tokens"
        val orphan = archive(extra = listOf(
            "PRAGMA foreign_keys = OFF",
            "INSERT INTO meal_record_shops VALUES ('$target','$shop',0)",
        ))
        shouldThrow<IllegalStateException> { withRestoredSnapshot(orphan, ledger, dir) { error("unexpected") } }
            .message shouldBe "Foreign key check failed"
        Files.list(dir).use { entries -> entries.noneMatch { Files.isDirectory(it) } } shouldBe true
    }

    @Test
    fun `install-new populates an empty volume and refuses existing databases or sidecars`() {
        Files.writeString(ledger, """[{"type":"account","userId":"$target","deletedAt":"2026-01-01T00:00:00Z"}]""")
        val backup = archive(extra = listOf("INSERT INTO users(id,email) VALUES ('$target','test@example.com')"))

        shouldThrow<IllegalStateException> {
            main(arrayOf("install-new", backup.toString(), ledger.toString(), dir.resolve("missing-dir/noodle_map.db").toString()))
        }.message shouldBe "Database directory does not exist"

        val freshDir = Files.createDirectory(dir.resolve("volume"))
        val destination = freshDir.resolve("noodle_map.db")

        for (suffix in listOf("-wal", "-shm", "-journal")) {
            val sidecar = freshDir.resolve("noodle_map.db$suffix")
            Files.writeString(sidecar, "stale")
            shouldThrow<IllegalStateException> {
                main(arrayOf("install-new", backup.toString(), ledger.toString(), destination.toString()))
            }.message shouldBe "Expected a standalone database without SQLite sidecars"
            Files.notExists(destination) shouldBe true
            Files.delete(sidecar)
        }

        main(arrayOf("install-new", backup.toString(), ledger.toString(), destination.toString()))
        DriverManager.getConnection("jdbc:sqlite:$destination").use { db ->
            db.createStatement().use { st ->
                st.executeQuery("SELECT id FROM shops").use { it.getString(1) shouldBe shop }
                st.executeQuery("SELECT 1 FROM users").use { it.next() shouldBe false }
            }
        }
        destination.sqliteSidecars().all { Files.notExists(it) } shouldBe true

        val installedBytes = Files.readAllBytes(destination)
        shouldThrow<IllegalStateException> {
            main(arrayOf("install-new", archive().toString(), ledger.toString(), destination.toString()))
        }.message shouldBe "Database already exists; use replace-stopped instead"
        Files.readAllBytes(destination).contentEquals(installedBytes) shouldBe true
    }
}
