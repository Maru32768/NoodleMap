package dev.marulabs.noodlemap.http

import com.sun.net.httpserver.HttpServer
import io.kotest.assertions.throwables.shouldThrow
import io.kotest.matchers.shouldBe
import java.io.IOException
import java.net.InetSocketAddress
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpTimeoutException
import java.nio.charset.CharacterCodingException
import java.time.Duration
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.runBlocking
import org.junit.jupiter.api.Test

class LookupResponseTest {
    @Test
    fun `chunked lookups limit bytes, reject incomplete UTF-8 and time out stalled bodies`() {
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        val started = CountDownLatch(1)
        val release = CountDownLatch(1)
        val exact = "麺".repeat(LOOKUP_MAX_BYTES / 3).encodeToByteArray() + byteArrayOf(32)
        server.createContext("/") { exchange ->
            exchange.sendResponseHeaders(200, 0)
            exchange.responseBody.use { stream ->
                when (exchange.requestURI.path) {
                    "/exact" -> stream.write(exact)
                    "/large" -> {
                        stream.write(exact)
                        stream.flush()
                        stream.write(32)
                    }
                    "/broken" -> stream.write(0xe9)
                    "/stalled" -> {
                        stream.write(32)
                        stream.flush()
                        started.countDown()
                        release.await(10, TimeUnit.SECONDS)
                    }
                }
            }
        }
        server.start()
        fun request(path: String) = HttpRequest.newBuilder(URI("http://127.0.0.1:${server.address.port}/$path"))
            .timeout(Duration.ofSeconds(if (path == "stalled") 2 else 8))
            .build()

        HttpClient.newHttpClient().use { http ->
            try {
                runBlocking {
                    http.sendLookup(request("exact")).body().encodeToByteArray().size shouldBe LOOKUP_MAX_BYTES
                    shouldThrow<IOException> { http.sendLookup(request("large")) }
                    shouldThrow<CharacterCodingException> { http.sendLookup(request("broken")) }
                    shouldThrow<HttpTimeoutException> { http.sendLookup(request("stalled")) }
                    started.count shouldBe 0
                }
            } finally {
                release.countDown()
                server.stop(0)
            }
        }
    }
}
