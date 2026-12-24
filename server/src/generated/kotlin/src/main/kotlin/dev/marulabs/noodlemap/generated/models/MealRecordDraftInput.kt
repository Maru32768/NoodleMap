package dev.marulabs.noodlemap.generated.models

import kotlin.Double
import kotlin.String
import kotlin.collections.List
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * Draft input for an unpublished 食べた記録. May omit both shopIds and venueName.
 */
@Serializable
public data class MealRecordDraftInput(
  @SerialName("shopIds")
  public val shopIds: List<String>,
  /**
   * ISO 8601 calendar date (YYYY-MM-DD), no later than tomorrow. Omit when unknown.
   */
  @SerialName("eatenOn")
  public val eatenOn: String? = null,
  @SerialName("menuItems")
  public val menuItems: List<MenuItemInput>? = null,
  @SerialName("rate")
  public val rate: Double? = null,
  @SerialName("rateShopIds")
  public val rateShopIds: List<String>? = null,
  @SerialName("venueName")
  public val venueName: String? = null,
  @SerialName("publicNote")
  public val publicNote: String? = null,
  @SerialName("privateNote")
  public val privateNote: String? = null,
)
