package dev.marulabs.noodlemap.auth

import com.sun.net.httpserver.HttpServer
import dev.marulabs.noodlemap.addShopRequest
import dev.marulabs.noodlemap.body
import dev.marulabs.noodlemap.common.SessionTime
import dev.marulabs.noodlemap.encode
import dev.marulabs.noodlemap.errors.DomainException
import dev.marulabs.noodlemap.errors.ErrorBody
import dev.marulabs.noodlemap.errors.ErrorType
import dev.marulabs.noodlemap.generated.models.ApiTokensResponse
import dev.marulabs.noodlemap.generated.models.CreateApiTokenRequest
import dev.marulabs.noodlemap.generated.models.CreateApiTokenResponse
import dev.marulabs.noodlemap.generated.models.GeocodeResponse
import dev.marulabs.noodlemap.generated.models.MealRecord
import dev.marulabs.noodlemap.generated.models.MealRecordInput
import dev.marulabs.noodlemap.generated.models.PlaceSuggestionsResponse
import dev.marulabs.noodlemap.generated.models.SetShopRateRequest
import dev.marulabs.noodlemap.generated.models.Shop
import dev.marulabs.noodlemap.generated.models.ShopsResponse
import dev.marulabs.noodlemap.json
import dev.marulabs.noodlemap.session
import dev.marulabs.noodlemap.testApp
import dev.marulabs.noodlemap.toUpdate
import io.kotest.assertions.throwables.shouldThrow
import io.kotest.matchers.nulls.shouldBeNull
import io.kotest.matchers.nulls.shouldNotBeNull
import io.kotest.matchers.shouldBe
import io.kotest.matchers.string.shouldContain
import io.kotest.matchers.string.shouldNotContain
import io.kotest.matchers.string.shouldStartWith
import io.ktor.client.HttpClient
import io.ktor.client.request.HttpRequestBuilder
import io.ktor.client.request.delete
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.request.put
import io.ktor.client.statement.bodyAsText
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.headersOf
import java.net.InetSocketAddress
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import java.util.UUID
import org.junit.jupiter.api.Test

class ApiTokensApiTest {

    @Test
    fun `a changed Google subject removes admin access from existing cookies and bearer tokens`() = testApp { t ->
        val cookie = t.adminToken()
        val token = client.createToken(cookie).token
        t.dataSource.connection.use { c ->
            c.createStatement().use { it.executeUpdate("UPDATE users SET google_sub = 'different'") }
        }
        client.get("/api/v1/auth/api-tokens") { session(cookie) }.status shouldBe HttpStatusCode.Forbidden
        client.post("/api/v1/auth/shops") {
            header(HttpHeaders.Authorization, "Bearer $token")
            json(encode(addShopRequest()))
        }.status shouldBe HttpStatusCode.Forbidden
    }

    private suspend fun HttpClient.createToken(adminCookie: String, name: String? = null): CreateApiTokenResponse {
        val res = post("/api/v1/auth/api-tokens") {
            session(adminCookie)
            json(encode(CreateApiTokenRequest(name = name)))
        }
        res.status shouldBe HttpStatusCode.OK
        return res.body()
    }

    @Test
    fun `issues a 24h admin token, stores only its hash, lists and revokes it`() = testApp { t ->
        val adminCookie = t.adminToken()

        val created = client.createToken(adminCookie, "claude-p用初期投入")
        created.token shouldStartWith "nm_"
        created.apiToken.name shouldBe "claude-p用初期投入"
        created.apiToken.tokenPrefix shouldBe created.token.take(10)
        created.apiToken.lastUsedAt.shouldBeNull()

        val createdAt = Instant.parse(created.apiToken.createdAt)
        val expiresAt = Instant.parse(created.apiToken.expiresAt)
        Duration.between(createdAt, expiresAt) shouldBe Duration.ofHours(24)

        // Plaintext token must never be stored in the DB.
        t.dataSource.connection.use { c ->
            c.prepareStatement("SELECT token_hash FROM api_tokens WHERE id = ?").use { ps ->
                ps.setString(1, created.apiToken.id)
                ps.executeQuery().use { rs ->
                    rs.next() shouldBe true
                    rs.getString(1) shouldBe SessionTokens.hash(created.token)
                }
            }
        }

        val listed = client.get("/api/v1/auth/api-tokens") { session(adminCookie) }.body<ApiTokensResponse>().apiTokens
        listed.size shouldBe 1
        listed[0].id shouldBe created.apiToken.id

        // Blank name falls back to default label.
        val defaulted = client.createToken(adminCookie, "   ")
        defaulted.apiToken.name shouldBe "MCPトークン"

        // Revoking removes it from the list and stops it from authenticating.
        client.delete("/api/v1/auth/api-tokens/${created.apiToken.id}") { session(adminCookie) }.status shouldBe HttpStatusCode.OK
        client.delete("/api/v1/auth/api-tokens/${created.apiToken.id}") { session(adminCookie) }.status shouldBe HttpStatusCode.NotFound
        client.delete("/api/v1/auth/api-tokens/not-a-uuid") { session(adminCookie) }.status shouldBe HttpStatusCode.NotFound

        val afterRevoke = client.post("/api/v1/auth/shops") {
            header(HttpHeaders.Authorization, "Bearer ${created.token}")
            json(encode(addShopRequest()))
        }
        afterRevoke.status shouldBe HttpStatusCode.Unauthorized
    }

    @Test
    fun `token management requires an admin cookie session`() = testApp { t ->
        val userCookie = t.userToken()
        val adminCookie = t.adminToken()
        val created = client.createToken(adminCookie, "bot")

        // Unauthenticated -> 401
        client.get("/api/v1/auth/api-tokens").status shouldBe HttpStatusCode.Unauthorized
        client.post("/api/v1/auth/api-tokens") { json("{}") }.status shouldBe HttpStatusCode.Unauthorized
        client.delete("/api/v1/auth/api-tokens/${created.apiToken.id}").status shouldBe HttpStatusCode.Unauthorized

        // Normal user -> 403
        client.get("/api/v1/auth/api-tokens") { session(userCookie) }.status shouldBe HttpStatusCode.Forbidden
        client.post("/api/v1/auth/api-tokens") { session(userCookie); json("{}") }.status shouldBe HttpStatusCode.Forbidden
        client.delete("/api/v1/auth/api-tokens/${created.apiToken.id}") { session(userCookie) }.status shouldBe HttpStatusCode.Forbidden

        // Bearer token itself cannot manage tokens -> 401
        client.get("/api/v1/auth/api-tokens") { header(HttpHeaders.Authorization, "Bearer ${created.token}") }.status shouldBe HttpStatusCode.Unauthorized
        client.post("/api/v1/auth/api-tokens") { header(HttpHeaders.Authorization, "Bearer ${created.token}"); json("{}") }.status shouldBe HttpStatusCode.Unauthorized
        client.delete("/api/v1/auth/api-tokens/${created.apiToken.id}") { header(HttpHeaders.Authorization, "Bearer ${created.token}") }.status shouldBe HttpStatusCode.Unauthorized
    }

    @Test
    fun `bearer token can add and update shops including overwriting closedAt, and records lastUsedAt`() = testApp { t ->
        val adminCookie = t.adminToken()
        val created = client.createToken(adminCookie, "mcp")

        val addRes = client.post("/api/v1/auth/shops") {
            header(HttpHeaders.Authorization, "Bearer ${created.token}")
            json(encode(addShopRequest(closedAt = "2026-09-22")))
        }
        addRes.status shouldBe HttpStatusCode.OK
        val added = addRes.body<Shop>()
        added.closedAt shouldBe "2026-09-22"

        val updateRes = client.put("/api/v1/auth/shops/${added.id}") {
            header(HttpHeaders.Authorization, "Bearer ${created.token}")
            json(encode(addShopRequest(closedAt = "2024-06-30").toUpdate()))
        }
        updateRes.status shouldBe HttpStatusCode.OK

        val shops = client.get("/api/v1/shops").body<ShopsResponse>().shops
        shops.single { it.id == added.id }.closedAt shouldBe "2024-06-30"

        val listed = client.get("/api/v1/auth/api-tokens") { session(adminCookie) }.body<ApiTokensResponse>().apiTokens
        listed.single { it.id == created.apiToken.id }.lastUsedAt.shouldNotBeNull()
    }

    @Test
    fun `bearer token is scoped out of destructive and non-shop admin endpoints`() = testApp { t ->
        val adminCookie = t.adminToken()
        val created = client.createToken(adminCookie, "scoped")
        val added = client.post("/api/v1/auth/shops") {
            header(HttpHeaders.Authorization, "Bearer ${created.token}")
            json(encode(addShopRequest()))
        }.body<Shop>()

        val bearer = "Bearer ${created.token}"
        client.delete("/api/v1/auth/shops/${added.id}") { header(HttpHeaders.Authorization, bearer) }.status shouldBe HttpStatusCode.Unauthorized
        client.put("/api/v1/auth/shops/${added.id}/rate") {
            header(HttpHeaders.Authorization, bearer)
            json(encode(SetShopRateRequest(rate = 90.0)))
        }.status shouldBe HttpStatusCode.Unauthorized
        client.get("/api/v1/auth/sessions") { header(HttpHeaders.Authorization, bearer) }.status shouldBe HttpStatusCode.Unauthorized
        client.post("/api/v1/auth/admin/backups") { header(HttpHeaders.Authorization, bearer); json("{}") }.status shouldBe HttpStatusCode.Unauthorized
        client.get("/api/v1/auth/admin/request-counts") { header(HttpHeaders.Authorization, bearer) }.status shouldBe HttpStatusCode.Unauthorized
        client.post("/api/v1/auth/meal-records") {
            header(HttpHeaders.Authorization, bearer)
            json("""{"shopIds":["${added.id}"]}""")
        }.status shouldBe HttpStatusCode.Unauthorized
    }

    @Test
    fun `all editor routes reject invalid authorization even with an admin cookie`() = testApp { t ->
        val admin = t.adminToken()
        for (invalid in listOf("Basic invalid", "Bearer nm_invalid", "Bearer missing extra")) {
            fun HttpRequestBuilder.credentials() {
                session(admin)
                header(HttpHeaders.Authorization, invalid)
            }
            val responses = listOf(
                client.post("/api/v1/auth/shops") { credentials(); json(encode(addShopRequest())) },
                client.put("/api/v1/auth/shops/${UUID.randomUUID()}") { credentials(); json(encode(addShopRequest().toUpdate())) },
                client.get("/api/v1/auth/geocode?q=%20") { credentials() },
                client.get("/api/v1/auth/google-places/autocomplete?q=%20&sessionToken=test") { credentials() },
            )
            for (res in responses) {
                res.status shouldBe HttpStatusCode.Unauthorized
                res.body<ErrorBody>().type shouldBe ErrorType.AUTHENTICATION_REQUIRED
            }
        }
        client.get("/api/v1/shops").body<ShopsResponse>().shops.size shouldBe 0
    }

    @Test
    fun `uncombined authorization headers cannot silently select the first value`() {
        val bearer = "Bearer example"
        headersOf().shopEditorAuthorization().shouldBeNull()
        headersOf(HttpHeaders.Authorization, bearer).shopEditorAuthorization() shouldBe bearer
        for (other in listOf(bearer, "Bearer another", "Basic invalid", "")) {
            val values = headersOf(HttpHeaders.Authorization, listOf(bearer, other))
            shouldThrow<DomainException.AuthenticationRequired> { values.shopEditorAuthorization() }
        }
    }

    @Test
    fun `multiple authorization values never select an editor or update last use`() = testApp { t ->
        val admin = t.adminToken()
        val first = "Bearer ${client.createToken(admin).token}"
        val second = "Bearer ${client.createToken(admin).token}"
        for (values in listOf(listOf(first, second), listOf(first, first), listOf(first, "Basic invalid"), listOf("Basic invalid", first))) {
            val response = client.post("/api/v1/auth/shops") {
                session(admin)
                values.forEach { header(HttpHeaders.Authorization, it) }
                json(encode(addShopRequest()))
            }
            response.status shouldBe HttpStatusCode.Unauthorized
            response.body<ErrorBody>().type shouldBe ErrorType.AUTHENTICATION_REQUIRED
        }
        client.get("/api/v1/shops").body<ShopsResponse>().shops.size shouldBe 0
        val listed = client.get("/api/v1/auth/api-tokens") { session(admin) }.body<ApiTokensResponse>().apiTokens
        listed.size shouldBe 2
        listed.forEach { it.lastUsedAt.shouldBeNull() }
    }

    @Test
    fun `a shop token cannot elevate a user cookie or read private notes on any public route`() = testApp { t ->
        val admin = t.adminToken()
        val user = t.userToken()
        val bearer = "Bearer ${client.createToken(admin).token}"
        val shop = client.post("/api/v1/auth/shops") { session(admin); json(encode(addShopRequest())) }.body<Shop>()
        val meal = client.post("/api/v1/auth/meal-records") {
            session(admin)
            json(encode(MealRecordInput(
                shopIds = listOf(shop.id), venueName = "test", publicNote = "public-text", privateNote = "secret-text",
            )))
        }.body<MealRecord>()
        val paths = listOf(
            "/api/v1/meal-records",
            "/api/v1/meal-records/${meal.id}",
            "/api/v1/shops/${shop.id}/meal-records",
            "/api/v1/venues/${checkNotNull(meal.venue).id}/meal-records",
        )
        for (path in paths) {
            val privileged = client.get(path) { session(admin) }
            privileged.headers[HttpHeaders.CacheControl] shouldBe "no-store"
            privileged.bodyAsText() shouldContain "secret-text"
            for (cookie in listOf(null, user)) {
                val res = client.get(path) {
                    cookie?.let { session(it) }
                    header(HttpHeaders.Authorization, bearer)
                }
                res.status shouldBe HttpStatusCode.OK
                val text = res.bodyAsText()
                text shouldContain "public-text"
                text shouldNotContain "privateNote"
                text shouldNotContain "secret-text"
            }
        }

        fun HttpRequestBuilder.mixed() {
            session(user)
            header(HttpHeaders.Authorization, bearer)
        }
        client.post("/api/v1/auth/admin/backups") { mixed(); json("{}") }.status shouldBe HttpStatusCode.Forbidden
        client.get("/api/v1/auth/meal-record-drafts") { mixed() }.status shouldBe HttpStatusCode.Forbidden
        client.delete("/api/v1/auth/meal-records/${meal.id}") { mixed() }.status shouldBe HttpStatusCode.Forbidden
        client.delete("/api/v1/auth/shops/${shop.id}") { mixed() }.status shouldBe HttpStatusCode.Forbidden
        client.get("/api/v1/meal-records/${meal.id}") { session(admin) }.body<MealRecord>() shouldBe meal
    }

    @Test
    fun `invalid bearer header does not fall back to admin cookie, and expired tokens are rejected and cleaned up`() = testApp { t ->
        val adminCookie = t.adminToken()
        val created = client.createToken(adminCookie, "temp")

        // Bad Bearer + valid admin cookie must still be 401.
        val badBearer = client.post("/api/v1/auth/shops") {
            session(adminCookie)
            header(HttpHeaders.Authorization, "Bearer nm_invalid")
            json(encode(addShopRequest()))
        }
        badBearer.status shouldBe HttpStatusCode.Unauthorized
        badBearer.body<ErrorBody>().type shouldBe ErrorType.AUTHENTICATION_REQUIRED

        // Expire the token in DB and verify rejection + cleanup.
        t.dataSource.connection.use { c ->
            c.prepareStatement("UPDATE api_tokens SET expires_at = ? WHERE id = ?").use { ps ->
                ps.setString(1, SessionTime.format(Instant.now().minusSeconds(10)))
                ps.setString(2, created.apiToken.id)
                ps.executeUpdate()
            }
        }
        client.post("/api/v1/auth/shops") {
            header(HttpHeaders.Authorization, "Bearer ${created.token}")
            json(encode(addShopRequest()))
        }.status shouldBe HttpStatusCode.Unauthorized

        val alive = client.createToken(adminCookie, "alive")
        t.sessions.deleteExpired()
        val remaining = t.dataSource.connection.use { c ->
            c.createStatement().executeQuery("SELECT id FROM api_tokens").use { rs ->
                buildList { while (rs.next()) add(rs.getString(1)) }
            }
        }
        remaining shouldBe listOf(alive.apiToken.id)
    }

    @Test
    fun `noncanonical account keys cannot be silently mapped to another account`() = testApp { t ->
        val cookie = t.adminToken()
        val issued = client.createToken(cookie)
        val invalid = "EDBE8C5A-2B4B-4FC9-82E2-F55555555555"
        t.dataSource.connection.use { c ->
            c.autoCommit = false
            c.createStatement().use { st ->
                st.execute("PRAGMA defer_foreign_keys = ON")
                st.execute("UPDATE users SET id = '$invalid'")
                st.executeUpdate("UPDATE sessions SET user_id = '$invalid'") shouldBe 1
                st.executeUpdate("UPDATE api_tokens SET user_id = '$invalid'") shouldBe 1
            }
            c.commit()
        }
        client.get("/api/v1/auth/me") { session(cookie) }.status shouldBe HttpStatusCode.Unauthorized
        client.post("/api/v1/auth/shops") {
            header(HttpHeaders.Authorization, "Bearer ${issued.token}")
            json(encode(addShopRequest()))
        }.status shouldBe HttpStatusCode.Unauthorized
    }

    @Test
    fun `a token without an addressable storage id cannot authenticate or consume a slot`() = testApp { t ->
        val cookie = t.adminToken()
        val good = client.createToken(cookie)
        val other = client.createToken(cookie)
        for (id in listOf("EDBE8C5A-2B4B-4FC9-82E2-F55555555555", "1-2-3-4-5", "not-a-uuid", good.apiToken.id.toByteArray())) {
            t.dataSource.connection.use { c ->
                c.prepareStatement("UPDATE api_tokens SET id = ? WHERE token_hash = ?").use {
                    it.setObject(1, id)
                    it.setString(2, SessionTokens.hash(other.token))
                    it.executeUpdate() shouldBe 1
                }
            }
            client.post("/api/v1/auth/shops") {
                header(HttpHeaders.Authorization, "Bearer ${other.token}")
                json(encode(addShopRequest()))
            }.status shouldBe HttpStatusCode.Unauthorized
            client.get("/api/v1/auth/api-tokens") { session(cookie) }.body<ApiTokensResponse>().apiTokens shouldBe listOf(good.apiToken)
        }
        repeat(19) { client.createToken(cookie) }
    }

    @Test
    fun `tokens with invalid or future creation times grant no access and consume no active slots`() = testApp { t ->
        val cookie = t.adminToken()
        val issued = client.createToken(cookie)
        for (created in listOf("unknown", "2026-02-29 09:30:00", Instant.now().plusSeconds(600).toString(), issued.apiToken.expiresAt)) {
            t.dataSource.connection.use { c ->
                c.prepareStatement("UPDATE api_tokens SET created_at = ? WHERE id = ?").use {
                    it.setString(1, created)
                    it.setString(2, issued.apiToken.id)
                    it.executeUpdate() shouldBe 1
                }
            }
            client.post("/api/v1/auth/shops") {
                header(HttpHeaders.Authorization, "Bearer ${issued.token}")
                json(encode(addShopRequest()))
            }.status shouldBe HttpStatusCode.Unauthorized
            client.get("/api/v1/auth/api-tokens") { session(cookie) }.body<ApiTokensResponse>().apiTokens.size shouldBe 0
        }
        t.dataSource.connection.use { c ->
            c.createStatement().use { st ->
                st.executeQuery("SELECT last_used_at FROM api_tokens").use {
                    it.next() shouldBe true
                    it.getString(1) shouldBe null
                }
            }
        }
        repeat(20) { client.createToken(cookie) }
    }

    @Test
    fun `expired ISO and invalid token expiries grant no access, touch, listing or quota usage`() = testApp { t ->
        val cookie = t.adminToken()
        val created = client.createToken(cookie)
        val midnight = "${LocalDate.now(ZoneOffset.UTC)}T00:00:00Z"
        for (expiry in listOf(midnight, "2999-02-29 13:00:00", "unknown")) {
            t.dataSource.connection.use { c ->
                c.prepareStatement("UPDATE api_tokens SET expires_at = ? WHERE id = ?").use {
                    it.setString(1, expiry)
                    it.setString(2, created.apiToken.id)
                    it.executeUpdate() shouldBe 1
                }
            }
            client.post("/api/v1/auth/shops") {
                header(HttpHeaders.Authorization, "Bearer ${created.token}")
                json(encode(addShopRequest()))
            }.status shouldBe HttpStatusCode.Unauthorized
            client.get("/api/v1/auth/api-tokens") { session(cookie) }.body<ApiTokensResponse>().apiTokens.size shouldBe 0
        }
        t.dataSource.connection.use { c ->
            c.createStatement().use { st ->
                st.executeQuery("SELECT last_used_at FROM api_tokens").use {
                    it.next() shouldBe true
                    it.getString(1) shouldBe null
                }
            }
        }
        repeat(20) { client.createToken(cookie) }
    }

    @Test
    fun `token name limit counts Unicode code points after trimming`() = testApp { t ->
        val admin = t.adminToken()
        for (supplementary in listOf(0, 1, 30, 59, 60)) {
            val label = "麺".repeat(60 - supplementary) + "🍜".repeat(supplementary)
            client.createToken(admin, " $label ").apiToken.name shouldBe label
            for (extra in listOf("麺", "🍜")) {
                client.post("/api/v1/auth/api-tokens") {
                    session(admin)
                    json(encode(CreateApiTokenRequest(name = label + extra)))
                }.status shouldBe HttpStatusCode.BadRequest
            }
        }
    }

    @Test
    fun `rejects overlong or control-char names and enforces active token cap`() = testApp { t ->
        val adminCookie = t.adminToken()

        client.post("/api/v1/auth/api-tokens") {
            session(adminCookie)
            json(encode(CreateApiTokenRequest(name = "a".repeat(61))))
        }.status shouldBe HttpStatusCode.BadRequest

        client.post("/api/v1/auth/api-tokens") {
            session(adminCookie)
            json(encode(CreateApiTokenRequest(name = "bad\nname")))
        }.status shouldBe HttpStatusCode.BadRequest

        repeat(20) { i -> client.createToken(adminCookie, "tok-$i") }
        val overCap = client.post("/api/v1/auth/api-tokens") {
            session(adminCookie)
            json(encode(CreateApiTokenRequest(name = "tok-21")))
        }
        overCap.status shouldBe HttpStatusCode.BadRequest
        overCap.body<ErrorBody>().type shouldBe ErrorType.INVALID_REQUEST

        // Unknown shop id with non-admin bearer still preserves 401/400/403 behavior.
        val otherUser = t.seedUser("nonadmin@example.com")
        val nonAdminRaw = "nm_${SessionTokens.newToken()}"
        t.db.apiTokensQueries.insertApiToken(
            id = UUID.randomUUID(),
            user_id = otherUser,
            name = "other",
            token_hash = SessionTokens.hash(nonAdminRaw),
            token_prefix = nonAdminRaw.take(10),
            created_at = SessionTime.now(),
            expires_at = SessionTime.format(Instant.now().plus(Duration.ofHours(1))),
        )
        client.put("/api/v1/auth/shops/not-a-uuid") {
            header(HttpHeaders.Authorization, "Bearer $nonAdminRaw")
            json(encode(addShopRequest().toUpdate()))
        }.status shouldBe HttpStatusCode.BadRequest
        client.put("/api/v1/auth/shops/${UUID.randomUUID()}") {
            header(HttpHeaders.Authorization, "Bearer $nonAdminRaw")
            json(encode(addShopRequest().toUpdate()))
        }.status shouldBe HttpStatusCode.Forbidden
    }

    @Test
    fun `bearer token can call Google Places autocomplete and details`() {
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0).apply {
            createContext("/v1/places:autocomplete") { ex ->
                val bytes = """{"suggestions":[{"placePrediction":{"placeId":"p1","text":{"text":"豚骨蒼翔"}}}]}""".encodeToByteArray()
                ex.sendResponseHeaders(200, bytes.size.toLong())
                ex.responseBody.use { it.write(bytes) }
            }
            createContext("/address-search/AddressSearch") { ex ->
                val bytes = """[{"geometry":{"coordinates":[139.6602,35.6975],"type":"Point"},"type":"Feature","properties":{"title":"東京都杉並区和田三丁目60番10号"}}]""".encodeToByteArray()
                ex.sendResponseHeaders(200, bytes.size.toLong())
                ex.responseBody.use { it.write(bytes) }
            }
            start()
        }
        try {
            val baseUrl = "http://127.0.0.1:${server.address.port}"
            testApp(placesApiKey = "test-places-key", placesBaseUrl = baseUrl, geocodeBaseUrl = baseUrl) { t ->
                val created = client.createToken(t.adminToken(), "places")
                val bearer = "Bearer ${created.token}"

                val auto = client.get("/api/v1/auth/google-places/autocomplete?q=%E8%B1%9A%E9%AA%A8&sessionToken=tok-1") {
                    header(HttpHeaders.Authorization, bearer)
                }
                auto.status shouldBe HttpStatusCode.OK
                auto.body<PlaceSuggestionsResponse>().suggestions.single().placeId shouldBe "p1"

                val geocode = client.get("/api/v1/auth/geocode?q=%E6%9D%B1%E4%BA%AC%E9%83%BD%E6%9D%89%E4%B8%A6%E5%8C%BA%E5%92%8C%E7%94%B03-60-10") {
                    header(HttpHeaders.Authorization, bearer)
                }
                geocode.status shouldBe HttpStatusCode.OK
                geocode.body<GeocodeResponse>().candidates.single().lat shouldBe 35.6975

                client.get("/api/v1/auth/geocode?q=%E6%9D%B1%E4%BA%AC") {
                    header(HttpHeaders.Authorization, "Bearer nm_invalid")
                }.status shouldBe HttpStatusCode.Unauthorized
            }
        } finally {
            server.stop(0)
        }
    }
}
