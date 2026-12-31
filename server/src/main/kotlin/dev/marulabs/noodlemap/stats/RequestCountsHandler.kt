package dev.marulabs.noodlemap.stats

import dev.marulabs.noodlemap.auth.SessionService
import dev.marulabs.noodlemap.errors.DomainException
import dev.marulabs.noodlemap.generated.controllers.ApiV1AuthAdminRequestCountsController
import dev.marulabs.noodlemap.generated.controllers.TypedApplicationCall
import dev.marulabs.noodlemap.generated.models.RequestCountsResponse
import java.time.Instant
import java.time.format.DateTimeParseException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

class RequestCountsHandler(
    private val sessions: SessionService,
    private val counts: RequestCounts,
) : ApiV1AuthAdminRequestCountsController {
    override suspend fun listRequestCounts(
        since: String?,
        until: String?,
        route: String?,
        call: TypedApplicationCall<RequestCountsResponse>,
    ) {
        sessions.requireAdmin(call)
        val first = since?.let { instant("since", it) }
        val last = until?.let { instant("until", it) }
        call.respondTyped(withContext(Dispatchers.IO) { counts.recent(first, last, route) })
    }

    private fun instant(name: String, value: String) = try {
        Instant.parse(value)
    } catch (_: DateTimeParseException) {
        throw DomainException.InvalidRequest("invalid $name")
    }
}
