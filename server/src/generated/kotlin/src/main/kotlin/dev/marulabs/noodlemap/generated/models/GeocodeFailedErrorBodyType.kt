package dev.marulabs.noodlemap.generated.models

import kotlin.String
import kotlin.collections.Map
import kotlinx.serialization.SerialName

public enum class GeocodeFailedErrorBodyType(
  public val `value`: String,
) {
  @SerialName("geocode_failed")
  GEOCODE_FAILED("geocode_failed"),
  ;

  override fun toString(): String = value

  public companion object {
    private val mapping: Map<String, GeocodeFailedErrorBodyType> =
        entries.associateBy(GeocodeFailedErrorBodyType::value)

    public fun fromValue(`value`: String): GeocodeFailedErrorBodyType? = mapping[value]
  }
}
