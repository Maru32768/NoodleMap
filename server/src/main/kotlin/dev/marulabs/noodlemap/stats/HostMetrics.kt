package dev.marulabs.noodlemap.stats

import dev.marulabs.noodlemap.generated.models.HostMetric
import dev.marulabs.noodlemap.generated.models.HostUsage
import java.nio.file.Files
import java.nio.file.Path
import java.sql.DriverManager
import java.time.Instant
import java.time.temporal.ChronoUnit

private val MEMINFO_LINE = Regex("""^(\w+):\s+(\d+) kB$""")
private val SPACES = Regex(" +")

/**
 * Samples how much of the host's CPU, memory, swap and disks is in use, and keeps each hour's mean
 * and peak for as long as the request counts, in their file. A container reads the host's figures
 * from [proc], not its own, and a disk's from any directory on it. A figure that cannot be read is
 * left out of the sample, as all of [proc] is on a machine without it.
 */
class HostMetrics(
    file: Path,
    private val disks: Map<HostMetric, Path>,
    private val proc: Path = Path.of("/proc"),
    private val now: () -> Instant = Instant::now,
) {
    private val url = "jdbc:sqlite:$file"

    /** The busy and the total processor time at the last sample, in ticks since boot. */
    private var processorTime: Pair<Long, Long>? = null

    init {
        DriverManager.getConnection(url).use { connection ->
            connection.createStatement().use {
                it.execute(
                    """
                    CREATE TABLE IF NOT EXISTS host_hours (
                        hour INTEGER NOT NULL,
                        metric TEXT NOT NULL,
                        samples INTEGER NOT NULL,
                        total REAL NOT NULL,
                        peak REAL NOT NULL,
                        PRIMARY KEY (hour, metric)
                    )
                    """,
                )
            }
        }
    }

    /** Takes one sample and drops the hours that are no longer kept. One caller at a time. */
    fun sample() {
        // Read once, so that a sample taken as the hour turns goes into one hour whole.
        val at = now()
        val percents = buildMap {
            cpu()?.let { put(HostMetric.CPU, it) }
            val kilobytes = lines("meminfo").mapNotNull { MEMINFO_LINE.matchEntire(it)?.destructured }
                .associate { (name, value) -> name to value.toLong() }
            used(kilobytes["MemTotal"], kilobytes["MemAvailable"])?.let { put(HostMetric.MEMORY, it) }
            used(kilobytes["SwapTotal"], kilobytes["SwapFree"])?.let { put(HostMetric.SWAP, it) }
            for ((metric, directory) in disks) disk(directory)?.let { put(metric, it) }
        }
        DriverManager.getConnection(url).use { connection ->
            connection.autoCommit = false
            connection.prepareStatement(
                """
                INSERT INTO host_hours (hour, metric, samples, total, peak) VALUES (?, ?, 1, ?, ?)
                ON CONFLICT (hour, metric) DO UPDATE
                SET samples = samples + 1, total = total + excluded.total, peak = max(peak, excluded.peak)
                """,
            ).use { add ->
                for ((metric, percent) in percents) {
                    add.setLong(1, at.truncatedTo(ChronoUnit.HOURS).epochSecond)
                    add.setString(2, metric.value)
                    add.setDouble(3, percent)
                    add.setDouble(4, percent)
                    add.addBatch()
                }
                add.executeBatch()
            }
            connection.prepareStatement("DELETE FROM host_hours WHERE hour < ?").use { drop ->
                drop.setLong(1, at.minus(RequestCounts.KEPT).epochSecond)
                drop.executeUpdate()
            }
            connection.commit()
        }
    }

    /** The hours that began from [since] to [until], without a bound where null, oldest first. */
    fun recent(since: Instant? = null, until: Instant? = null): List<HostUsage> =
        DriverManager.getConnection(url).use { connection ->
            connection.prepareStatement(
                """
                SELECT hour, metric, samples, ROUND(total / samples, 2), ROUND(peak, 2) FROM host_hours
                WHERE hour BETWEEN ? AND ? ORDER BY hour, metric
                """,
            ).use { statement ->
                statement.setLong(1, since?.epochSecond ?: Long.MIN_VALUE)
                statement.setLong(2, until?.epochSecond ?: Long.MAX_VALUE)
                statement.executeQuery().use { result ->
                    buildList {
                        while (result.next()) {
                            add(
                                HostUsage(
                                    hour = Instant.ofEpochSecond(result.getLong(1)).toString(),
                                    metric = result.getString(2),
                                    samples = result.getInt(3),
                                    average = result.getDouble(4),
                                    peak = result.getDouble(5),
                                ),
                            )
                        }
                    }
                }
            }
        }

    private fun lines(name: String) = runCatching { Files.readAllLines(proc.resolve(name)) }.getOrDefault(emptyList())

    /** Percent of the time since the last sample that the processors were busy; null for the first sample. */
    private fun cpu(): Double? {
        // `cpu  user nice system idle iowait irq softirq steal guest guest_nice`, all processors
        // together. Guest time is already part of user time.
        val ticks = lines("stat").firstOrNull { it.startsWith("cpu ") }
            ?.split(SPACES)?.drop(1)?.take(8)?.map { it.toLongOrNull() ?: return null }
        if (ticks == null || ticks.size < 5) return null
        val total = ticks.sum()
        val busy = total - ticks[3] - ticks[4]
        val last = processorTime
        processorTime = busy to total
        return last?.takeIf { total > it.second }?.let { (busy - it.first) * 100.0 / (total - it.second) }
    }

    /** Percent of [total] that is not [free]; null when either is unknown or there is nothing to use. */
    private fun used(total: Long?, free: Long?) =
        if (total == null || free == null || total <= 0) null else (total - free) * 100.0 / total

    private fun disk(directory: Path) = runCatching {
        val store = Files.getFileStore(directory)
        // As `df` has it, so that the figure is the one monitor.sh alerts on: the space kept for
        // root is neither in use nor free.
        val inUse = store.totalSpace - store.unallocatedSpace
        (inUse * 100.0 / (inUse + store.usableSpace)).takeIf { it.isFinite() }
    }.getOrNull()
}
