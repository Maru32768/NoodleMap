package dev.marulabs.noodlemap.generated.models

import kotlin.String
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * The geocoding API request failed or returned an unusable response.
 */
@Serializable
public data class GeocodeFailedErrorBody(
  @SerialName("type")
  public val type: GeocodeFailedErrorBodyType,
  @SerialName("message")
  public val message: String? = null,
)
