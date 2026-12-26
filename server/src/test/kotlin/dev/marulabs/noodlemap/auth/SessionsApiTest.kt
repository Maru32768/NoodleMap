package dev.marulabs.noodlemap.auth

import dev.marulabs.noodlemap.body
import dev.marulabs.noodlemap.errors.ErrorBody
import dev.marulabs.noodlemap.errors.ErrorType
import dev.marulabs.noodlemap.generated.models.AuthSession
import dev.marulabs.noodlemap.generated.models.SessionsResponse
import dev.marulabs.noodlemap.session
import dev.marulabs.noodlemap.testApp
import io.kotest.matchers.collections.shouldContainExactlyInAnyOrder
import io.kotest.matchers.collections.shouldBeEmpty
import io.kotest.matchers.shouldBe
import io.ktor.client.HttpClient
import io.ktor.client.request.delete
import io.ktor.client.request.get
import io.ktor.client.request.post
import io.ktor.client.statement.HttpResponse
import io.ktor.http.HttpStatusCode
import io.ktor.http.parseServerSetCookieHeader
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import java.util.UUID
import org.junit.jupiter.api.Test

class SessionsApiTest {

    private suspend fun HttpClient.sessions(token: String): List<AuthSession> =
        get("/api/v1/auth/sessions") { session(token) }.body<SessionsResponse>().sessions

    private suspend fun HttpClient.revoke(token: String, id: String): HttpResponse =
        delete("/api/v1/auth/sessions/$id") { session(token) }

    private suspend fun HttpClient.isLoggedIn(token: String): Boolean =
        get("/api/v1/auth/me") { session(token) }.status == HttpStatusCode.OK

    @Test
    fun `lists only the caller's live sessions and flags the current one`() = testApp { t ->
        val user = t.seedUser("u@example.com")
        val current = t.seedSession(user)
        t.seedSession(user)
        t.seedSession(user, expiresAt = Instant.now().minusSeconds(1))
        t.userToken()

        val list = client.sessions(current)

        list.size shouldBe 2
        list.map { it.current } shouldContainExactlyInAnyOrder listOf(true, false)
        list.forEach {
            it.userAgent shouldBe "test"
            Instant.parse(it.createdAt)
            Instant.parse(it.lastUsedAt)
        }
    }

    @Test
    fun `a row with an unreadable timestamp is skipped instead of failing the list`() = testApp { t ->
        val user = t.seedUser("u@example.com")
        val current = t.seedSession(user)
        val odd = t.seedSession(user)
        t.dataSource.connection.use { c ->
            c.prepareStatement("UPDATE sessions SET created_at = 'not-a-time' WHERE token_hash = ?").use {
                it.setString(1, SessionTokens.hash(odd))
                it.executeUpdate()
            }
        }

        client.sessions(current).map { it.current } shouldBe listOf(true)
    }

    @Test
    fun `expired ISO and invalid expiries are neither authenticated nor refreshed nor listed`() = testApp { t ->
        val user = t.seedUser("user@example.com")
        val live = t.seedSession(user)
        val token = t.seedSession(user)
        val midnight = "${LocalDate.now(ZoneOffset.UTC)}T00:00:00Z"
        for (expiry in listOf(midnight, "2999-02-29 13:00:00", "unknown")) {
            t.dataSource.connection.use { c ->
                c.prepareStatement("UPDATE sessions SET expires_at = ? WHERE token_hash = ?").use {
                    it.setString(1, expiry)
                    it.setString(2, SessionTokens.hash(token))
                    it.executeUpdate() shouldBe 1
                }
            }
            val res = client.get("/api/v1/auth/me") { session(token) }
            res.status shouldBe HttpStatusCode.Unauthorized
            res.headers["Set-Cookie"] shouldBe null
            client.sessions(live).map { it.current } shouldBe listOf(true)
        }
    }

    @Test
    fun `a session without an addressable storage id cannot authenticate or shadow another session`() = testApp { t ->
        val user = t.seedUser("ids@example.test")
        val current = t.seedSession(user)
        val other = t.seedSession(user, expiresAt = Instant.now().plusSeconds(3600))
        val kept = client.sessions(current).single { it.current }
        for (id in listOf("EDBE8C5A-2B4B-4FC9-82E2-F55555555555", "1-2-3-4-5", "not-a-uuid", kept.id.toByteArray())) {
            t.dataSource.connection.use { c ->
                c.prepareStatement("UPDATE sessions SET id = ? WHERE token_hash = ?").use {
                    it.setObject(1, id)
                    it.setString(2, SessionTokens.hash(other))
                    it.executeUpdate() shouldBe 1
                }
            }
            val result = client.get("/api/v1/auth/me") { session(other) }
            result.status shouldBe HttpStatusCode.Unauthorized
            result.headers["Set-Cookie"] shouldBe null
            client.sessions(current) shouldBe listOf(kept)
        }
    }

    @Test
    fun `sessions with unknown or future creation times cannot authenticate or slide while hidden`() = testApp { t ->
        val user = t.seedUser("times@example.test")
        val current = t.seedSession(user)
        val other = t.seedSession(user)
        val hash = SessionTokens.hash(other)
        val expiry = Instant.now().plusSeconds(3600).toString()
        for (created in listOf("bad", "2026-02-29 09:30:00", Instant.now().plusSeconds(900).toString(), expiry)) {
            t.dataSource.connection.use { c ->
                c.prepareStatement("UPDATE sessions SET created_at = ?, expires_at = ? WHERE token_hash = ?").use {
                    it.setString(1, created)
                    it.setString(2, expiry)
                    it.setString(3, hash)
                    it.executeUpdate() shouldBe 1
                }
            }
            val result = client.get("/api/v1/auth/me") { session(other) }
            result.status shouldBe HttpStatusCode.Unauthorized
            result.headers["Set-Cookie"] shouldBe null
            client.sessions(current).map { it.current } shouldBe listOf(true)
            t.dataSource.connection.use { c ->
                c.prepareStatement("SELECT expires_at FROM sessions WHERE token_hash = ?").use {
                    it.setString(1, hash)
                    it.executeQuery().use { row ->
                        row.next() shouldBe true
                        row.getString(1) shouldBe expiry
                    }
                }
            }
        }
    }

    @Test
    fun `listing requires a session`() = testApp {
        val res = client.get("/api/v1/auth/sessions")
        res.status shouldBe HttpStatusCode.Unauthorized
        res.body<ErrorBody>().type shouldBe ErrorType.AUTHENTICATION_REQUIRED
    }

    @Test
    fun `revokes another session of the caller`() = testApp { t ->
        val user = t.seedUser("u@example.com")
        val current = t.seedSession(user)
        val other = t.seedSession(user)
        val otherId = client.sessions(other).single { it.current }.id

        client.revoke(current, otherId).status shouldBe HttpStatusCode.OK

        client.isLoggedIn(other) shouldBe false
        client.isLoggedIn(current) shouldBe true
        client.sessions(current).map { it.id }.contains(otherId) shouldBe false
    }

    @Test
    fun `cannot revoke another user's session or an unknown id`() = testApp { t ->
        val mine = t.userToken()
        val theirs = t.userToken()
        val theirId = client.sessions(theirs).single().id

        for (id in listOf(theirId, UUID.randomUUID().toString(), "not-a-uuid")) {
            val res = client.revoke(mine, id)
            res.status shouldBe HttpStatusCode.NotFound
            res.body<ErrorBody>().type shouldBe ErrorType.NOT_FOUND
        }
        client.isLoggedIn(theirs) shouldBe true
    }

    @Test
    fun `revoking a stale current session only expires its cookie and keeps the other device signed in`() = testApp { t ->
        val user = t.seedUser("owner@example.com")
        val current = t.seedSession(user, expiresAt = Instant.now().plusSeconds(3600))
        val other = t.seedSession(user)
        val id = client.sessions(other).single { !it.current }.id

        val res = client.revoke(current, id.uppercase())
        res.status shouldBe HttpStatusCode.OK
        val cookies = res.headers.getAll("Set-Cookie").orEmpty().map(::parseServerSetCookieHeader)
            .filter { it.name == SessionService.COOKIE }
        cookies.map { it.maxAge } shouldBe listOf(0)
        cookies.single().value shouldBe ""
        client.isLoggedIn(current) shouldBe false
        client.isLoggedIn(other) shouldBe true
        client.delete("/api/v1/auth/sessions/bad-id").status shouldBe HttpStatusCode.Unauthorized
    }

    @Test
    fun `revoking the current session logs out and clears the cookie`() = testApp { t ->
        val token = t.userToken()
        val id = client.sessions(token).single().id

        val res = client.revoke(token, id)

        res.status shouldBe HttpStatusCode.OK
        res.headers.getAll("Set-Cookie").orEmpty().map(::parseServerSetCookieHeader)
            .single { it.name == SessionService.COOKIE }.maxAge shouldBe 0
        client.isLoggedIn(token) shouldBe false
    }

    @Test
    fun `revoking a non-current session leaves the cookie alone`() = testApp { t ->
        val user = t.seedUser("u@example.com")
        val current = t.seedSession(user)
        val otherId = client.sessions(t.seedSession(user)).single { it.current }.id

        client.revoke(current, otherId).headers.getAll("Set-Cookie").orEmpty().shouldBeEmpty()
    }

    @Test
    fun `revoke-others keeps only the current session and spares other users`() = testApp { t ->
        val user = t.seedUser("u@example.com")
        val current = t.seedSession(user)
        val others = List(2) { t.seedSession(user) }
        val stranger = t.userToken()

        client.post("/api/v1/auth/sessions/revoke-others") { session(current) }.status shouldBe HttpStatusCode.OK

        client.sessions(current).map { it.current } shouldBe listOf(true)
        others.forEach { client.isLoggedIn(it) shouldBe false }
        client.isLoggedIn(stranger) shouldBe true
    }
}
