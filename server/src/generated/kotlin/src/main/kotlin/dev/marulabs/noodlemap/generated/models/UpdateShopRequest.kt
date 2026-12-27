package dev.marulabs.noodlemap.generated.models

import kotlin.Boolean
import kotlin.Double
import kotlin.String
import kotlin.collections.List
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
public data class UpdateShopRequest(
  /**
   * The shop name must contain a character other than whitespace or U+FEFF.
   */
  @SerialName("name")
  public val name: String,
  /**
   * Omit to keep the stored reading (older clients); a blank string clears it.
   */
  @SerialName("nameKana")
  public val nameKana: String? = null,
  @SerialName("lat")
  public val lat: Double,
  @SerialName("lng")
  public val lng: Double,
  @SerialName("address")
  public val address: String,
  /**
   * Omit to clear the stored date (unlike other optional fields, which keep stored values when
   * omitted).
   */
  @SerialName("openedAt")
  public val openedAt: String? = null,
  /**
   * Omit to clear the stored date (unlike other optional fields, which keep stored values when
   * omitted).
   */
  @SerialName("closedAt")
  public val closedAt: String? = null,
  /**
   * Omit to keep the stored 臨時休業 (older clients); an object without startsOn clears it.
   */
  @SerialName("temporaryClosure")
  public val temporaryClosure: TemporaryClosureInput? = null,
  /**
   * Omit to keep the stored 営業時間 (older clients); an object without kind clears them.
   */
  @SerialName("businessHours")
  public val businessHours: BusinessHoursInput? = null,
  /**
   * Omit to keep the stored place id (older clients); a blank string clears it.
   */
  @SerialName("googlePlaceId")
  public val googlePlaceId: String? = null,
  @SerialName("category")
  public val category: CategorySlug,
  /**
   * Deprecated and ignored by the server: 食べた is derived from meal records. Older clients still
   * send it.
   */
  @SerialName("eaten")
  public val eaten: Boolean? = null,
  /**
   * Deprecated and ignored by the server: the shop's rate is set with setShopRate. Older clients
   * still send it.
   */
  @SerialName("rate")
  public val rate: Double? = null,
  @SerialName("tagIds")
  public val tagIds: List<String>,
  /**
   * Omit to keep the stored 気になる度 (older clients); an empty string clears it.
   */
  @SerialName("wishLevel")
  public val wishLevel: String? = null,
  /**
   * 公開メモ, trimmed. Omit to keep the stored one (older clients); a blank string clears it.
   */
  @SerialName("publicNote")
  public val publicNote: String? = null,
  /**
   * Omit to keep the stored links (older clients); an array replaces them all. Array order only
   * matters among links of the same type. At most 10.
   */
  @SerialName("links")
  public val links: List<ShopLinkInput>? = null,
)
