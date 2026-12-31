package dev.marulabs.noodlemap.generated.models

import kotlin.Int
import kotlin.String
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * The /api/v1 requests that the server answered within one hour. The monitor's checks of the site
 * are left out.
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
)
