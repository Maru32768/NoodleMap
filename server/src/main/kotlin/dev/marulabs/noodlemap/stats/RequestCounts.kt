package dev.marulabs.noodlemap.stats

import dev.marulabs.noodlemap.generated.models.RequestCount
import io.ktor.server.application.createApplicationPlugin
import io.ktor.server.application.hooks.ResponseSent
import io.ktor.server.request.path
import io.ktor.server.request.userAgent
import java.io.Closeable
import java.nio.file.Path
import java.sql.DriverManager
import java.time.Duration
import java.time.Instant
import java.time.temporal.ChronoUnit

/**
 * Counts responses by the hour and keeps the last [KEPT]. The counts have a SQLite file of their
 * own, because any write to the main database makes the next backup run take and upload a whole
 * snapshot.
 */
class RequestCounts(file: Path, private val now: () -> Instant = Instant::now) : Closeable {
    private val url = "jdbc:sqlite:$file"
    private var pending = HashMap<Long, IntArray>()
    private val flushing = Any()

    init {
        DriverManager.getConnection(url).use { connection ->
            connection.createStatement().use {
                it.execute(
                    """
                    CREATE TABLE IF NOT EXISTS request_counts (
                        hour INTEGER PRIMARY KEY,
                        succeeded INTEGER NOT NULL,
                        client_errors INTEGER NOT NULL,
                        server_errors INTEGER NOT NULL
                    )
                    """,
                )
            }
        }
    }

    fun record(status: Int) {
        val column = when {
            status >= 500 -> 2
            status >= 400 -> 1
            else -> 0
        }
        val hour = now().truncatedTo(ChronoUnit.HOURS).epochSecond
        synchronized(this) { pending.getOrPut(hour) { IntArray(3) }[column]++ }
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
                for ((hour, counts) in batch) {
                    val kept = pending.getOrPut(hour) { IntArray(3) }
                    counts.forEachIndexed { column, count -> kept[column] += count }
                }
            }
            throw e
        }
    }

    private fun write(batch: Map<Long, IntArray>) {
        DriverManager.getConnection(url).use { connection ->
            connection.autoCommit = false
            connection.prepareStatement(
                """
                INSERT INTO request_counts (hour, succeeded, client_errors, server_errors) VALUES (?, ?, ?, ?)
                ON CONFLICT (hour) DO UPDATE SET
                    succeeded = succeeded + excluded.succeeded,
                    client_errors = client_errors + excluded.client_errors,
                    server_errors = server_errors + excluded.server_errors
                """,
            ).use { add ->
                for ((hour, counts) in batch) {
                    add.setLong(1, hour)
                    counts.forEachIndexed { column, count -> add.setInt(column + 2, count) }
                    add.addBatch()
                }
                add.executeBatch()
            }
            connection.prepareStatement("DELETE FROM request_counts WHERE hour < ?").use { drop ->
                drop.setLong(1, now().minus(KEPT).epochSecond)
                drop.executeUpdate()
            }
            connection.commit()
        }
    }

    /** The kept hours that had a request, oldest first, up to the response sent just before this call. */
    fun recent(): List<RequestCount> {
        flush()
        return DriverManager.getConnection(url).use { connection ->
            connection.createStatement().use { statement ->
                statement.executeQuery(
                    "SELECT hour, succeeded, client_errors, server_errors FROM request_counts ORDER BY hour",
                ).use { rows ->
                    buildList {
                        while (rows.next()) {
                            add(
                                RequestCount(
                                    hour = Instant.ofEpochSecond(rows.getLong(1)).toString(),
                                    succeeded = rows.getInt(2),
                                    clientErrors = rows.getInt(3),
                                    serverErrors = rows.getInt(4),
                                ),
                            )
                        }
                    }
                }
            }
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

class RequestCountingConfig {
    lateinit var counts: RequestCounts
}

/** Records every /api/v1 response once it is sent, so with the status other plugins left it with. */
val RequestCounting = createApplicationPlugin("RequestCounting", ::RequestCountingConfig) {
    val counts = pluginConfig.counts
    on(ResponseSent) { call ->
        if (call.request.path().startsWith("/api/v1/") && call.request.userAgent() != MONITOR_USER_AGENT) {
            counts.record(call.response.status()?.value ?: 200)
        }
    }
}
