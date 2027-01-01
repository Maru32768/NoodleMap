package dev.marulabs.noodlemap.generated.controllers

import dev.marulabs.noodlemap.generated.models.MonitoringResponse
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

public interface ApiV1AuthAdminMonitoringController {
  /**
   * Use of the host's CPU, memory and disks by the hour, kept for 30 days, and the monitor's record
   * of problems and of its checks of the site. Cookie admin session only.
   *
   * Route is expected to respond with [dev.marulabs.noodlemap.generated.models.MonitoringResponse].
   * Use [dev.marulabs.noodlemap.generated.controllers.TypedApplicationCall.respondTyped] to send
   * the response.
   *
   * @param since Start of the first hour of `hostUsage` to cover, as an ISO 8601 UTC instant. From
   * the oldest hour kept when omitted.
   * @param until Start of the last hour of `hostUsage` to cover, as an ISO 8601 UTC instant. Up to
   * the current hour when omitted.
   * @param call Decorated ApplicationCall with additional typed respond methods
   */
  public suspend fun getMonitoring(
    since: String?,
    until: String?,
    call: TypedApplicationCall<MonitoringResponse>,
  )

  public companion object {
    /**
     * Mounts all routes for the ApiV1AuthAdminMonitoring resource
     *
     * - GET /api/v1/auth/admin/monitoring Use of the host's CPU, memory and disks by the hour, kept
     * for 30 days, and the monitor's record of problems and of its checks of the site. Cookie admin
     * session only.
     */
    public
        fun Route.apiV1AuthAdminMonitoringRoutes(controller: ApiV1AuthAdminMonitoringController) {
      `get`("/api/v1/auth/admin/monitoring") {
        val since = call.request.queryParameters.getTyped<kotlin.String>("since")
        val until = call.request.queryParameters.getTyped<kotlin.String>("until")
        controller.getMonitoring(since, until, TypedApplicationCall(call))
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
