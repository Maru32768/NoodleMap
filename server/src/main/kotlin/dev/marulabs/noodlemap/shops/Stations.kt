package dev.marulabs.noodlemap.shops

import dev.marulabs.noodlemap.generated.models.NearestStation
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

internal const val EARTH_RADIUS_METERS = 6_371_000.0
internal const val MAX_DISTANCE_METERS = 5_000.0
private const val BAND_DEGREES = 0.05

// Padded slightly so floating-point rounding in band/longitude bounds cannot drop a station within 5 km.
private val SEARCH_RADIUS_DEGREES = Math.toDegrees(MAX_DISTANCE_METERS / EARTH_RADIUS_METERS) * 1.001

internal class Station(val csvOrder: Int, val name: String, val lat: Double, val lng: Double)

internal fun loadStations(): List<Station> {
    val stream = checkNotNull(Stations::class.java.getResourceAsStream("/stations.csv")) { "stations.csv missing" }
    return stream.bufferedReader(Charsets.UTF_8).useLines { lines ->
        lines.drop(1).mapIndexed { index, line ->
            val (name, lat, lng) = line.split(',')
            Station(index, name, lat.toDouble(), lng.toDouble())
        }.toList()
    }
}

private fun latBand(lat: Double): Int = floor(lat / BAND_DEGREES).toInt()

private fun firstAtLeast(band: Array<Station>, minLng: Double): Int {
    var low = 0
    var high = band.size
    while (low < high) {
        val mid = (low + high) ushr 1
        if (band[mid].lng < minLng) low = mid + 1 else high = mid
    }
    return low
}

internal class StationIndex(stations: List<Station>) {
    private val minLat: Double
    private val maxLat: Double
    private val minLatBand: Int
    private val bands: Array<Array<Station>>

    init {
        stations.forEach {
            require(it.lat in -90.0..90.0 && it.lng in -180.0..180.0) { "Invalid station coordinates: ${it.name}" }
        }
        if (stations.isEmpty()) {
            minLat = 0.0
            maxLat = -1.0
            minLatBand = 0
            bands = emptyArray()
        } else {
            minLat = stations.minOf { it.lat }
            maxLat = stations.maxOf { it.lat }
            val grouped = stations.groupBy { latBand(it.lat) }
            minLatBand = grouped.keys.min()
            val maxLatBand = grouped.keys.max()
            bands = Array(maxLatBand - minLatBand + 1) { offset ->
                grouped[minLatBand + offset]
                    ?.sortedBy { it.lng }
                    ?.toTypedArray()
                    ?: emptyArray()
            }
        }
    }

    fun nearest(lat: Double, lng: Double): NearestStation? {
        if (!lat.isFinite() || !lng.isFinite() || bands.isEmpty()) return null
        if (lat + SEARCH_RADIUS_DEGREES < minLat || lat - SEARCH_RADIUS_DEGREES > maxLat) return null

        val fromBand = max(minLatBand, latBand(lat - SEARCH_RADIUS_DEGREES))
        val toBand = min(minLatBand + bands.lastIndex, latBand(lat + SEARCH_RADIUS_DEGREES))
        val cosLat = cos(Math.toRadians(lat))
        val maxLngDegrees = SEARCH_RADIUS_DEGREES / abs(cosLat)
        val minLng = lng - maxLngDegrees
        val maxLng = lng + maxLngDegrees

        var best: Station? = null
        var bestSquared = Double.POSITIVE_INFINITY
        for (bandIndex in fromBand..toBand) {
            val band = bands[bandIndex - minLatBand]
            var i = firstAtLeast(band, minLng)
            while (i < band.size) {
                val s = band[i++]
                if (s.lng > maxLng) break
                val dLat = s.lat - lat
                val dLng = (s.lng - lng) * cosLat
                val squared = dLat * dLat + dLng * dLng
                if (squared < bestSquared || (best != null && squared == bestSquared && s.csvOrder < best.csvOrder)) {
                    best = s
                    bestSquared = squared
                }
            }
        }
        if (best == null) return null
        // Equirectangular distance: well under 1% off at the 5 km scale this is used for.
        val meters = Math.toRadians(sqrt(bestSquared)) * EARTH_RADIUS_METERS
        if (meters > MAX_DISTANCE_METERS) return null
        return NearestStation(name = best.name, distanceMeters = meters.roundToInt())
    }
}

/** Stations from 国土数値情報 鉄道データ, built by `db/generate_stations.py`. */
object Stations {
    private val index: StationIndex by lazy { StationIndex(loadStations()) }

    /** The station closest in a straight line, or null when none is within 5 km. */
    fun nearest(lat: Double, lng: Double): NearestStation? = index.nearest(lat, lng)
}
