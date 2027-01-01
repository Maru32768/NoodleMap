package dev.marulabs.noodlemap.generated.models

import kotlin.Int
import kotlin.String
import kotlin.collections.List
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * The /api/v1 requests that the server answered within one hour. The monitor's checks of the site
 * and the admin dashboard's own reads are left out.
 */
@Serializable
public data class RequestCount(
  /**
   * Start of the hour, ISO 8601 UTC.
   */
  @SerialName("hour")
  public val hour: String,
  /**
   * Responses with a status below 400.
   */
  @SerialName("succeeded")
  public val succeeded: Int,
  /**
   * Responses with a 4xx status.
   */
  @SerialName("clientErrors")
  public val clientErrors: Int,
  /**
   * Responses with a 5xx status.
   */
  @SerialName("serverErrors")
  public val serverErrors: Int,
  /**
   * The same responses by the time they took: one count for each bound in `latencyBoundsMs` (no
   * slower than it, slower than the bound before), then one for those slower than the last bound.
   */
  @SerialName("latency")
  public val latency: List<Int>,
)
