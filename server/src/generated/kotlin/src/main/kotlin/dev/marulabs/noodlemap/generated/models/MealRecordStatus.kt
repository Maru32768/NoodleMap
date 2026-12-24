package dev.marulabs.noodlemap.generated.models

import kotlin.String
import kotlin.collections.Map
import kotlinx.serialization.SerialName

/**
 * Publication status of a meal record. Drafts are visible only to the admin and excluded from
 * public shop counts, covers, and OGP.
 */
public enum class MealRecordStatus(
  public val `value`: String,
) {
  @SerialName("draft")
  DRAFT("draft"),
  @SerialName("published")
  PUBLISHED("published"),
  ;

  override fun toString(): String = value

  public companion object {
    private val mapping: Map<String, MealRecordStatus> =
        entries.associateBy(MealRecordStatus::value)

    public fun fromValue(`value`: String): MealRecordStatus? = mapping[value]
  }
}
