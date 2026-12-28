package dev.marulabs.noodlemap.auth

import dev.marulabs.noodlemap.ADMIN_EMAIL
import dev.marulabs.noodlemap.ADMIN_SUB
import dev.marulabs.noodlemap.TestDb
import dev.marulabs.noodlemap.body
import dev.marulabs.noodlemap.captureServerLogs
import dev.marulabs.noodlemap.common.SessionTime
import dev.marulabs.noodlemap.errors.ErrorBody
import dev.marulabs.noodlemap.errors.ErrorType
import dev.marulabs.noodlemap.generated.models.AuthResponse
import dev.marulabs.noodlemap.generated.models.User
import dev.marulabs.noodlemap.postJson
import dev.marulabs.noodlemap.session
import dev.marulabs.noodlemap.testApp
import dev.marulabs.noodlemap.withTestDb
import io.kotest.matchers.collections.shouldBeEmpty
import io.kotest.matchers.shouldBe
import io.kotest.matchers.shouldNotBe
import io.kotest.matchers.comparables.shouldBeGreaterThan
import io.kotest.matchers.string.shouldContain
import io.kotest.matchers.string.shouldNotContain
import io.ktor.client.request.get
import io.ktor.client.request.post
import io.ktor.client.statement.HttpResponse
import io.ktor.http.Cookie
import io.ktor.http.HttpStatusCode
import io.ktor.http.parseServerSetCookieHeader
import java.net.Proxy
import java.net.ProxySelector
import java.net.SocketAddress
import java.net.URI
import java.time.Duration
import java.time.Instant
import java.util.Base64
import java.util.Collections
import org.junit.jupiter.api.Test

class AuthApiTest {

    @Test
    fun `a single existing owner is pinned once and explicit configuration retires the pin`() = withTestDb { t ->
        val legacy = t.config.copy(adminGoogleSub = null)
        t.seedUser("Admin@Example.COM", "original")
        resolveAdminSubject(t.db, legacy) shouldBe "original"
        t.dataSource.connection.use { c ->
            c.createStatement().use { it.executeUpdate("UPDATE users SET email = 'changed@example.com'") }
        }
        t.seedUser(ADMIN_EMAIL, "new-owner")
        resolveAdminSubject(t.db, legacy) shouldBe "original"
        resolveAdminSubject(t.db, t.config) shouldBe ADMIN_SUB
        resolveAdminSubject(t.db, legacy) shouldBe null
    }

    @Test
    fun `a missing owner never enrolls on a later restart`() = withTestDb { t ->
        val legacy = t.config.copy(adminGoogleSub = null)
        resolveAdminSubject(t.db, legacy) shouldBe null
        t.seedUser(ADMIN_EMAIL)
        resolveAdminSubject(t.db, legacy) shouldBe null
    }

    @Test
    fun `ambiguous existing owners leave admin access disabled`() = withTestDb { t ->
        val legacy = t.config.copy(adminGoogleSub = null)
        t.seedUser(ADMIN_EMAIL)
        t.seedUser("ADMIN@example.com")
        resolveAdminSubject(t.db, legacy) shouldBe null
    }

    @Test
    fun `matching email alone never grants admin rights`() = testApp { t ->
        val id = t.seedUser(ADMIN_EMAIL)
        val cookie = t.seedSession(id)
        client.get("/api/v1/auth/me") { session(cookie) }.body<User>().isAdmin shouldBe false
        client.get("/api/v1/auth/api-tokens") { session(cookie) }.status shouldBe HttpStatusCode.Forbidden
    }

    private fun HttpResponse.sessionCookies(): List<Cookie> =
        headers.getAll("Set-Cookie").orEmpty().map(::parseServerSetCookieHeader).filter { it.name == SessionService.COOKIE }

    private fun TestDb.expiresAt(token: String): String? = dataSource.connection.use { c ->
        c.prepareStatement("SELECT expires_at FROM sessions WHERE token_hash = ?").use { st ->
            st.setString(1, SessionTokens.hash(token))
            st.executeQuery().use { if (it.next()) it.getString(1) else null }
        }
    }

    @Test
    fun `me identifies the admin by the configured subject despite a different email`() = testApp { t ->
        val adminId = t.seedUser("changed@example.com", ADMIN_SUB)
        val userId = t.seedUser("someone@example.com")

        client.get("/api/v1/auth/me") { session(t.seedSession(adminId)) }.body<User>() shouldBe
            User(id = adminId.toString(), email = "changed@example.com", isAdmin = true)
        client.get("/api/v1/auth/me") { session(t.seedSession(userId)) }.body<User>() shouldBe
            User(id = userId.toString(), email = "someone@example.com", isAdmin = false)
    }

    @Test
    fun `no admin exists without a configured or migrated subject`() = testApp(adminEmail = "") { t ->
        client.get("/api/v1/auth/me") { session(t.seedSession(t.seedUser(ADMIN_EMAIL))) }.body<User>().isAdmin shouldBe false
        client.get("/api/v1/auth/me") { session(t.seedSession(t.seedUser("legacy@example.com", null))) }.body<User>().isAdmin shouldBe false
    }

    @Test
    fun `expired or unknown sessions are unauthenticated`() = testApp { t ->
        val expired = t.seedSession(t.seedUser("old@example.com"), expiresAt = Instant.now().minusSeconds(1))

        for (token in listOf(expired, SessionTokens.newToken())) {
            val res = client.get("/api/v1/auth/me") { session(token) }
            res.status shouldBe HttpStatusCode.Unauthorized
            res.body<ErrorBody>().type shouldBe ErrorType.AUTHENTICATION_REQUIRED
        }
    }

    @Test
    fun `a stale session slides its expiry and reissues the cookie`() = testApp { t ->
        val stale = Instant.now().plus(SessionService.TTL).minus(SessionService.REFRESH).minus(Duration.ofHours(1))
        val token = t.seedSession(t.seedUser("u@example.com"), expiresAt = stale)

        val res = client.get("/api/v1/auth/me") { session(token) }

        res.status shouldBe HttpStatusCode.OK
        val cookie = res.sessionCookies().single()
        cookie.value shouldBe token
        cookie.maxAge shouldBe SessionService.TTL.seconds.toInt()
        t.expiresAt(token)!! shouldBeGreaterThan SessionTime.format(Instant.now().plus(SessionService.TTL).minus(Duration.ofMinutes(1)))
    }

    @Test
    fun `a fresh session is not rewritten`() = testApp { t ->
        val token = t.seedSession(t.seedUser("u@example.com"))
        val before = t.expiresAt(token)

        val res = client.get("/api/v1/auth/me") { session(token) }

        res.status shouldBe HttpStatusCode.OK
        res.sessionCookies().shouldBeEmpty()
        t.expiresAt(token) shouldBe before
    }

    @Test
    fun `logout deletes the session and clears the cookie`() = testApp { t ->
        val token = t.userToken()
        val other = t.userToken()

        val res = client.post("/api/v1/auth/logout") { session(token) }

        res.status shouldBe HttpStatusCode.OK
        res.sessionCookies().single().let {
            it.value shouldBe ""
            it.maxAge shouldBe 0
        }
        t.expiresAt(token) shouldBe null
        client.get("/api/v1/auth/me") { session(token) }.status shouldBe HttpStatusCode.Unauthorized
        client.get("/api/v1/auth/me") { session(other) }.status shouldBe HttpStatusCode.OK
    }

    @Test
    fun `session cookie is HttpOnly, SameSite=Lax, Path=slash and not Secure by default`() = testApp { t ->
        val cookie = client.post("/api/v1/auth/logout") { session(t.userToken()) }.sessionCookies().single()

        cookie.httpOnly shouldBe true
        cookie.path shouldBe "/"
        cookie.extensions["SameSite"] shouldBe "Lax"
        cookie.secure shouldBe false
    }

    @Test
    fun `session cookie is Secure when configured`() = testApp(cookieSecure = true) { t ->
        client.post("/api/v1/auth/logout") { session(t.userToken()) }.sessionCookies().single().secure shouldBe true
    }

    @Test
    fun `google sign-in rejects bad credentials without a network call`() = testApp { t ->
        val wrongAudience = jwt("""{"iss":"https://accounts.google.com","aud":"someone-else","sub":"1","email":"a@b.c","email_verified":true,"iat":${now()},"exp":${now() + 3600}}""")

        val urls = recordingOutboundConnections {
            for (credential in listOf("garbage", wrongAudience)) {
                val res = client.postJson("/api/v1/auth/google", """{"credential":"$credential"}""")
                res.status shouldBe HttpStatusCode.BadRequest
                res.body<ErrorBody>() shouldBe ErrorBody(ErrorType.GOOGLE_AUTH_FAILED, "failed to authenticate with Google")
            }
        }

        urls.shouldBeEmpty()
        t.sessionCount() shouldBe 0
    }

    @Test
    fun `a sign-in decoder failure keeps private claims out of server logs`() {
        val credential = jwt("""{"iat":"private-marker"}""")
        val logs = captureServerLogs(GoogleVerifier::class.java) {
            testApp { t ->
                val urls = recordingOutboundConnections {
                    val res = client.postJson("/api/v1/auth/google", """{"credential":"$credential"}""")
                    res.status shouldBe HttpStatusCode.BadRequest
                    res.body<ErrorBody>().type shouldBe ErrorType.GOOGLE_AUTH_FAILED
                }
                urls.shouldBeEmpty()
                t.sessionCount() shouldBe 0
            }
        }
        logs shouldContain "google id token verification error"
        logs shouldNotContain "key iat"
        logs shouldNotContain "private-marker"
        logs shouldNotContain credential
    }

    @Test
    fun `google sign-in stores nothing about an account that is not the administrator`() =
        testApp(verifyGoogleCredential = credentialIsSubject) { t ->
            val stranger = client.postJson("/api/v1/auth/google", """{"credential":"someone-else"}""")
            stranger.status shouldBe HttpStatusCode.Forbidden
            stranger.body<ErrorBody>().type shouldBe ErrorType.PERMISSION_DENIED
            stranger.sessionCookies().shouldBeEmpty()
            t.userCount() shouldBe 0
            t.sessionCount() shouldBe 0

            val admin = client.postJson("/api/v1/auth/google", """{"credential":"$ADMIN_SUB"}""")
            admin.status shouldBe HttpStatusCode.OK
            admin.body<AuthResponse>().user.isAdmin shouldBe true
            t.userCount() shouldBe 1
            t.sessionCount() shouldBe 1
        }

    @Test
    fun `google sign-in accepts only the first account while no administrator is bound`() =
        testApp(adminEmail = "", verifyGoogleCredential = credentialIsSubject) { t ->
            val first = client.postJson("/api/v1/auth/google", """{"credential":"first-account"}""")
            first.status shouldBe HttpStatusCode.OK
            first.body<AuthResponse>().user.isAdmin shouldBe false

            client.postJson("/api/v1/auth/google", """{"credential":"second-account"}""").status shouldBe HttpStatusCode.Forbidden
            client.postJson("/api/v1/auth/google", """{"credential":"first-account"}""").status shouldBe HttpStatusCode.OK
            t.userCount() shouldBe 1
        }

    @Test
    fun `google sign-in with a malformed body is an invalid request`() = testApp {
        for (body in listOf("""{}""", """{"credential":1""")) {
            val res = client.postJson("/api/v1/auth/google", body)
            res.status shouldBe HttpStatusCode.BadRequest
            res.body<ErrorBody>().type shouldBe ErrorType.INVALID_REQUEST
        }
    }

    @Test
    fun `deleteExpired removes only expired sessions`() = withTestDb { t ->
        val user = t.seedUser("u@example.com")
        t.seedSession(user, expiresAt = Instant.now().minusSeconds(60))
        t.seedSession(user, expiresAt = Instant.now().minusSeconds(1))
        val live = t.seedSession(user)

        t.sessions.deleteExpired()

        t.sessionCount() shouldBe 1
        t.expiresAt(live) shouldNotBe null
    }

    private val credentialIsSubject = { credential: String -> GoogleUser(sub = credential, email = "$credential@example.com") }

    private fun now() = Instant.now().epochSecond

    private fun jwt(payload: String): String {
        val enc = Base64.getUrlEncoder().withoutPadding()
        return listOf("""{"alg":"RS256","typ":"JWT"}""", payload, "sig").joinToString(".") { enc.encodeToString(it.toByteArray()) }
    }

    /** Records every URL the JVM's default HTTP stack (used by Google's NetHttpTransport) tries to open. */
    private suspend fun recordingOutboundConnections(block: suspend () -> Unit): List<URI> {
        val urls = Collections.synchronizedList(mutableListOf<URI>())
        val original = ProxySelector.getDefault()
        ProxySelector.setDefault(object : ProxySelector() {
            override fun select(uri: URI): List<Proxy> = urls.add(uri).let { listOf(Proxy.NO_PROXY) }
            override fun connectFailed(uri: URI, sa: SocketAddress, ioe: java.io.IOException) = Unit
        })
        try {
            block()
        } finally {
            ProxySelector.setDefault(original)
        }
        return urls.toList()
    }
}
