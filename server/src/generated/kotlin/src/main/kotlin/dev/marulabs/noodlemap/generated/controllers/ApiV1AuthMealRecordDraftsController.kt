package dev.marulabs.noodlemap.generated.controllers

import dev.marulabs.noodlemap.generated.models.MealRecordDraft
import dev.marulabs.noodlemap.generated.models.MealRecordDraftInput
import dev.marulabs.noodlemap.generated.models.MealRecordDraftsResponse
import io.ktor.http.Headers
import io.ktor.http.Parameters
import io.ktor.server.application.ApplicationCall
import io.ktor.server.application.call
import io.ktor.server.plugins.BadRequestException
import io.ktor.server.plugins.MissingRequestParameterException
import io.ktor.server.plugins.ParameterConversionException
import io.ktor.server.request.receive
import io.ktor.server.routing.Route
import io.ktor.server.routing.`get`
import io.ktor.server.routing.delete
import io.ktor.server.routing.post
import io.ktor.server.routing.put
import io.ktor.util.converters.ConversionService
import io.ktor.util.converters.DefaultConversionService
import io.ktor.util.reflect.typeInfo
import kotlin.Any
import kotlin.String

public interface ApiV1AuthMealRecordDraftsController {
  /**
   * Lists the admin's unpublished meal record drafts, newest first. Admin cookie session only.
   *
   * Route is expected to respond with
   * [dev.marulabs.noodlemap.generated.models.MealRecordDraftsResponse].
   * Use [dev.marulabs.noodlemap.generated.controllers.TypedApplicationCall.respondTyped] to send
   * the response.
   *
   * @param call Decorated ApplicationCall with additional typed respond methods
   */
  public suspend fun listMealRecordDrafts(call: TypedApplicationCall<MealRecordDraftsResponse>)

  /**
   * Creates a new unpublished meal record draft. Admin cookie session only.
   *
   * Route is expected to respond with [dev.marulabs.noodlemap.generated.models.MealRecordDraft].
   * Use [dev.marulabs.noodlemap.generated.controllers.TypedApplicationCall.respondTyped] to send
   * the response.
   *
   * @param mealRecordDraftInput 
   * @param call Decorated ApplicationCall with additional typed respond methods
   */
  public suspend fun createMealRecordDraft(mealRecordDraftInput: MealRecordDraftInput,
      call: TypedApplicationCall<MealRecordDraft>)

  /**
   * Reads a single meal record draft. Admin cookie session only.
   *
   * Route is expected to respond with [dev.marulabs.noodlemap.generated.models.MealRecordDraft].
   * Use [dev.marulabs.noodlemap.generated.controllers.TypedApplicationCall.respondTyped] to send
   * the response.
   *
   * @param draftId 
   * @param call Decorated ApplicationCall with additional typed respond methods
   */
  public suspend fun getMealRecordDraft(draftId: String,
      call: TypedApplicationCall<MealRecordDraft>)

  /**
   * Replaces every field of a meal record draft. Admin cookie session only.
   *
   * Route is expected to respond with [dev.marulabs.noodlemap.generated.models.MealRecordDraft].
   * Use [dev.marulabs.noodlemap.generated.controllers.TypedApplicationCall.respondTyped] to send
   * the response.
   *
   * @param mealRecordDraftInput 
   * @param draftId 
   * @param call Decorated ApplicationCall with additional typed respond methods
   */
  public suspend fun updateMealRecordDraft(
    draftId: String,
    mealRecordDraftInput: MealRecordDraftInput,
    call: TypedApplicationCall<MealRecordDraft>,
  )

  /**
   * Deletes a meal record draft and its private draft images. Admin cookie session only.
   *
   * Route is expected to respond with status 204.
   * Use [io.ktor.server.response.respond] to send the response.
   *
   * @param draftId 
   * @param call The Ktor application call
   */
  public suspend fun deleteMealRecordDraft(draftId: String, call: ApplicationCall)

  public companion object {
    /**
     * Mounts all routes for the ApiV1AuthMealRecordDrafts resource
     *
     * - GET /api/v1/auth/meal-record-drafts Lists the admin's unpublished meal record drafts,
     * newest first. Admin cookie session only.
     * - POST /api/v1/auth/meal-record-drafts Creates a new unpublished meal record draft. Admin
     * cookie session only.
     * - GET /api/v1/auth/meal-record-drafts/{draftId} Reads a single meal record draft. Admin
     * cookie session only.
     * - PUT /api/v1/auth/meal-record-drafts/{draftId} Replaces every field of a meal record draft.
     * Admin cookie session only.
     * - DELETE /api/v1/auth/meal-record-drafts/{draftId} Deletes a meal record draft and its
     * private draft images. Admin cookie session only.
     */
    public
        fun Route.apiV1AuthMealRecordDraftsRoutes(controller: ApiV1AuthMealRecordDraftsController) {
      `get`("/api/v1/auth/meal-record-drafts") {
        controller.listMealRecordDrafts(TypedApplicationCall(call))
      }
      post("/api/v1/auth/meal-record-drafts") {
        val mealRecordDraftInput = call.receive<MealRecordDraftInput>()
        controller.createMealRecordDraft(mealRecordDraftInput, TypedApplicationCall(call))
      }
      `get`("/api/v1/auth/meal-record-drafts/{draftId}") {
        val draftId = call.parameters.getTypedOrFail<kotlin.String>("draftId")
        controller.getMealRecordDraft(draftId, TypedApplicationCall(call))
      }
      put("/api/v1/auth/meal-record-drafts/{draftId}") {
        val draftId = call.parameters.getTypedOrFail<kotlin.String>("draftId")
        val mealRecordDraftInput = call.receive<MealRecordDraftInput>()
        controller.updateMealRecordDraft(draftId, mealRecordDraftInput, TypedApplicationCall(call))
      }
      delete("/api/v1/auth/meal-record-drafts/{draftId}") {
        val draftId = call.parameters.getTypedOrFail<kotlin.String>("draftId")
        controller.deleteMealRecordDraft(draftId, call)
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
