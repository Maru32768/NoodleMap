package dev.marulabs.noodlemap.generated.models

import kotlin.String
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * A problem that the monitor announced, from when it began to when it ended.
 */
@Serializable
public data class MonitorIncident(
  /**
   * Names the kind of problem, such as `disk-root` or `site`.
   */
  @SerialName("id")
  public val id: String,
  /**
   * The message that was announced when the problem began.
   */
  @SerialName("message")
  public val message: String,
  /**
   * When the problem was announced, ISO 8601 UTC.
   */
  @SerialName("from")
  public val from: String,
  /**
   * When its end was announced, ISO 8601 UTC. Absent while the problem lasts.
   */
  @SerialName("to")
  public val to: String? = null,
)
