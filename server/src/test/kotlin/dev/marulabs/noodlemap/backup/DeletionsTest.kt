package dev.marulabs.noodlemap.backup

import dev.marulabs.noodlemap.withTestDb
import io.kotest.assertions.throwables.shouldThrow
import io.kotest.matchers.shouldBe
import io.kotest.matchers.string.shouldNotContain
import java.nio.channels.FileChannel
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardOpenOption.CREATE
import java.nio.file.StandardOpenOption.WRITE
import java.sql.Connection
import java.util.UUID
import kotlinx.serialization.json.Json
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.io.TempDir

class DeletionsTest {
    private val instant = "2026-12-25T09:00:00Z"
    private val meal = "aaaaaaaa-1111-4222-8333-444455556666"
    private val photo = "bbbbbbbb-1111-4222-8333-444455556666"
    private val shop = "cccccccc-1111-4222-8333-444455556666"

    private fun Connection.values(query: String) = createStatement().use { st ->
        st.executeQuery(query).use { rows -> buildList { while (rows.next()) add(rows.getString(1)) } }
    }

    @Test
    fun `the private ledger keeps only typed deletion details and normalizes UTC and UUIDs`(@TempDir dir: Path) {
        val ledger = Files.writeString(dir.resolve("private.json"), "[]")
        val event = """{"type":"photo","deletedAt":"2026-12-25T18:00:00+09:00","imageId":"${photo.uppercase()}","mealRecordId":"$meal","shopIds":["$shop"]}"""
        recordDeletion(ledger, event)
        recordDeletion(ledger, event)
        val record = Deletion.Meal(instant, meal, listOf(photo), listOf(shop))
        recordDeletion(ledger, Json.encodeToString<Deletion>(record))
        readDeletions(ledger) shouldBe listOf(Deletion.Photo(instant, photo, meal, listOf(shop)), record)

        val before = Files.readString(ledger)
        for (bad in listOf(
            event.replace("photo", "unknown"), event.replace("12-25", "02-30"),
            event.replace(meal, "a-b-c-d-e"), event.replace(shop, "invalid"),
            event.replace("{", """{"email":"extra@example.com","""),
        )) {
            shouldThrow<IllegalArgumentException> { recordDeletion(ledger, bad) }
                .message shouldNotContain "extra@example.com"
            Files.readString(ledger) shouldBe before
        }
    }

    @Test
    fun `contradictory photo owners are rejected before changing the private ledger`(@TempDir dir: Path) {
        val ledger = dir.resolve("deletions.json")
        val other = "dddddddd-1111-4222-8333-444455556666"
        fun photoAt(owner: String) = Json.encodeToString<Deletion>(
            Deletion.Photo(instant, photo.uppercase(), owner, emptyList()),
        )
        fun mealAt(owner: String) = Json.encodeToString<Deletion>(
            Deletion.Meal(instant, owner, listOf(photo), listOf(shop)),
        )

        for (first in listOf(photoAt(meal), mealAt(meal))) {
            Files.writeString(ledger, "[]")
            recordDeletion(ledger, first)
            val before = Files.readAllBytes(ledger)
            for (next in listOf(photoAt(other), mealAt(other))) {
                shouldThrow<IllegalStateException> { recordDeletion(ledger, next) }
                Files.readAllBytes(ledger).contentEquals(before) shouldBe true
                Files.writeString(ledger, "[$first,$next]")
                shouldThrow<IllegalStateException> { readDeletions(ledger) }
                Files.write(ledger, before)
            }
            recordDeletion(ledger, mealAt(meal))
            recordDeletion(ledger, photoAt(meal.uppercase()))
            readDeletions(ledger).size shouldBe 2
        }
    }

    @Test
    fun `multiple values for one deletion field are never resolved by input order`(@TempDir dir: Path) {
        val ledger = dir.resolve("deletions.json")
        for (key in listOf("userId", """user\u0049d""")) {
            val ambiguous = """{"type":"account","deletedAt":"$instant","userId":"$shop","$key":"$meal"}"""
            Files.writeString(ledger, "[]")
            shouldThrow<IllegalArgumentException> { recordDeletion(ledger, ambiguous) }.message shouldNotContain shop
            Files.readString(ledger) shouldBe "[]"
            Files.writeString(ledger, "[$ambiguous]")
            shouldThrow<IllegalArgumentException> { readDeletions(ledger) }.message shouldNotContain meal
        }
        Files.writeString(ledger, "[]")
        for (id in listOf(shop, meal)) recordDeletion(ledger, Json.encodeToString<Deletion>(Deletion.Account(instant, id)))
        readDeletions(ledger).size shouldBe 2
    }

    @Test
    fun `retries with reordered or repeated IDs keep the original deletion record`(@TempDir dir: Path) {
        val ledger = Files.writeString(dir.resolve("private.json"), "[]")
        val shops = listOf(shop, shop.replace("cccccccc", "dddddddd"))
        val images = listOf(photo, photo.replace("bbbbbbbb", "eeeeeeee"))
        val mealEvent = Deletion.Meal(instant, meal, images, shops)
        val photoEvent = Deletion.Photo(instant, photo, meal, shops)
        fun append(event: Deletion) = recordDeletion(ledger, Json.encodeToString(event))
        append(mealEvent)
        append(photoEvent)
        val original = Files.readAllBytes(ledger)
        fun variants(ids: List<String>) = listOf(ids, ids.reversed(), ids + ids.first().uppercase())
        for (shopIds in variants(shops)) {
            for (imageIds in variants(images)) {
                append(mealEvent.copy(imageIds = imageIds, shopIds = shopIds))
            }
            append(photoEvent.copy(shopIds = shopIds))
        }
        Files.readAllBytes(ledger).contentEquals(original) shouldBe true
        append(mealEvent.copy(deletedAt = "2026-12-25T09:00:00.000000001Z"))
        readDeletions(ledger).size shouldBe 3
    }

    @Test
    fun `a deletion must still be readable after conversion to UTC`(@TempDir dir: Path) {
        val ledger = Files.writeString(dir.resolve("private.json"), "[]")
        fun add(time: String) = recordDeletion(ledger, Json.encodeToString<Deletion>(Deletion.Account(time, shop)))
        for (sameInstant in listOf(instant, "2026-12-26T03:00:00+18:00", "2026-12-24T15:00:00-18:00")) {
            add(sameInstant)
            readDeletions(ledger) shouldBe listOf(Deletion.Account(instant, shop))
        }
        val original = Files.readAllBytes(ledger)
        for (overflow in listOf("+999999999-12-31T23:59:59-01:00", "-999999999-01-01T00:00:00+01:00")) {
            shouldThrow<IllegalArgumentException> { add(overflow) }.message shouldNotContain overflow
            Files.readAllBytes(ledger).contentEquals(original) shouldBe true
        }
        add("2026-12-25T09:00:00.000000001Z")
        readDeletions(ledger).size shouldBe 2
    }

    @Test
    fun `a second writer cannot replace the deletion file while it is in use`(@TempDir dir: Path) {
        val ledger = Files.writeString(dir.resolve("private.json"), "[]")
        val event = Json.encodeToString<Deletion>(Deletion.Account(instant, shop))
        FileChannel.open(dir.resolve("private.json.lock"), CREATE, WRITE).use { channel ->
            channel.lock().use {
                shouldThrow<IllegalStateException> { recordDeletion(ledger, event) }
                Files.readString(ledger) shouldBe "[]"
            }
        }
        recordDeletion(ledger, event)
        readDeletions(ledger).size shouldBe 1
    }

    @Test
    fun `replay removes credentials and retires only the recorded account binding`() = withTestDb { t ->
        val removed = t.seedUser("removed@example.com", "old-sub")
        val other = t.seedUser("other@example.com", "other-sub")
        t.seedSession(removed)
        t.seedSession(other)
        t.dataSource.connection.use { db ->
            db.createStatement().use { st ->
                st.executeUpdate("INSERT INTO legacy_admin VALUES (1, 'removed@example.com', 'old-sub')")
                for (user in listOf(removed, other)) {
                    st.executeUpdate(
                        "INSERT INTO api_tokens(id,user_id,name,token_hash,token_prefix,expires_at) " +
                            "VALUES ('${UUID.randomUUID()}', '$user', 'test', '$user', 'nm_test', '2030-01-01 00:00:00')",
                    )
                }
            }
            val event = Deletion.Account(instant, removed.toString())
            db.replayDeletions(listOf(event, event))
            db.values("SELECT id FROM users") shouldBe listOf(other.toString())
            db.values("SELECT user_id FROM sessions") shouldBe listOf(other.toString())
            db.values("SELECT user_id FROM api_tokens") shouldBe listOf(other.toString())
            db.values("SELECT id FROM legacy_admin WHERE email IS NULL AND google_sub IS NULL") shouldBe listOf("1")
            val replacement = t.seedUser("removed@example.com", "old-sub")
            db.createStatement().use { it.executeUpdate("UPDATE legacy_admin SET email='removed@example.com', google_sub='old-sub'") }
            db.replayDeletions(listOf(event))
            db.values("SELECT id FROM users WHERE google_sub='old-sub'") shouldBe listOf(replacement.toString())
            db.values("SELECT google_sub FROM legacy_admin") shouldBe listOf("old-sub")
        }
    }

    @Test
    fun `photo and meal replay is idempotent across shared shops, duplicate events and timestamp boundaries`() = withTestDb { t ->
        val keptMeal = UUID.randomUUID().toString()
        val keptPhoto = UUID.randomUUID().toString()
        val removedPhoto = UUID.randomUUID().toString()
        t.dataSource.connection.use { db ->
            db.createStatement().use { st ->
                st.executeUpdate("INSERT INTO shops(id,name,lat,lng,address) VALUES ('$shop','shop',35,139,'Tokyo')")
                for (id in listOf(meal, keptMeal)) {
                    st.executeUpdate("INSERT INTO meal_records(id) VALUES ('$id')")
                    st.executeUpdate("INSERT INTO meal_record_shops VALUES ('$id','$shop',0)")
                    st.executeUpdate("INSERT INTO meal_record_menu_items(id,meal_record_id,name,is_limited,sort_order) VALUES ('$id','$id','item',0,0)")
                }
                st.executeUpdate("INSERT INTO shop_representative_meal_records VALUES ('$shop','$meal')")
                for ((image, parent) in listOf(photo.uppercase() to keptMeal, keptPhoto to keptMeal, removedPhoto to meal)) {
                    st.executeUpdate(
                        "INSERT INTO meal_record_images(id,meal_record_id,storage_key,width,height,sort_order) " +
                            "VALUES ('$image','$parent','key',1,1,0)",
                    )
                }
            }
            val events = listOf(
                Deletion.Meal("2026-12-25T09:00:00.001Z", meal, emptyList(), listOf(shop)),
                Deletion.Photo(instant, photo, keptMeal, listOf(shop)),
                Deletion.Photo("2026-12-25T08:59:59.999Z", photo, keptMeal, listOf(shop)),
            )
            db.replayDeletions(events)
            db.replayDeletions(events.reversed())
            db.values("SELECT id FROM meal_records") shouldBe listOf(keptMeal)
            db.values("SELECT id FROM meal_record_images") shouldBe listOf(keptPhoto)
            db.values("SELECT meal_record_id FROM meal_record_menu_items") shouldBe listOf(keptMeal)
            db.values("SELECT meal_record_id FROM meal_record_shops") shouldBe listOf(keptMeal)
            db.values("SELECT id FROM shops") shouldBe listOf(shop)
            db.values("SELECT shop_id FROM shop_representative_meal_records") shouldBe emptyList()
        }
    }

    @Test
    fun `all subsets of overlapping deletions leave exactly the unrelated rows on every retry`() = withTestDb { t ->
        val user = UUID.randomUUID().toString()
        val other = t.seedUser("kept@example.com").toString()
        val second = UUID.randomUUID().toString()
        val shared = UUID.randomUUID().toString()
        val images = mapOf(
            photo to meal, UUID.randomUUID().toString() to meal,
            shared to second, UUID.randomUUID().toString() to second,
        )
        val events = listOf(
            Deletion.Account(instant, user),
            Deletion.Meal(instant, meal, listOf(photo), listOf(shop)),
            Deletion.Meal(instant, second, listOf(shared), listOf(shop)),
        ) + images.map { (image, parent) -> Deletion.Photo(instant, image, parent, listOf(shop)) }

        t.dataSource.connection.use { db ->
            db.createStatement().use { st ->
                st.executeUpdate("INSERT INTO shops(id,name,lat,lng,address) VALUES ('$shop','shop',35,139,'Tokyo')")
                for (mask in 0 until (1 shl events.size)) {
                    st.executeUpdate("INSERT OR IGNORE INTO users(id,email) VALUES ('$user','removed@example.com')")
                    for (id in listOf(meal, second)) {
                        st.executeUpdate("INSERT OR IGNORE INTO meal_records(id) VALUES ('$id')")
                        st.executeUpdate("INSERT OR IGNORE INTO meal_record_shops VALUES ('$id','$shop',0)")
                    }
                    st.executeUpdate("INSERT OR IGNORE INTO shop_representative_meal_records VALUES ('$shop','$meal')")
                    for ((image, parent) in images) {
                        st.executeUpdate(
                            "INSERT OR IGNORE INTO meal_record_images(id,meal_record_id,storage_key,width,height,sort_order) " +
                                "VALUES ('$image','$parent','meal-records/$parent/$image.jpg',1,1,0)",
                        )
                    }

                    val selected = events.filterIndexed { index, _ -> mask and (1 shl index) != 0 }
                    val keptUsers = if (events[0] in selected) setOf(other) else setOf(user, other)
                    val keptMeals = setOfNotNull(
                        meal.takeUnless { events[1] in selected },
                        second.takeUnless { events[2] in selected },
                    )
                    val keptImages = images.filter { (image, parent) ->
                        parent in keptMeals && Deletion.Photo(instant, image, parent, listOf(shop)) !in selected
                    }.keys
                    for (order in listOf(selected, selected.reversed() + selected)) {
                        db.replayDeletions(order)
                        db.values("SELECT id FROM users").toSet() shouldBe keptUsers
                        db.values("SELECT id FROM meal_records").toSet() shouldBe keptMeals
                        db.values("SELECT meal_record_id FROM meal_record_shops").toSet() shouldBe keptMeals
                        db.values("SELECT meal_record_id FROM shop_representative_meal_records").toSet() shouldBe keptMeals.intersect(setOf(meal))
                        db.values("SELECT id FROM meal_record_images").toSet() shouldBe keptImages
                        db.values("SELECT id FROM shops") shouldBe listOf(shop)
                    }
                }
            }
        }
    }

    @Test
    fun `an existing meal at the same shop cannot claim a photo from another meal during replay`() = withTestDb { t ->
        val user = t.seedUser("removed@example.com")
        t.seedSession(user)
        val otherMeal = UUID.randomUUID().toString()
        val firstPhoto = UUID.randomUUID().toString()
        val earlier = listOf(
            Deletion.Account(instant, user.toString()),
            Deletion.Photo(instant, firstPhoto, otherMeal, listOf(shop)),
        )
        t.dataSource.connection.use { db ->
            db.createStatement().use { st ->
                st.executeUpdate("INSERT INTO shops(id,name,lat,lng,address) VALUES ('$shop','shop',35,139,'Tokyo')")
                for ((parent, image) in listOf(meal to photo, otherMeal to firstPhoto)) {
                    st.executeUpdate("INSERT INTO meal_records(id) VALUES ('$parent')")
                    st.executeUpdate("INSERT INTO meal_record_shops VALUES ('$parent','$shop',0)")
                    st.executeUpdate(
                        "INSERT INTO meal_record_images(id,meal_record_id,storage_key,width,height,sort_order) " +
                            "VALUES ('$image','$parent','meal-records/$parent/$image.jpg',1,1,0)",
                    )
                }
            }
            for (wrong in listOf(
                Deletion.Photo(instant, photo, otherMeal, listOf(shop)),
                Deletion.Meal(instant, otherMeal, listOf(photo), listOf(shop)),
            )) {
                shouldThrow<IllegalStateException> { db.replayDeletions(earlier + wrong) }
                    .message shouldBe "Photo does not belong to the recorded meal"
                db.autoCommit shouldBe true
                db.values("SELECT id FROM users") shouldBe listOf(user.toString())
                db.values("SELECT user_id FROM sessions") shouldBe listOf(user.toString())
                db.values("SELECT id FROM meal_records").toSet() shouldBe setOf(meal, otherMeal)
                db.values("SELECT id || ':' || meal_record_id FROM meal_record_images").toSet() shouldBe
                    setOf("$photo:$meal", "$firstPhoto:$otherMeal")
            }
            db.replayDeletions(earlier + Deletion.Photo(instant, photo, meal, listOf(shop)))
            db.values("SELECT id FROM meal_record_images") shouldBe emptyList()
            db.values("SELECT id FROM users") shouldBe emptyList()
            db.values("SELECT id FROM meal_records").toSet() shouldBe setOf(meal, otherMeal)
        }
    }

    @Test
    fun `a mismatched photo or ambiguous UUID rolls the entire replay back`() = withTestDb { t ->
        val user = t.seedUser("test@example.com")
        val account = Deletion.Account(instant, user.toString())
        t.dataSource.connection.use { db ->
            db.createStatement().use { st ->
                st.executeUpdate("INSERT INTO meal_records(id) VALUES ('$meal')")
                st.executeUpdate("INSERT INTO meal_record_images(id,meal_record_id,storage_key,width,height,sort_order) VALUES ('$photo','$meal','key',1,1,0)")
            }
            val wrong = Deletion.Photo(instant, photo, UUID.randomUUID().toString(), emptyList())
            shouldThrow<IllegalStateException> { db.replayDeletions(listOf(account, wrong)) }
            db.values("SELECT id FROM users") shouldBe listOf(user.toString())
            db.values("SELECT id FROM meal_record_images") shouldBe listOf(photo)
            db.createStatement().use { it.executeUpdate("INSERT INTO meal_records(id) VALUES ('${meal.uppercase()}')") }
            shouldThrow<IllegalStateException> {
                db.replayDeletions(listOf(account, wrong.copy(mealRecordId = meal)))
            }
            shouldThrow<IllegalStateException> {
                db.replayDeletions(listOf(account, Deletion.Meal(instant, meal, emptyList(), emptyList())))
            }
            db.values("SELECT id FROM users") shouldBe listOf(user.toString())
            db.values("SELECT id FROM meal_records").toSet() shouldBe setOf(meal, meal.uppercase())
        }
    }
}
