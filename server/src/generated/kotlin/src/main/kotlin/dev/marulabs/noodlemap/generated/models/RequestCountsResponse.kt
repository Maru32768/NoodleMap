package dev.marulabs.noodlemap.generated.models

import kotlin.collections.List
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
public data class RequestCountsResponse(
  /**
   * The hours of the last 30 days that had a request, oldest first.
   */
  @SerialName("requestCounts")
  public val requestCounts: List<RequestCount>,
)
