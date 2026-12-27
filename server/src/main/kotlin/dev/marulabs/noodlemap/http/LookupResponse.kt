package dev.marulabs.noodlemap.http

import java.io.IOException
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.net.http.HttpResponse.BodySubscriber
import java.net.http.HttpResponse.BodySubscribers
import java.net.http.HttpTimeoutException
import java.nio.ByteBuffer
import java.util.concurrent.Flow
import kotlinx.coroutines.future.await
import kotlinx.coroutines.withTimeoutOrNull

internal const val LOOKUP_MAX_BYTES = 1024 * 1024

// JavaScript clients also treat a byte order mark as whitespace when checking suggestions.
internal fun String.trimLookupText(): String = trim { it.isWhitespace() || it == '\uFEFF' }

internal suspend fun HttpClient.sendLookup(request: HttpRequest): HttpResponse<String> =
    withTimeoutOrNull(request.timeout().orElseThrow().toMillis()) {
        sendAsync(request) { LookupBody() }.await()
    } ?: throw HttpTimeoutException("Lookup response timed out")

// Limit actual bytes in flight, including error pages and chunked responses without Content-Length.
private class LookupBody(
    private val body: BodySubscriber<String> = BodySubscribers.mapping(BodySubscribers.ofByteArray()) {
        it.decodeToString(throwOnInvalidSequence = true)
    },
) : BodySubscriber<String> by body {
    private lateinit var subscription: Flow.Subscription
    private var remaining = LOOKUP_MAX_BYTES

    override fun onSubscribe(subscription: Flow.Subscription) {
        this.subscription = subscription
        body.onSubscribe(subscription)
    }

    override fun onNext(buffers: List<ByteBuffer>) {
        for (buffer in buffers) {
            if (buffer.remaining() > remaining) {
                subscription.cancel()
                body.onError(IOException("Lookup response too large"))
                return
            }
            remaining -= buffer.remaining()
        }
        body.onNext(buffers)
    }
}
