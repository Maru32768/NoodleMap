package dev.marulabs.noodlemap.generated.controllers

import dev.marulabs.noodlemap.generated.models.MealRecordImage
import dev.marulabs.noodlemap.generated.models.UploadMealRecordImageRequest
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

public interface ApiV1AuthMealRecordDraftsImagesController {
  /**
   * Adds a private image to a meal record draft (at most 10). Same Origin check and JPEG processing
   * as published meal record images.
   *
   * Route is expected to respond with [dev.marulabs.noodlemap.generated.models.MealRecordImage].
   * Use [dev.marulabs.noodlemap.generated.controllers.TypedApplicationCall.respondTyped] to send
   * the response.
   *
   * @param uploadMealRecordImageRequest 
   * @param draftId 
   * @param call Decorated ApplicationCall with additional typed respond methods
   */
  public suspend fun uploadMealRecordDraftImage(
    draftId: String,
    uploadMealRecordImageRequest: UploadMealRecordImageRequest,
    call: TypedApplicationCall<MealRecordImage>,
  )

  public companion object {
    /**
     * Mounts all routes for the ApiV1AuthMealRecordDraftsImages resource
     *
     * - POST /api/v1/auth/meal-record-drafts/{draftId}/images Adds a private image to a meal record
     * draft (at most 10). Same Origin check and JPEG processing as published meal record images.
     */
    public
        fun Route.apiV1AuthMealRecordDraftsImagesRoutes(controller: ApiV1AuthMealRecordDraftsImagesController) {
      post("/api/v1/auth/meal-record-drafts/{draftId}/images") {
        val draftId = call.parameters.getTypedOrFail<kotlin.String>("draftId")
        val uploadMealRecordImageRequest = call.receive<UploadMealRecordImageRequest>()
        controller.uploadMealRecordDraftImage(draftId, uploadMealRecordImageRequest,
            TypedApplicationCall(call))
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
