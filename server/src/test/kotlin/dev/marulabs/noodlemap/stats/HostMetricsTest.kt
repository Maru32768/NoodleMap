package dev.marulabs.noodlemap.stats

import com.sun.net.httpserver.HttpServer
import dev.marulabs.noodlemap.body
import dev.marulabs.noodlemap.generated.models.HostMetric
import dev.marulabs.noodlemap.generated.models.HostUsage
import dev.marulabs.noodlemap.generated.models.MonitorHistory
import dev.marulabs.noodlemap.generated.models.MonitorIncident
import dev.marulabs.noodlemap.generated.models.MonitoringResponse
import dev.marulabs.noodlemap.generated.models.RequestCountsResponse
import dev.marulabs.noodlemap.generated.models.SiteChecks
import dev.marulabs.noodlemap.session
import dev.marulabs.noodlemap.testApp
import io.kotest.assertions.nondeterministic.eventually
import io.kotest.matchers.doubles.shouldBeBetween
import io.kotest.matchers.shouldBe
import io.ktor.client.request.get
import io.ktor.http.HttpStatusCode
import java.net.InetSocketAddress
import java.nio.file.Files
import java.nio.file.Path
import java.time.Duration
import java.time.Instant
import kotlin.time.Duration.Companion.seconds
import org.junit.jupiter.api.Test

class HostMetricsTest {
    private val start = Instant.parse("2027-01-01T05:00:00Z")
    private var clock = start

    private fun withDir(block: (Path) -> Unit) {
        val dir = Files.createTempDirectory("noodlemap-host-metrics")
        try {
            block(dir)
        } finally {
            dir.toFile().deleteRecursively()
        }
    }

    // A quarter of the memory is available and a quarter of the swap is in use.
    private fun Path.memory(available: Int = 250, swapTotal: Int = 2000) = Files.writeString(
        resolve("meminfo"),
        "MemTotal:        1000 kB\nMemFree:          100 kB\nMemAvailable:     $available kB\n" +
            "SwapTotal:       $swapTotal kB\nSwapFree:        1500 kB\nHugePages_Total:       0\n",
    )

    private fun Path.processors(ticks: String) =
        Files.writeString(resolve("stat"), "cpu  $ticks\ncpu0 1 2 3 4 5 6 7 8 9 10\nintr 12345\n")

    private fun usage(hour: Instant, metric: HostMetric, samples: Int, average: Double, peak: Double) =
        HostUsage(hour.toString(), metric.value, samples, average, peak)

    @Test
    fun `an hour keeps the mean and the peak of its samples of the processors, the memory and the swap`() = withDir { dir ->
        val host = HostMetrics(dir.resolve("counts.db"), emptyMap(), dir) { clock }
        dir.memory()
        // 1000 ticks, 700 of them idle and 100 waiting for a disk.
        dir.processors("100 0 100 700 100 0 0 0 0 0")
        host.sample()
        // Nothing to compare the processors' time with yet.
        host.recent() shouldBe listOf(
            usage(start, HostMetric.MEMORY, 1, 75.0, 75.0),
            usage(start, HostMetric.SWAP, 1, 25.0, 25.0),
        )

        clock = start.plusSeconds(60)
        dir.memory(available = 750)
        // 1000 ticks later, 600 of them busy: time taken by another guest counts as busy.
        dir.processors("400 0 200 1000 200 0 0 200 0 0")
        host.sample()
        host.recent() shouldBe listOf(
            usage(start, HostMetric.CPU, 1, 60.0, 60.0),
            usage(start, HostMetric.MEMORY, 2, 50.0, 75.0),
            usage(start, HostMetric.SWAP, 2, 25.0, 25.0),
        )
    }

    @Test
    fun `a sample taken as the hour turns goes into one hour whole`() = withDir { dir ->
        var readings = 0L
        // A second before the hour when the clock is first read, and past the hour from then on.
        val host = HostMetrics(dir.resolve("counts.db"), emptyMap(), dir) { start.plusSeconds(3599 + readings++) }
        dir.memory()
        host.sample()
        host.recent().map { it.metric to it.hour } shouldBe
            listOf("memory" to start.toString(), "swap" to start.toString())
    }

    @Test
    fun `a disk is measured from a directory on it`() = withDir { dir ->
        val host = HostMetrics(dir.resolve("counts.db"), mapOf(HostMetric.DATA_DISK to dir), dir.resolve("none")) { clock }
        host.sample()
        val disk = host.recent().single()
        disk.metric shouldBe "dataDisk"
        disk.average.shouldBeBetween(0.0, 100.0, 0.0)
        disk.peak shouldBe disk.average
    }

    @Test
    fun `what cannot be read is left out of the sample`() = withDir { dir ->
        val host = HostMetrics(
            dir.resolve("counts.db"),
            mapOf(HostMetric.ROOT_DISK to dir.resolve("gone")),
            dir,
        ) { clock }
        // No proc files at all, as on a machine that is not Linux.
        host.sample()
        host.recent() shouldBe emptyList()

        dir.memory(swapTotal = 0)
        dir.processors("1 2 three")
        host.sample()
        dir.processors("1 2 3")
        host.sample()
        host.recent() shouldBe listOf(usage(start, HostMetric.MEMORY, 2, 75.0, 75.0))
    }

    @Test
    fun `hours are kept apart, narrowed by the first and last hour, and dropped after 30 days`() = withDir { dir ->
        val host = HostMetrics(dir.resolve("counts.db"), emptyMap(), dir) { clock }
        dir.memory(swapTotal = 0)
        host.sample()
        clock = start.plus(Duration.ofMinutes(59))
        host.sample()
        clock = start.plus(Duration.ofHours(1))
        dir.memory(available = 500, swapTotal = 0)
        host.sample()

        val first = usage(start, HostMetric.MEMORY, 2, 75.0, 75.0)
        val second = usage(start.plus(Duration.ofHours(1)), HostMetric.MEMORY, 1, 50.0, 50.0)
        host.recent() shouldBe listOf(first, second)
        host.recent(since = start.plus(Duration.ofHours(1))) shouldBe listOf(second)
        host.recent(until = start) shouldBe listOf(first)

        // The hour that began exactly 30 days ago is still kept.
        clock = start.plus(RequestCounts.KEPT)
        host.sample()
        host.recent().map { it.hour } shouldBe listOf(start, start.plus(Duration.ofHours(1)), clock).map { it.toString() }
        clock = clock.plusSeconds(1)
        host.sample()
        host.recent().map { it.hour } shouldBe listOf(start.plus(Duration.ofHours(1)), start.plus(RequestCounts.KEPT)).map { it.toString() }
    }

    @Test
    fun `the endpoint is for admins, answers for the hours asked for and stays out of the request counts`() = testApp { t ->
        val path = "/api/v1/auth/admin/monitoring"
        client.get(path).status shouldBe HttpStatusCode.Unauthorized
        client.get(path) { session(t.userToken()) }.status shouldBe HttpStatusCode.Forbidden
        val admin = t.adminToken()
        client.get("$path?since=soon") { session(admin) }.status shouldBe HttpStatusCode.BadRequest
        client.get("$path?until=2027-01-01") { session(admin) }.status shouldBe HttpStatusCode.BadRequest

        // The app takes no sample in a test, so one is put into its file from here.
        withDir { proc ->
            proc.memory()
            HostMetrics(Path.of(t.config.requestCountsPath), emptyMap(), proc).sample()
        }
        val recent = client.get(path) { session(admin) }.body<MonitoringResponse>()
        recent.hostUsage.map { Triple(it.metric, it.samples, it.average) } shouldBe
            listOf(Triple("memory", 1, 75.0), Triple("swap", 1, 25.0))
        // No monitor is configured.
        recent.monitor shouldBe null
        client.get("$path?until=2000-01-01T00:00:00Z") { session(admin) }.body<MonitoringResponse>()
            .hostUsage shouldBe emptyList()

        // Sent after every read above, so once it is counted those would have been too.
        client.get("/api/v1/tags").status shouldBe HttpStatusCode.OK
        eventually(5.seconds) {
            client.get("/api/v1/auth/admin/request-counts") { session(admin) }.body<RequestCountsResponse>()
                .routes.map { it.route } shouldBe listOf("GET /api/v1/tags")
        }
    }

    private class FakeMonitor(status: Int, body: String) : AutoCloseable {
        private val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0).apply {
            createContext("/_monitor/history") { exchange ->
                val bytes = body.encodeToByteArray()
                exchange.sendResponseHeaders(status, bytes.size.toLong())
                exchange.responseBody.use { it.write(bytes) }
            }
            start()
        }
        val url = "http://127.0.0.1:${server.address.port}/_monitor/history"
        override fun close() = server.stop(0)
    }

    private fun monitorSeenThrough(url: String): MonitorHistory? {
        var seen: MonitorHistory? = null
        testApp(monitorHistoryUrl = url) { t ->
            val response = client.get("/api/v1/auth/admin/monitoring") { session(t.adminToken()) }
            response.status shouldBe HttpStatusCode.OK
            seen = response.body<MonitoringResponse>().monitor
        }
        return seen
    }

    @Test
    fun `the monitor's history is passed on as it came`() {
        val history = """
            {"incidents":[
              {"id":"site","message":"サイトが応答しない: / → HTTP 502","from":"2027-01-01T05:00:00.000Z","to":"2027-01-01T05:10:00.000Z"},
              {"id":"swap","message":"スワップ使用率が60%","from":"2027-01-01T06:00:00.000Z"}],
             "siteChecks":[{"hour":"2027-01-01T05:00:00.000Z","total":12,"failed":2}],
             "added":"later"}
        """
        FakeMonitor(200, history).use { monitor ->
            monitorSeenThrough(monitor.url) shouldBe MonitorHistory(
                incidents = listOf(
                    MonitorIncident("site", "サイトが応答しない: / → HTTP 502", "2027-01-01T05:00:00.000Z", "2027-01-01T05:10:00.000Z"),
                    MonitorIncident("swap", "スワップ使用率が60%", "2027-01-01T06:00:00.000Z"),
                ),
                siteChecks = listOf(SiteChecks("2027-01-01T05:00:00.000Z", 12, 2)),
            )
        }
    }

    @Test
    fun `a monitor that gives no history leaves the answer without one`() {
        FakeMonitor(403, "").use { monitorSeenThrough(it.url) shouldBe null }
        FakeMonitor(200, "<html>").use { monitorSeenThrough(it.url) shouldBe null }
        FakeMonitor(200, """{"incidents":[]}""").use { monitorSeenThrough(it.url) shouldBe null }
        // Nothing listens on port 9.
        monitorSeenThrough("http://127.0.0.1:9/_monitor/history") shouldBe null
    }
}
