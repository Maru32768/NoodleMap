package dev.marulabs.noodlemap.shops

import kotlin.math.asin
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt

internal const val MIN_PIN_SEPARATION_METERS = 5.0
private const val EARTH_RADIUS_M = 6_371_008.8
// 5 m along a meridian is ~0.000045 deg; 0.0001 deg (~11 m) safely encloses every shop within 5 m at any latitude.
internal const val PIN_SEPARATION_LAT_BOUND_DEGREES = 0.0001

internal fun haversineMeters(lat1: Double, lng1: Double, lat2: Double, lng2: Double): Double {
    val dLat = Math.toRadians(lat2 - lat1)
    val dLng = Math.toRadians(lng2 - lng1)
    val sinLat = sin(dLat / 2.0)
    val sinLng = sin(dLng / 2.0)
    val h = sinLat * sinLat + cos(Math.toRadians(lat1)) * cos(Math.toRadians(lat2)) * sinLng * sinLng
    return 2.0 * EARTH_RADIUS_M * asin(min(1.0, sqrt(h)))
}
