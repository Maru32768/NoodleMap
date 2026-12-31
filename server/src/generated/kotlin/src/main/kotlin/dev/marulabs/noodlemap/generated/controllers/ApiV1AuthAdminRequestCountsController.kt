package dev.marulabs.noodlemap.generated.controllers

import dev.marulabs.noodlemap.generated.models.RequestCountsResponse
import io.ktor.http.Headers
import io.ktor.http.Parameters
import io.ktor.server.application.call
import io.ktor.server.plugins.BadRequestException
import io.ktor.server.plugins.MissingRequestParameterException
import io.ktor.server.plugins.ParameterConversionException
import io.ktor.server.routing.Route
import io.ktor.server.routing.`get`
import io.ktor.util.converters.ConversionService
import io.ktor.util.converters.DefaultConversionService
import io.ktor.util.reflect.typeInfo
import kotlin.Any
import kotlin.String

public interface ApiV1AuthAdminRequestCountsController {
  /**
   * Counts and latencies of API requests by the hour, kept for 30 days. Cookie admin session only.
   *
   * Route is expected to respond with
   * [dev.marulabs.noodlemap.generated.models.RequestCountsResponse].
   * Use [dev.marulabs.noodlemap.generated.controllers.TypedApplicationCall.respondTyped] to send
   * the response.
   *
   * @param since Start of the first hour to cover, as an ISO 8601 UTC instant. From the oldest hour
   * kept when omitted.
   * @param until Start of the last hour to cover, as an ISO 8601 UTC instant. Up to the current
   * hour when omitted.
   * @param route Limits `requestCounts` to one route, named as in `routes`.
   * @param call Decorated ApplicationCall with additional typed respond methods
   */
  public suspend fun listRequestCounts(
    since: String?,
    until: String?,
    route: String?,
    call: TypedApplicationCall<RequestCountsResponse>,
  )

  public companion object {
    /**
     * Mounts all routes for the ApiV1AuthAdminRequestCounts resource
     *
     * - GET /api/v1/auth/admin/request-counts Counts and latencies of API requests by the hour,
     * kept for 30 days. Cookie admin session only.
     */
    public
        fun Route.apiV1AuthAdminRequestCountsRoutes(controller: ApiV1AuthAdminRequestCountsController) {
      `get`("/api/v1/auth/admin/request-counts") {
        val since = call.request.queryParameters.getTyped<kotlin.String>("since")
        val until = call.request.queryParameters.getTyped<kotlin.String>("until")
        val route = call.request.queryParameters.getTyped<kotlin.String>("route")
        controller.listRequestCounts(since, until, route, TypedApplicationCall(call))
      }
    }

    /**
     * Gets parameter value associated with this name or null if the name is not present.
     * Converting to type R using ConversionService.
     *
     * Throws:
     *   ParameterConversionException - when conversion from String to R fails
     */
    private inline fun <reified R : Any> Parameters.getTyped(name: String,
        conversionService: ConversionService = DefaultConversionService): R? {
      val values = getAll(name) ?: return null
      val typeInfo = typeInfo<R>()
      return try {
          @Suppress("UNCHECKED_CAST")
          conversionService.fromValues(values, typeInfo) as R
      } catch (cause: Exception) {
          throw ParameterConversionException(name, typeInfo.type.simpleName ?:
          typeInfo.type.toString(), cause)
      }
    }

    /**
     * Gets parameter value associated with this name or throws if the name is not present.
     * Converting to type R using ConversionService.
     *
     * Throws:
     *   MissingRequestParameterException - when parameter is missing
     *   ParameterConversionException - when conversion from String to R fails
     */
    private inline fun <reified R : Any> Parameters.getTypedOrFail(name: String,
        conversionService: ConversionService = DefaultConversionService): R {
      val values = getAll(name) ?: throw MissingRequestParameterException(name)
      val typeInfo = typeInfo<R>()
      return try {
          @Suppress("UNCHECKED_CAST")
          conversionService.fromValues(values, typeInfo) as R
      } catch (cause: Exception) {
          throw ParameterConversionException(name, typeInfo.type.simpleName ?:
          typeInfo.type.toString(), cause)
      }
    }

    /**
     * Gets first value from the list of values associated with a name.
     *
     * Throws:
     *   BadRequestException - when the name is not present
     */
    private fun Headers.getOrFail(name: String): String = this[name] ?: throw
        BadRequestException("Header " + name + " is required")
  }
}
