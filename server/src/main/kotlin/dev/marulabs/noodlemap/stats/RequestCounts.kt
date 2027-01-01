package dev.marulabs.noodlemap.stats

import dev.marulabs.noodlemap.generated.models.RequestCount
import dev.marulabs.noodlemap.generated.models.RequestCountsResponse
import dev.marulabs.noodlemap.generated.models.RouteRequestCount
import io.ktor.server.application.createApplicationPlugin
import io.ktor.server.application.hooks.CallSetup
import io.ktor.server.application.hooks.MonitoringEvent
import io.ktor.server.application.hooks.ResponseSent
import io.ktor.server.request.path
import io.ktor.server.request.userAgent
import io.ktor.server.routing.RoutingRoot
import io.ktor.util.AttributeKey
import java.io.Closeable
import java.nio.file.Path
import java.sql.DriverManager
import java.sql.ResultSet
import java.time.Duration
import java.time.Instant
import java.time.temporal.ChronoUnit

/**
 * Upper bounds of the latency buckets in milliseconds; a last bucket takes anything slower. Sums of
 * buckets give the percentiles of any span of hours, which percentiles kept by the hour could not.
 */
val LATENCY_BOUNDS_MS = listOf(1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000)

private const val STATUS_CLASSES = 3

// The bounds are in the column names, so other bounds need other columns: a count keeps its meaning.
private val COLUMNS =
    listOf("succeeded", "client_errors", "server_errors") + LATENCY_BOUNDS_MS.map { "within_${it}ms" } + "slower"
private val SUMS = COLUMNS.joinToString { "SUM($it)" }

/**
 * Counts responses by the hour and the route, by the class of their status and by how long they
 * took, and keeps the last [KEPT]. The counts have a SQLite file of their own, because any write
 * to the main database makes the next backup run take and upload a whole snapshot.
 */
class RequestCounts(file: Path, private val now: () -> Instant = Instant::now) : Closeable {
    private data class Key(val hour: Long, val route: String)

    private val url = "jdbc:sqlite:$file"
    private var pending = HashMap<Key, IntArray>()
    private val flushing = Any()

    init {
        DriverManager.getConnection(url).use { connection ->
            connection.createStatement().use {
                it.execute(
                    """
                    CREATE TABLE IF NOT EXISTS route_counts (
                        hour INTEGER NOT NULL,
                        route TEXT NOT NULL,
                        ${COLUMNS.joinToString { column -> "$column INTEGER NOT NULL" }},
                        PRIMARY KEY (hour, route)
                    )
                    """,
                )
            }
        }
    }

    fun record(route: String, status: Int, millis: Double) {
        val statusClass = when {
            status >= 500 -> 2
            status >= 400 -> 1
            else -> 0
        }
        val bucket = LATENCY_BOUNDS_MS.indexOfFirst { millis <= it }.takeIf { it >= 0 } ?: LATENCY_BOUNDS_MS.size
        val key = Key(now().truncatedTo(ChronoUnit.HOURS).epochSecond, route)
        synchronized(this) {
            val counts = pending.getOrPut(key) { IntArray(COLUMNS.size) }
            counts[statusClass]++
            counts[STATUS_CLASSES + bucket]++
        }
    }

    /** Moves what [record] collected into the file, and drops the hours that are no longer kept. */
    fun flush() = synchronized(flushing) {
        // One flush at a time, so a read that follows its own flush also sees the batch an earlier
        // flush took and has yet to write. `record` never waits for the file.
        val batch = synchronized(this) { pending.also { pending = HashMap() } }
        try {
            write(batch)
        } catch (e: Exception) {
            // The file may only be busy, so the next flush writes these counts again.
            synchronized(this) {
                for ((key, counts) in batch) {
                    val kept = pending.getOrPut(key) { IntArray(COLUMNS.size) }
                    counts.forEachIndexed { column, count -> kept[column] += count }
                }
            }
            throw e
        }
    }

    private fun write(batch: Map<Key, IntArray>) {
        DriverManager.getConnection(url).use { connection ->
            connection.autoCommit = false
            connection.prepareStatement(
                """
                INSERT INTO route_counts (hour, route, ${COLUMNS.joinToString()})
                VALUES (?, ?, ${COLUMNS.joinToString { "?" }})
                ON CONFLICT (hour, route) DO UPDATE SET ${COLUMNS.joinToString { "$it = $it + excluded.$it" }}
                """,
            ).use { add ->
                for ((key, counts) in batch) {
                    add.setLong(1, key.hour)
                    add.setString(2, key.route)
                    counts.forEachIndexed { column, count -> add.setInt(column + 3, count) }
                    add.addBatch()
                }
                add.executeBatch()
            }
            connection.prepareStatement("DELETE FROM route_counts WHERE hour < ?").use { drop ->
                drop.setLong(1, now().minus(KEPT).epochSecond)
                drop.executeUpdate()
            }
            connection.commit()
        }
    }

    /**
     * The hours that began from [since] to [until], up to the response sent just before this call
     * and without a bound where null: the hours that had a request, of [route] alone when given,
     * and each route's total over the same hours.
     */
    fun recent(since: Instant? = null, until: Instant? = null, route: String? = null): RequestCountsResponse {
        flush()
        val hours = arrayOf<Any>(since?.epochSecond ?: Long.MIN_VALUE, until?.epochSecond ?: Long.MAX_VALUE)
        return DriverManager.getConnection(url).use { connection ->
            // One transaction, so that a flush between the two reads cannot make the routes' totals
            // differ from the hours'.
            connection.autoCommit = false
            fun <T> rows(select: String, vararg values: Any, row: (ResultSet, IntArray) -> T) =
                connection.prepareStatement(select).use { statement ->
                    values.forEachIndexed { index, value -> statement.setObject(index + 1, value) }
                    statement.executeQuery().use { result ->
                        buildList {
                            while (result.next()) {
                                add(row(result, IntArray(COLUMNS.size) { result.getInt(it + 2) }))
                            }
                        }
                    }
                }
            RequestCountsResponse(
                latencyBoundsMs = LATENCY_BOUNDS_MS,
                requestCounts = rows(
                    "SELECT hour, $SUMS FROM route_counts WHERE hour BETWEEN ? AND ?" +
                        (if (route == null) "" else " AND route = ?") + " GROUP BY hour ORDER BY hour",
                    *hours,
                    *listOfNotNull(route).toTypedArray(),
                ) { result, counts ->
                    RequestCount(
                        hour = Instant.ofEpochSecond(result.getLong(1)).toString(),
                        succeeded = counts[0],
                        clientErrors = counts[1],
                        serverErrors = counts[2],
                        latency = counts.drop(STATUS_CLASSES),
                    )
                },
                routes = rows(
                    "SELECT route, $SUMS FROM route_counts WHERE hour BETWEEN ? AND ? GROUP BY route ORDER BY route",
                    *hours,
                ) { result, counts ->
                    RouteRequestCount(
                        route = result.getString(1),
                        succeeded = counts[0],
                        clientErrors = counts[1],
                        serverErrors = counts[2],
                        latency = counts.drop(STATUS_CLASSES),
                    )
                },
            )
        }
    }

    override fun close() = flush()

    companion object {
        val KEPT: Duration = Duration.ofDays(30)
    }
}

/**
 * User-Agent of the monitor Worker's checks of the site (edge/monitor-worker.js). Counting them
 * would add 12 requests to every hour.
 */
const val MONITOR_USER_AGENT = "noodle-map-monitor"

/** The dashboard's reads are left out of the counts: one that refreshes would draw its own traffic. */
val DASHBOARD_ROUTES = setOf("GET /api/v1/auth/admin/request-counts", "GET /api/v1/auth/admin/monitoring")

/** A request that no route took. Its path is not kept: anyone can send any number of them. */
const val UNMATCHED_ROUTE = "unmatched"

private val StartedAt = AttributeKey<Long>("RequestCountingStartedAt")
private val MatchedRoute = AttributeKey<String>("RequestCountingMatchedRoute")
private val METHOD_SELECTOR = Regex("""^(.*)/\(method:([A-Z]+)\)$""")

class RequestCountingConfig {
    lateinit var counts: RequestCounts
}

/**
 * Records every /api/v1 response once it is sent, so with the status other plugins left it with,
 * under its route's template and with the time since the call began.
 */
val RequestCounting = createApplicationPlugin("RequestCounting", ::RequestCountingConfig) {
    val counts = pluginConfig.counts
    on(CallSetup) { call -> call.attributes.put(StartedAt, System.nanoTime()) }
    on(MonitoringEvent(RoutingRoot.RoutingCallStarted)) { call ->
        // Ktor prints a route as `/api/v1/shops/{id}/(method:GET)`.
        val route = call.pipelineCall.route.toString()
        call.attributes.put(MatchedRoute, METHOD_SELECTOR.replace(route, "$2 $1"))
    }
    on(ResponseSent) { call ->
        val route = call.attributes.getOrNull(MatchedRoute) ?: UNMATCHED_ROUTE
        if (call.request.path().startsWith("/api/v1/") && route !in DASHBOARD_ROUTES &&
            call.request.userAgent() != MONITOR_USER_AGENT
        ) {
            counts.record(
                route,
                call.response.status()?.value ?: 200,
                (System.nanoTime() - call.attributes[StartedAt]) / 1_000_000.0,
            )
        }
    }
}
