package dev.marulabs.noodlemap.generated.controllers

import dev.marulabs.noodlemap.generated.models.AuthResponse
import dev.marulabs.noodlemap.generated.models.GoogleAuthRequest
import io.ktor.http.Headers
import io.ktor.http.Parameters
import io.ktor.server.application.call
import io.ktor.server.plugins.BadRequestException
import io.ktor.server.plugins.MissingRequestParameterException
import io.ktor.server.plugins.ParameterConversionException
import io.ktor.server.request.receive
import io.ktor.server.routing.Route
import io.ktor.server.routing.post
import io.ktor.util.converters.ConversionService
import io.ktor.util.converters.DefaultConversionService
import io.ktor.util.reflect.typeInfo
import kotlin.Any
import kotlin.String

public interface ApiV1AuthGoogleController {
  /**
   * Signs the administrator in. Once an administrator is bound, every other Google account gets 403
   * and nothing about it is stored.
   *
   * Route is expected to respond with [dev.marulabs.noodlemap.generated.models.AuthResponse].
   * Use [dev.marulabs.noodlemap.generated.controllers.TypedApplicationCall.respondTyped] to send
   * the response.
   *
   * @param googleAuthRequest 
   * @param call Decorated ApplicationCall with additional typed respond methods
   */
  public suspend fun googleAuth(googleAuthRequest: GoogleAuthRequest,
      call: TypedApplicationCall<AuthResponse>)

  public companion object {
    /**
     * Mounts all routes for the ApiV1AuthGoogle resource
     *
     * - POST /api/v1/auth/google Signs the administrator in. Once an administrator is bound, every
     * other Google account gets 403 and nothing about it is stored.
     */
    public fun Route.apiV1AuthGoogleRoutes(controller: ApiV1AuthGoogleController) {
      post("/api/v1/auth/google") {
        val googleAuthRequest = call.receive<GoogleAuthRequest>()
        controller.googleAuth(googleAuthRequest, TypedApplicationCall(call))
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
