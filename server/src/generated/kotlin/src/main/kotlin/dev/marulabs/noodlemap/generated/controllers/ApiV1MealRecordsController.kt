package dev.marulabs.noodlemap.generated.controllers

import dev.marulabs.noodlemap.generated.models.MealRecord
import dev.marulabs.noodlemap.generated.models.MealRecordsResponse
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

public interface ApiV1MealRecordsController {
  /**
   * Every meal record, newest first. privateNote is included only for the admin.
   *
   * Route is expected to respond with
   * [dev.marulabs.noodlemap.generated.models.MealRecordsResponse].
   * Use [dev.marulabs.noodlemap.generated.controllers.TypedApplicationCall.respondTyped] to send
   * the response.
   *
   * @param call Decorated ApplicationCall with additional typed respond methods
   */
  public suspend fun listAllMealRecords(call: TypedApplicationCall<MealRecordsResponse>)

  /**
   * A single meal record by id. privateNote is included only for the admin.
   *
   * Route is expected to respond with [dev.marulabs.noodlemap.generated.models.MealRecord].
   * Use [dev.marulabs.noodlemap.generated.controllers.TypedApplicationCall.respondTyped] to send
   * the response.
   *
   * @param mealRecordId 
   * @param call Decorated ApplicationCall with additional typed respond methods
   */
  public suspend fun getMealRecord(mealRecordId: String, call: TypedApplicationCall<MealRecord>)

  public companion object {
    /**
     * Mounts all routes for the ApiV1MealRecords resource
     *
     * - GET /api/v1/meal-records Every meal record, newest first. privateNote is included only for
     * the admin.
     * - GET /api/v1/meal-records/{mealRecordId} A single meal record by id. privateNote is included
     * only for the admin.
     */
    public fun Route.apiV1MealRecordsRoutes(controller: ApiV1MealRecordsController) {
      `get`("/api/v1/meal-records") {
        controller.listAllMealRecords(TypedApplicationCall(call))
      }
      `get`("/api/v1/meal-records/{mealRecordId}") {
        val mealRecordId = call.parameters.getTypedOrFail<kotlin.String>("mealRecordId")
        controller.getMealRecord(mealRecordId, TypedApplicationCall(call))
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
