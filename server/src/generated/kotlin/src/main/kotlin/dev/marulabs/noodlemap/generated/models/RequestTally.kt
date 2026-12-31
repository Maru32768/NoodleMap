package dev.marulabs.noodlemap.generated.models

import kotlin.Int
import kotlin.collections.List
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
public data class RequestTally(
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
