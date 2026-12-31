package dev.marulabs.noodlemap.generated.models

import kotlin.Int
import kotlin.String
import kotlin.collections.List
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * The requests one route answered over the hours asked for.
 */
@Serializable
public data class RouteRequestCount(
  /**
   * Method and route template, such as `GET /api/v1/shops/{id}`; `unmatched` for requests that no
   * route took.
   */
  @SerialName("route")
  public val route: String,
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
