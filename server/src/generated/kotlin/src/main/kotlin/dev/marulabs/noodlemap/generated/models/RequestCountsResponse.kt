package dev.marulabs.noodlemap.generated.models

import kotlin.Int
import kotlin.collections.List
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
public data class RequestCountsResponse(
  /**
   * Upper bounds of the latency buckets in milliseconds, ascending.
   */
  @SerialName("latencyBoundsMs")
  public val latencyBoundsMs: List<Int>,
  /**
   * The hours that had a request, oldest first.
   */
  @SerialName("requestCounts")
  public val requestCounts: List<RequestCount>,
  /**
   * Every route that answered a request in those hours, whichever route was asked for.
   */
  @SerialName("routes")
  public val routes: List<RouteRequestCount>,
)
