package dev.marulabs.noodlemap.stats

import dev.marulabs.noodlemap.auth.SessionService
import dev.marulabs.noodlemap.generated.controllers.ApiV1AuthAdminRequestCountsController
import dev.marulabs.noodlemap.generated.controllers.TypedApplicationCall
import dev.marulabs.noodlemap.generated.models.RequestCountsResponse
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

class RequestCountsHandler(
    private val sessions: SessionService,
    private val counts: RequestCounts,
) : ApiV1AuthAdminRequestCountsController {
    override suspend fun listRequestCounts(call: TypedApplicationCall<RequestCountsResponse>) {
        sessions.requireAdmin(call)
        call.respondTyped(RequestCountsResponse(requestCounts = withContext(Dispatchers.IO) { counts.recent() }))
    }
}
