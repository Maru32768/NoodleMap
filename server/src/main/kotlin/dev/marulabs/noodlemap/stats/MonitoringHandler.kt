package dev.marulabs.noodlemap.stats

import dev.marulabs.noodlemap.auth.SessionService
import dev.marulabs.noodlemap.generated.controllers.ApiV1AuthAdminMonitoringController
import dev.marulabs.noodlemap.generated.controllers.TypedApplicationCall
import dev.marulabs.noodlemap.generated.models.MonitorHistory
import dev.marulabs.noodlemap.generated.models.MonitoringResponse
import dev.marulabs.noodlemap.http.sendLookup
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.time.Duration
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import org.slf4j.LoggerFactory

private val log = LoggerFactory.getLogger(MonitoringHandler::class.java)
private val json = Json { ignoreUnknownKeys = true }

/**
 * The host's usage from [host], and the monitor Worker's history from [historyUrl]
 * (edge/monitor-worker.js, which answers only this host's address); null without a monitor.
 */
class MonitoringHandler(
    private val sessions: SessionService,
    private val host: HostMetrics,
    private val historyUrl: String?,
    private val http: HttpClient = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build(),
) : ApiV1AuthAdminMonitoringController {
    override suspend fun getMonitoring(
        since: String?,
        until: String?,
        call: TypedApplicationCall<MonitoringResponse>,
    ) {
        sessions.requireAdmin(call)
        val first = since?.let { instantParameter("since", it) }
        val last = until?.let { instantParameter("until", it) }
        call.respondTyped(
            MonitoringResponse(
                hostUsage = withContext(Dispatchers.IO) { host.recent(first, last) },
                monitor = historyUrl?.let { monitorHistory(it) },
            ),
        )
    }

    /** Null when the Worker gives no history: the host's usage is worth showing without it. */
    private suspend fun monitorHistory(url: String): MonitorHistory? = try {
        val response = http.sendLookup(
            HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(5))
                // Cloudflare may challenge a client that does not name itself.
                .header("User-Agent", "noodle-map-server").GET().build(),
        )
        check(response.statusCode() == 200) { "HTTP ${response.statusCode()}" }
        json.decodeFromString<MonitorHistory>(response.body())
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        log.warn("monitor history unavailable: {}", e.toString())
        null
    }
}
