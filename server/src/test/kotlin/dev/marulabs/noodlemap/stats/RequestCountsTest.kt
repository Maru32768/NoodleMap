package dev.marulabs.noodlemap.stats

import dev.marulabs.noodlemap.body
import dev.marulabs.noodlemap.generated.models.RequestCount
import dev.marulabs.noodlemap.generated.models.RequestCountsResponse
import dev.marulabs.noodlemap.generated.models.RouteRequestCount
import dev.marulabs.noodlemap.session
import dev.marulabs.noodlemap.testApp
import io.kotest.assertions.nondeterministic.eventually
import io.kotest.assertions.throwables.shouldThrow
import io.kotest.matchers.shouldBe
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import java.nio.file.Files
import java.nio.file.Path
import java.sql.DriverManager
import java.sql.SQLException
import java.time.Duration
import java.time.Instant
import kotlin.time.Duration.Companion.seconds
import org.junit.jupiter.api.Test

class RequestCountsTest {
    private val start = Instant.parse("2027-01-01T05:00:00Z")
    private var clock = start

    private fun withFile(block: (Path) -> Unit) {
        val dir = Files.createTempDirectory("noodlemap-request-counts")
        try {
            block(dir.resolve("request_counts.db"))
        } finally {
            dir.toFile().deleteRecursively()
        }
    }

    // One count per bucket of LATENCY_BOUNDS_MS and one for anything slower; `at` is bucket to count.
    private fun latency(vararg at: Pair<Int, Int>) = List(LATENCY_BOUNDS_MS.size + 1) { at.toMap()[it] ?: 0 }

    private fun twoRoutesOverTwoHours(file: Path): RequestCounts {
        val counts = RequestCounts(file) { clock }
        counts.record("GET /a", 200, 0.4)
        counts.record("GET /a", 204, 1.0)
        counts.record("GET /a", 499, 1.01)
        counts.record("GET /a", 500, 10_000.0)
        counts.record("GET /a", 503, 10_000.1)
        counts.record("POST /b", 399, 37.0)
        clock = start.plusSeconds(3599)
        counts.record("GET /a", 200, 3.0)
        clock = start.plusSeconds(3600)
        counts.record("POST /b", 400, 150.0)
        return counts
    }

    @Test
    fun `responses are counted in the hour they were sent, by the class of their status and by how long they took`() =
        withFile { file ->
            val recent = twoRoutesOverTwoHours(file).recent()

            recent.latencyBoundsMs shouldBe listOf(1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000)
            recent.requestCounts shouldBe listOf(
                RequestCount(
                    hour = "2027-01-01T05:00:00Z", succeeded = 4, clientErrors = 1, serverErrors = 2,
                    // A response as slow as a bound belongs to that bound's bucket.
                    latency = latency(0 to 2, 1 to 1, 2 to 1, 5 to 1, 12 to 1, 13 to 1),
                ),
                RequestCount(
                    hour = "2027-01-01T06:00:00Z", succeeded = 0, clientErrors = 1, serverErrors = 0,
                    latency = latency(7 to 1),
                ),
            )
            recent.routes shouldBe listOf(
                RouteRequestCount(
                    route = "GET /a", succeeded = 3, clientErrors = 1, serverErrors = 2,
                    latency = latency(0 to 2, 1 to 1, 2 to 1, 12 to 1, 13 to 1),
                ),
                RouteRequestCount(
                    route = "POST /b", succeeded = 1, clientErrors = 1, serverErrors = 0,
                    latency = latency(5 to 1, 7 to 1),
                ),
            )
        }

    @Test
    fun `the first and last hour and a route narrow the hours, and the routes stay those of the hours asked for`() =
        withFile { file ->
            val counts = twoRoutesOverTwoHours(file)

            val lastHour = counts.recent(since = start.plusSeconds(3600))
            lastHour.requestCounts.map { it.hour } shouldBe listOf("2027-01-01T06:00:00Z")
            lastHour.routes.map { it.route } shouldBe listOf("POST /b")

            val firstHour = counts.recent(until = start)
            firstHour.requestCounts.map { it.hour } shouldBe listOf("2027-01-01T05:00:00Z")
            firstHour.routes.map { it.succeeded } shouldBe listOf(3, 1)

            counts.recent(since = start.plusSeconds(1), until = start.plusSeconds(3599)).routes shouldBe emptyList()

            val oneRoute = counts.recent(since = start, until = start.plusSeconds(3600), route = "GET /a")
            oneRoute.requestCounts shouldBe listOf(
                RequestCount(
                    hour = "2027-01-01T05:00:00Z", succeeded = 3, clientErrors = 1, serverErrors = 2,
                    latency = latency(0 to 2, 1 to 1, 2 to 1, 12 to 1, 13 to 1),
                ),
            )
            oneRoute.routes.map { it.route } shouldBe listOf("GET /a", "POST /b")
        }

    @Test
    fun `counts survive a restart and keep adding to the same hour and route`() = withFile { file ->
        RequestCounts(file) { clock }.use { it.record("GET /a", 200, 1.0) }
        val restarted = RequestCounts(file) { clock }
        restarted.record("GET /a", 200, 1.0)
        restarted.record("GET /a", 500, 30.0)

        restarted.recent().requestCounts shouldBe listOf(
            RequestCount(
                hour = "2027-01-01T05:00:00Z", succeeded = 2, clientErrors = 0, serverErrors = 1,
                latency = latency(0 to 2, 5 to 1),
            ),
        )
    }

    @Test
    fun `counts that could not be written stay for the next flush`() = withFile { file ->
        fun sql(statement: String) = DriverManager.getConnection("jdbc:sqlite:$file").use { connection ->
            connection.createStatement().use { it.execute(statement) }
        }
        val counts = RequestCounts(file) { clock }
        counts.record("GET /a", 200, 1.0)
        sql("ALTER TABLE route_counts RENAME TO elsewhere")
        shouldThrow<SQLException> { counts.flush() }
        counts.record("GET /a", 500, 1.0)
        sql("ALTER TABLE elsewhere RENAME TO route_counts")

        counts.recent().requestCounts shouldBe listOf(
            RequestCount(
                hour = "2027-01-01T05:00:00Z", succeeded = 1, clientErrors = 0, serverErrors = 1,
                latency = latency(0 to 2),
            ),
        )
    }

    @Test
    fun `an hour is dropped once it began more than 30 days ago`() = withFile { file ->
        val counts = RequestCounts(file) { clock }
        counts.record("GET /a", 200, 1.0)
        clock = start.plus(Duration.ofDays(30))
        counts.recent().requestCounts.map { it.hour } shouldBe listOf("2027-01-01T05:00:00Z")
        clock = clock.plusSeconds(1)
        counts.recent().requestCounts shouldBe emptyList()
    }

    @Test
    fun `the endpoint is for admins and reports the API calls by route and final status`() = testApp { t ->
        val path = "/api/v1/auth/admin/request-counts"
        // None is a visitor's API call: outside the API, the monitor's check, and reads of the counts.
        client.get("/health").status shouldBe HttpStatusCode.OK
        client.get("/api/v1/tags") { header(HttpHeaders.UserAgent, MONITOR_USER_AGENT) }.status shouldBe HttpStatusCode.OK
        client.get(path).status shouldBe HttpStatusCode.Unauthorized
        client.get(path) { session(t.userToken()) }.status shouldBe HttpStatusCode.Forbidden
        // The same route under another spelling of its path.
        client.get("/api/v1/auth/admin/request%2Dcounts").status shouldBe HttpStatusCode.Unauthorized

        client.get("/api/v1/no-such-route").status shouldBe HttpStatusCode.NotFound
        // Not a read of the counts, so it is counted like any request that no route took.
        client.post(path).status shouldBe HttpStatusCode.MethodNotAllowed
        val etag = checkNotNull(client.get("/api/v1/shops").headers[HttpHeaders.ETag])
        client.get("/api/v1/shops") { header(HttpHeaders.IfNoneMatch, etag) }.status shouldBe HttpStatusCode.NotModified

        val admin = t.adminToken()
        client.get("$path?since=soon") { session(admin) }.status shouldBe HttpStatusCode.BadRequest
        client.get("$path?until=2027-01-01") { session(admin) }.status shouldBe HttpStatusCode.BadRequest
        // A response is counted after it is sent, so the last ones may still be on their way in.
        // The hours are summed: the calls above may have been sent on either side of a full hour.
        eventually(5.seconds) {
            val recent = client.get(path) { session(admin) }.body<RequestCountsResponse>()
            recent.routes.associate { it.route to listOf(it.succeeded, it.clientErrors, it.serverErrors) } shouldBe mapOf(
                "GET /api/v1/shops" to listOf(2, 0, 0),
                UNMATCHED_ROUTE to listOf(0, 2, 0),
            )
            recent.requestCounts.sumOf { it.latency.sum() } shouldBe 4
        }
        val unmatched = client.get("$path?since=2000-01-01T00:00:00Z&route=$UNMATCHED_ROUTE") { session(admin) }
            .body<RequestCountsResponse>()
        unmatched.requestCounts.sumOf { it.clientErrors } shouldBe 2
        unmatched.requestCounts.sumOf { it.succeeded } shouldBe 0
        unmatched.routes.size shouldBe 2

        val before = client.get("$path?until=2000-01-01T00:00:00Z") { session(admin) }.body<RequestCountsResponse>()
        before.requestCounts shouldBe emptyList()
        before.routes shouldBe emptyList()
    }
}
