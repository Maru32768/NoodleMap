package dev.marulabs.noodlemap.generated.models

import kotlin.String
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
public data class CreateApiTokenRequest(
  /**
   * Optional label for this token, trimmed. Defaults to MCPトークン when omitted or blank.
   */
  @SerialName("name")
  public val name: String? = null,
)
