package dev.marulabs.noodlemap.generated.models

import kotlin.String
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
public data class ShopLink(
  /**
   * The kind of a shop link. The order here is the display order of a shop's links.
   */
  @SerialName("type")
  public val type: ShopLinkType,
  /**
   * Display text. Absent when not set; clients fall back to the type name.
   */
  @SerialName("label")
  public val label: String? = null,
  @SerialName("url")
  public val url: String,
)
