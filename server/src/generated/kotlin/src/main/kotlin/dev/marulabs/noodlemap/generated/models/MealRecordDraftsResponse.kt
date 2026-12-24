package dev.marulabs.noodlemap.generated.models

import kotlin.collections.List
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
public data class MealRecordDraftsResponse(
  @SerialName("drafts")
  public val drafts: List<MealRecordDraft>,
)
