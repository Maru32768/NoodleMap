package dev.marulabs.noodlemap.generated.controllers

import dev.marulabs.noodlemap.generated.models.PlaceSuggestionsResponse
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
import kotlin.Double
import kotlin.String

public interface ApiV1AuthGooglePlacesAutocompleteController {
  /**
   * Admin Google Places (New) autocomplete proxy (accepts admin cookie session or Bearer API
   * token). A blank query returns no suggestions.
   *
   * Route is expected to respond with
   * [dev.marulabs.noodlemap.generated.models.PlaceSuggestionsResponse].
   * Use [dev.marulabs.noodlemap.generated.controllers.TypedApplicationCall.respondTyped] to send
   * the response.
   *
   * @param q 
   * @param sessionToken Client-generated token grouping an autocomplete session with its details
   * call for billing.
   * @param lat With lng, biases suggestions toward this point, e.g. where a photo was taken.
   * Ignored alone.
   * @param lng With lat, biases suggestions toward this point. Ignored alone.
   * @param call Decorated ApplicationCall with additional typed respond methods
   */
  public suspend fun googlePlacesAutocomplete(
    q: String,
    sessionToken: String,
    lat: Double?,
    lng: Double?,
    call: TypedApplicationCall<PlaceSuggestionsResponse>,
  )

  public companion object {
    /**
     * Mounts all routes for the ApiV1AuthGooglePlacesAutocomplete resource
     *
     * - GET /api/v1/auth/google-places/autocomplete Admin Google Places (New) autocomplete proxy
     * (accepts admin cookie session or Bearer API token). A blank query returns no suggestions.
     */
    public
        fun Route.apiV1AuthGooglePlacesAutocompleteRoutes(controller: ApiV1AuthGooglePlacesAutocompleteController) {
      `get`("/api/v1/auth/google-places/autocomplete") {
        val q = call.request.queryParameters.getTypedOrFail<kotlin.String>("q")
        val sessionToken =
            call.request.queryParameters.getTypedOrFail<kotlin.String>("sessionToken")
        val lat = call.request.queryParameters.getTyped<kotlin.Double>("lat")
        val lng = call.request.queryParameters.getTyped<kotlin.Double>("lng")
        controller.googlePlacesAutocomplete(q, sessionToken, lat, lng, TypedApplicationCall(call))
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
