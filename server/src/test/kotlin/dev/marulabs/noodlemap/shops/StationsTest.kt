package dev.marulabs.noodlemap.shops

import dev.marulabs.noodlemap.generated.models.NearestStation
import io.kotest.assertions.throwables.shouldThrow
import io.kotest.assertions.withClue
import io.kotest.matchers.shouldBe
import java.nio.file.Path
import java.sql.DriverManager
import kotlin.math.cos
import kotlin.math.roundToInt
import kotlin.math.sqrt
import kotlin.random.Random
import org.junit.jupiter.api.Test
import org.sqlite.SQLiteConfig

class StationsTest {

    private fun linearNearest(stations: List<Station>, lat: Double, lng: Double): NearestStation? {
        val cosLat = cos(Math.toRadians(lat))
        var best: Station? = null
        var bestSquared = Double.MAX_VALUE
        for (s in stations) {
            val dLat = s.lat - lat
            val dLng = (s.lng - lng) * cosLat
            val squared = dLat * dLat + dLng * dLng
            if (squared < bestSquared) {
                best = s
                bestSquared = squared
            }
        }
        val meters = Math.toRadians(sqrt(bestSquared)) * EARTH_RADIUS_METERS
        if (best == null || meters > MAX_DISTANCE_METERS) return null
        return NearestStation(name = best.name, distanceMeters = meters.roundToInt())
    }

    @Test
    fun `matches linear scan across seed shops, station coordinates, cell boundaries, and random points`() {
        val stations = loadStations()
        val points = ArrayList<Pair<Double, Double>>(stations.size + 4_500)

        val seed = Path.of("../db/default.db").toAbsolutePath()
        val readOnly = SQLiteConfig().apply { setReadOnly(true) }.toProperties()
        DriverManager.getConnection("jdbc:sqlite:$seed", readOnly).use { conn ->
            conn.createStatement().use { st ->
                st.executeQuery("SELECT lat, lng FROM shops").use { rs ->
                    while (rs.next()) points += rs.getDouble(1) to rs.getDouble(2)
                }
            }
        }

        for (s in stations) {
            points += s.lat to s.lng
        }

        val boundaryOffsets = listOf(-0.044966, -1e-9, 0.0, 1e-9, 0.044966)
        for (baseLat in listOf(26.20, 34.70, 35.65, 35.70, 43.05, 45.40)) {
            for (baseLng in listOf(127.65, 135.50, 139.70, 139.75, 141.35)) {
                for (dLat in boundaryOffsets) {
                    for (dLng in boundaryOffsets) {
                        points += (baseLat + dLat) to (baseLng + dLng)
                    }
                }
            }
        }

        val rng = Random(42)
        repeat(2_000) {
            val lat = rng.nextDouble(24.0, 47.0)
            val lng = rng.nextDouble(122.0, 148.0)
            points += lat to lng
        }

        for ((lat, lng) in points) {
            withClue("lat=$lat, lng=$lng") {
                Stations.nearest(lat, lng) shouldBe linearNearest(stations, lat, lng)
            }
        }
    }

    @Test
    fun `tie-breaks duplicate-coordinate and equidistant stations by CSV order`() {
        // Actual duplicate-coordinate pairs in stations.csv.
        Stations.nearest(40.23220, 140.36967) shouldBe NearestStation(name = "鷹ノ巣", distanceMeters = 0)
        Stations.nearest(32.21614, 130.75382) shouldBe NearestStation(name = "人吉", distanceMeters = 0)

        // East has csvOrder 0 while West has csvOrder 1; sorting a band by longitude visits West first,
        // so the midpoint must still pick East to preserve CSV-order tie-breaking.
        val eastFirst = listOf(
            Station(csvOrder = 0, name = "East", lat = 35.0, lng = 140.01),
            Station(csvOrder = 1, name = "West", lat = 35.0, lng = 139.99),
        )
        val index = StationIndex(eastFirst)
        index.nearest(35.0, 140.00) shouldBe linearNearest(eastFirst, 35.0, 140.00)
        index.nearest(35.0, 140.00)?.name shouldBe "East"
    }

    @Test
    fun `enforces the 5 km cutoff across latitude band boundaries, longitude windows, and negative bands`() {
        val fiveKmDegrees = Math.toDegrees(MAX_DISTANCE_METERS / EARTH_RADIUS_METERS)

        // Crosses the 35.05 latitude band boundary and sits at the edge of the sorted longitude window.
        val boundaryStations = listOf(Station(csvOrder = 0, name = "Boundary", lat = 35.0499, lng = 139.0499))
        val boundaryIndex = StationIndex(boundaryStations)
        val insideLat = 35.0499 + fiveKmDegrees * 0.99999
        val outsideLat = 35.0499 + fiveKmDegrees * 1.00001
        boundaryIndex.nearest(insideLat, 139.0499) shouldBe NearestStation(name = "Boundary", distanceMeters = 5000)
        boundaryIndex.nearest(outsideLat, 139.0499) shouldBe null

        val cosLat = cos(Math.toRadians(35.0499))
        val insideLng = 139.0499 + (fiveKmDegrees * 0.99999) / cosLat
        val outsideLng = 139.0499 + (fiveKmDegrees * 1.00001) / cosLat
        boundaryIndex.nearest(35.0499, insideLng) shouldBe NearestStation(name = "Boundary", distanceMeters = 5000)
        boundaryIndex.nearest(35.0499, outsideLng) shouldBe null

        // Crosses 0.0 into negative latitude bands and negative longitudes.
        val originStations = listOf(Station(csvOrder = 0, name = "Origin", lat = -0.001, lng = -0.001))
        val originIndex = StationIndex(originStations)
        originIndex.nearest(0.01, 0.01) shouldBe linearNearest(originStations, 0.01, 0.01)
    }

    @Test
    fun `handles empty index, poles, out-of-bounds queries, non-finite inputs, and invalid station coordinates`() {
        val empty = StationIndex(emptyList())
        empty.nearest(35.68, 139.76) shouldBe null

        for (bad in listOf(Double.NaN, Double.POSITIVE_INFINITY, Double.NEGATIVE_INFINITY, Double.MAX_VALUE, -Double.MAX_VALUE)) {
            Stations.nearest(bad, 139.76) shouldBe null
            Stations.nearest(35.68, bad) shouldBe null
            Stations.nearest(bad, bad) shouldBe null
        }

        val polarStations = listOf(
            Station(csvOrder = 0, name = "NorthPole", lat = 90.0, lng = 0.0),
            Station(csvOrder = 1, name = "HighArctic", lat = 89.99, lng = -120.0),
            Station(csvOrder = 2, name = "Antimeridian", lat = 35.0, lng = 180.0),
        )
        val polarIndex = StationIndex(polarStations)
        for ((lat, lng) in listOf(
            90.0 to 180.0,
            89.99 to -115.0,
            35.0 to 179.98,
            35.0 to -179.98,
            -89.99 to 0.0,
        )) {
            polarIndex.nearest(lat, lng) shouldBe linearNearest(polarStations, lat, lng)
        }

        shouldThrow<IllegalArgumentException> {
            StationIndex(listOf(Station(0, "BadLat", 90.1, 139.0)))
        }
        shouldThrow<IllegalArgumentException> {
            StationIndex(listOf(Station(0, "BadLng", 35.0, -180.1)))
        }
        shouldThrow<IllegalArgumentException> {
            StationIndex(listOf(Station(0, "NaNStation", Double.NaN, 139.0)))
        }
    }
}
