package dev.marulabs.noodlemap.http

import io.ktor.http.HttpHeaders
import io.ktor.http.content.EntityTagVersion
import io.ktor.http.content.OutgoingContent
import io.ktor.server.application.Application
import io.ktor.server.application.ApplicationCall
import io.ktor.server.application.install
import io.ktor.server.plugins.conditionalheaders.ConditionalHeaders
import io.ktor.server.response.header
import io.ktor.util.AttributeKey
import java.security.MessageDigest
import java.util.Base64

private val Revalidated = AttributeKey<Unit>("Revalidated")

/**
 * Lets the browser keep this response and revalidate it with If-None-Match, so an unchanged body
 * costs a 304 instead of a full download. Only for responses that are the same for every caller.
 */
fun ApplicationCall.allowRevalidation() {
    attributes.put(Revalidated, Unit)
    response.header(HttpHeaders.CacheControl, "no-cache")
}

fun Application.installRevalidation() {
    install(ConditionalHeaders) {
        version { call, content ->
            if (!call.attributes.contains(Revalidated) || content !is OutgoingContent.ByteArrayContent) {
                return@version emptyList()
            }
            val digest = MessageDigest.getInstance("SHA-256").digest(content.bytes())
            listOf(EntityTagVersion(Base64.getUrlEncoder().withoutPadding().encodeToString(digest)))
        }
    }
}
