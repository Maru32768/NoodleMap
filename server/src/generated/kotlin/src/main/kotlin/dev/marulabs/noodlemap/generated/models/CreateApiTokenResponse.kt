package dev.marulabs.noodlemap.generated.models

import kotlin.String
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
public data class CreateApiTokenResponse(
  /**
   * Raw Bearer token, returned once on creation and never stored in plaintext.
   */
  @SerialName("token")
  public val token: String,
  /**
   * A short-lived admin Bearer token scoped to shop registration and updates. `id` is not the raw
   * token.
   */
  @SerialName("apiToken")
  public val apiToken: ApiToken,
)
