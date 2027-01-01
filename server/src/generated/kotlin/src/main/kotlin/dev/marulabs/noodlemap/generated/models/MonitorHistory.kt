package dev.marulabs.noodlemap.generated.models

import kotlin.collections.List
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
public data class MonitorHistory(
  /**
   * The problems announced last, oldest first.
   */
  @SerialName("incidents")
  public val incidents: List<MonitorIncident>,
  /**
   * The hours of the last 30 days that had a check, oldest first.
   */
  @SerialName("siteChecks")
  public val siteChecks: List<SiteChecks>,
)
