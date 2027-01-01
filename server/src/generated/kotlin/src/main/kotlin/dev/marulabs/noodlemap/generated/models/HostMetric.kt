package dev.marulabs.noodlemap.generated.models

import kotlin.String
import kotlin.collections.Map
import kotlinx.serialization.SerialName

public enum class HostMetric(
  public val `value`: String,
) {
  @SerialName("cpu")
  CPU("cpu"),
  @SerialName("memory")
  MEMORY("memory"),
  @SerialName("swap")
  SWAP("swap"),
  @SerialName("rootDisk")
  ROOT_DISK("rootDisk"),
  @SerialName("dataDisk")
  DATA_DISK("dataDisk"),
  ;

  override fun toString(): String = value

  public companion object {
    private val mapping: Map<String, HostMetric> = entries.associateBy(HostMetric::value)

    public fun fromValue(`value`: String): HostMetric? = mapping[value]
  }
}
