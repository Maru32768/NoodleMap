package dev.marulabs.noodlemap.generated.models

import kotlin.Double
import kotlin.String
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
public data class GeocodeCandidate(
  /**
   * Matched address label returned by the GSI address search API.
   */
  @SerialName("title")
  public val title: String,
  @SerialName("lat")
  public val lat: Double,
  @SerialName("lng")
  public val lng: Double,
)
