package dev.marulabs.noodlemap.generated.models

import kotlin.Int
import kotlin.String
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * The monitor's checks of the site from outside within one hour, one every five minutes.
 */
@Serializable
public data class SiteChecks(
  /**
   * Start of the hour, ISO 8601 UTC.
   */
  @SerialName("hour")
  public val hour: String,
  @SerialName("total")
  public val total: Int,
  /**
   * The checks that did not get a 200 from the site.
   */
  @SerialName("failed")
  public val failed: Int,
)
