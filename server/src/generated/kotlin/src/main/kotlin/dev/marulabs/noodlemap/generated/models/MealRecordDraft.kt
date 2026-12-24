package dev.marulabs.noodlemap.generated.models

import kotlin.Double
import kotlin.Int
import kotlin.String
import kotlin.collections.List
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * An unpublished draft of a 食べた記録 stored separately from published meal records and public images.
 * Admin only.
 */
@Serializable
public data class MealRecordDraft(
  /**
   * UUID serialized as a string.
   */
  @SerialName("id")
  public val id: String,
  @SerialName("shops")
  public val shops: List<MealRecordShop>,
  @SerialName("venueName")
  public val venueName: String? = null,
  /**
   * Eating date as an ISO 8601 calendar date (YYYY-MM-DD). Absent when unknown.
   */
  @SerialName("eatenOn")
  public val eatenOn: String? = null,
  @SerialName("menuItems")
  public val menuItems: List<MenuItem>,
  @SerialName("totalPrice")
  public val totalPrice: Int? = null,
  /**
   * 0 to 100. Absent when not rated.
   */
  @SerialName("rate")
  public val rate: Double? = null,
  /**
   * Selected shops whose own お気に入り度 will be updated to rate upon publish.
   */
  @SerialName("rateShopIds")
  public val rateShopIds: List<String>,
  @SerialName("publicNote")
  public val publicNote: String? = null,
  @SerialName("privateNote")
  public val privateNote: String? = null,
  /**
   * Private draft images served via the admin-only image route in display order.
   */
  @SerialName("images")
  public val images: List<MealRecordImage>,
)
