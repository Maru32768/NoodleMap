package dev.marulabs.noodlemap.common

import dev.marulabs.noodlemap.db.UuidAdapter
import dev.marulabs.noodlemap.withTestDb
import io.kotest.assertions.throwables.shouldThrow
import io.kotest.matchers.shouldBe
import java.util.UUID
import kotlin.random.Random
import org.junit.jupiter.api.Test

class UuidTest {
    @Test
    fun `every decoded database key round trips to the same text`() {
        val random = Random(9)
        repeat(256) {
            val key = UUID(random.nextLong(), random.nextLong()).toString()
            UuidAdapter.encode(UuidAdapter.decode(key)) shouldBe key
            if (key.uppercase() != key) {
                shouldThrow<IllegalStateException> { UuidAdapter.decode(key.uppercase()) }
            }
            shouldThrow<IllegalStateException> { UuidAdapter.decode(key.drop(1)) }
        }
        for (key in listOf("1-2-3-4-5", "invalid", "private-data", "")) {
            shouldThrow<IllegalStateException> { UuidAdapter.decode(key) }.message shouldBe "Invalid stored UUID"
        }
    }

    @Test
    fun `a binary account key is never returned as its text equivalent for sign-in`() = withTestDb { t ->
        val id = t.seedUser("real@example.test", "real-subject")
        t.dataSource.connection.use { connection ->
            connection.prepareStatement("INSERT INTO users(id, email, google_sub) VALUES (?, 'other@example.test', 'other-subject')").use {
                it.setBytes(1, id.toString().toByteArray())
                it.executeUpdate() shouldBe 1
            }
        }
        t.db.usersQueries.findUserByGoogleSub("other-subject").executeAsOneOrNull() shouldBe null
        t.db.usersQueries.findUserByGoogleSub("real-subject").executeAsOne().id shouldBe id
    }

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
