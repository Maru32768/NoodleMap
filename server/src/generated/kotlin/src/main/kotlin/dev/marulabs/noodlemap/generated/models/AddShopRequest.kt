package dev.marulabs.noodlemap.generated.models

import kotlin.Double
import kotlin.String
import kotlin.collections.List
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
public data class AddShopRequest(
  /**
   * The shop name must contain a character other than whitespace or U+FEFF.
   */
  @SerialName("name")
  public val name: String,
  @SerialName("nameKana")
  public val nameKana: String? = null,
  @SerialName("lat")
  public val lat: Double,
  @SerialName("lng")
  public val lng: Double,
  @SerialName("address")
  public val address: String,
  @SerialName("openedAt")
  public val openedAt: String? = null,
  @SerialName("closedAt")
  public val closedAt: String? = null,
  /**
   * Omit when the shop has no 臨時休業.
   */
  @SerialName("temporaryClosure")
  public val temporaryClosure: TemporaryClosureInput? = null,
  /**
   * Omit when the 営業時間 are unknown.
   */
  @SerialName("businessHours")
  public val businessHours: BusinessHoursInput? = null,
  /**
   * Omit (or send a blank string) for a shop entered by hand. Must be unique among shops when set.
   */
  @SerialName("googlePlaceId")
  public val googlePlaceId: String? = null,
  @SerialName("category")
  public val category: CategorySlug,
  @SerialName("tagIds")
  public val tagIds: List<String>,
  /**
   * Omit when not set.
   */
  @SerialName("wishLevel")
  public val wishLevel: String? = null,
  /**
   * 公開メモ, trimmed. Omit (or send a blank string) for none.
   */
  @SerialName("publicNote")
  public val publicNote: String? = null,
  /**
   * At most 10 links. Array order only matters among links of the same type. Omit for none.
   */
  @SerialName("links")
  public val links: List<ShopLinkInput>? = null,
)
