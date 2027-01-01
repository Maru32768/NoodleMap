package dev.marulabs.noodlemap.generated.models

import kotlin.collections.List
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
public data class MonitoringResponse(
  /**
   * The hours and metrics that had a sample, oldest hour first.
   */
  @SerialName("hostUsage")
  public val hostUsage: List<HostUsage>,
  /**
   * What the monitor outside the server has seen. Absent when no monitor is configured or it did
   * not answer.
   */
  @SerialName("monitor")
  public val monitor: MonitorHistory? = null,
)
