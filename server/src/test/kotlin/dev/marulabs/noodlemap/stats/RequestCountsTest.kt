package dev.marulabs.noodlemap.stats

import dev.marulabs.noodlemap.body
import dev.marulabs.noodlemap.generated.models.RequestCount
import dev.marulabs.noodlemap.generated.models.RequestCountsResponse
import dev.marulabs.noodlemap.session
import dev.marulabs.noodlemap.testApp
import io.kotest.assertions.nondeterministic.eventually
import io.kotest.assertions.throwables.shouldThrow
import io.kotest.matchers.shouldBe
import io.ktor.client.request.get
import io.ktor.client.request.header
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

    @Test
    fun `responses are counted in the hour they were sent, by the class of their status`() = withFile { file ->
        val counts = RequestCounts(file) { clock }
        listOf(200, 204, 304, 399, 400, 404, 499, 500, 503).forEach(counts::record)
        clock = start.plusSeconds(3599)
        counts.record(200)
        clock = start.plusSeconds(3600)
        counts.record(404)

        counts.recent() shouldBe listOf(
            RequestCount(hour = "2027-01-01T05:00:00Z", succeeded = 5, clientErrors = 3, serverErrors = 2),
            RequestCount(hour = "2027-01-01T06:00:00Z", succeeded = 0, clientErrors = 1, serverErrors = 0),
        )
    }

    @Test
    fun `counts survive a restart and keep adding to the same hour`() = withFile { file ->
        RequestCounts(file) { clock }.use { it.record(200) }
        val restarted = RequestCounts(file) { clock }
        restarted.record(200)
        restarted.record(500)

        restarted.recent() shouldBe listOf(
            RequestCount(hour = "2027-01-01T05:00:00Z", succeeded = 2, clientErrors = 0, serverErrors = 1),
        )
    }

    @Test
    fun `counts that could not be written stay for the next flush`() = withFile { file ->
        fun sql(statement: String) = DriverManager.getConnection("jdbc:sqlite:$file").use { connection ->
            connection.createStatement().use { it.execute(statement) }
        }
        val counts = RequestCounts(file) { clock }
        counts.record(200)
        sql("ALTER TABLE request_counts RENAME TO elsewhere")
        shouldThrow<SQLException> { counts.flush() }
        counts.record(500)
        sql("ALTER TABLE elsewhere RENAME TO request_counts")

        counts.recent() shouldBe listOf(
            RequestCount(hour = "2027-01-01T05:00:00Z", succeeded = 1, clientErrors = 0, serverErrors = 1),
        )
    }

    @Test
    fun `an hour is dropped once it began more than 30 days ago`() = withFile { file ->
        val counts = RequestCounts(file) { clock }
        counts.record(200)
        clock = start.plus(Duration.ofDays(30))
        counts.recent().map { it.hour } shouldBe listOf("2027-01-01T05:00:00Z")
        clock = clock.plusSeconds(1)
        counts.recent() shouldBe emptyList()
    }

    @Test
    fun `the endpoint is for admins and reports the API calls by their final status`() = testApp { t ->
        val endpoint = "/api/v1/auth/admin/request-counts"
        // Neither is a visitor's API call: one is outside the API, the other is the monitor's check.
        client.get("/health").status shouldBe HttpStatusCode.OK
        client.get("/api/v1/tags") { header(HttpHeaders.UserAgent, MONITOR_USER_AGENT) }.status shouldBe HttpStatusCode.OK

        client.get(endpoint).status shouldBe HttpStatusCode.Unauthorized
        client.get(endpoint) { session(t.userToken()) }.status shouldBe HttpStatusCode.Forbidden
        client.get("/api/v1/no-such-route").status shouldBe HttpStatusCode.NotFound
        val etag = checkNotNull(client.get("/api/v1/shops").headers[HttpHeaders.ETag])
        client.get("/api/v1/shops") { header(HttpHeaders.IfNoneMatch, etag) }.status shouldBe HttpStatusCode.NotModified

        val admin = t.adminToken()
        // A response is counted after it is sent, so the last ones may still be on their way in.
        eventually(5.seconds) {
            // Read as the monitor, so that reading does not add to the counts.
            val hours = client.get(endpoint) { session(admin); header(HttpHeaders.UserAgent, MONITOR_USER_AGENT) }
                .body<RequestCountsResponse>().requestCounts
            Triple(hours.sumOf { it.succeeded }, hours.sumOf { it.clientErrors }, hours.sumOf { it.serverErrors }) shouldBe Triple(2, 3, 0)
        }
    }
}
