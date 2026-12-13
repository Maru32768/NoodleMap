package dev.marulabs.noodlemap.generated.models

import kotlin.String
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * A short-lived admin Bearer token scoped to shop registration and updates. `id` is not the raw
 * token.
 */
@Serializable
public data class ApiToken(
  /**
   * UUID serialized as a string.
   */
  @SerialName("id")
  public val id: String,
  @SerialName("name")
  public val name: String,
  /**
   * Leading characters of the raw token for identification, never the full secret.
   */
  @SerialName("tokenPrefix")
  public val tokenPrefix: String,
  /**
   * Creation time, ISO 8601 UTC.
   */
  @SerialName("createdAt")
  public val createdAt: String,
  /**
   * Most recent use time, ISO 8601 UTC. Absent until used.
   */
  @SerialName("lastUsedAt")
  public val lastUsedAt: String? = null,
  /**
   * Expiration time (24 hours after creation), ISO 8601 UTC.
   */
  @SerialName("expiresAt")
  public val expiresAt: String,
)
