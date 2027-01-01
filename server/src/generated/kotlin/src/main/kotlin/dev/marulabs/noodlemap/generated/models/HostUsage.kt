package dev.marulabs.noodlemap.generated.models

import kotlin.Double
import kotlin.Int
import kotlin.String
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * How much of one resource of the server's host was in use within one hour, from a sample a minute.
 */
@Serializable
public data class HostUsage(
  /**
   * Start of the hour, ISO 8601 UTC.
   */
  @SerialName("hour")
  public val hour: String,
  /**
   * `cpu` is the time the processors were busy, `memory` the memory that is not available to
   * programs, `swap` the swap in use, and `rootDisk` and `dataDisk` the space in use on the boot disk
   * and on the disk that holds the database.
   */
  @SerialName("metric")
  public val metric: String,
  /**
   * The samples taken in the hour: one a minute, and one more each time the server started.
   */
  @SerialName("samples")
  public val samples: Int,
  /**
   * Mean of the samples, in percent.
   */
  @SerialName("average")
  public val average: Double,
  /**
   * Highest sample, in percent.
   */
  @SerialName("peak")
  public val peak: Double,
)
