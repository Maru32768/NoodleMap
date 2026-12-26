package dev.marulabs.noodlemap.common

import java.util.UUID

// UUID.fromString also accepts abbreviated groups, which may silently select a different resource.
private val uuidText = Regex("[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}")

internal fun normalizedUuid(raw: String?): String? =
    raw?.takeIf { it.length == 36 }?.lowercase()?.takeIf(uuidText::matches)

internal fun uuidOrNull(raw: String?): UUID? = normalizedUuid(raw)?.let(UUID::fromString)

// SQLite distinguishes case. A changed key could update a different row or revoke the wrong session.
internal fun storedUuidOrNull(raw: String?): UUID? = uuidOrNull(raw)?.takeIf { it.toString() == raw }
