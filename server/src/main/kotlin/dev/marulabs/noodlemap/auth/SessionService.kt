package dev.marulabs.noodlemap.auth

import io.ktor.http.Cookie
import io.ktor.http.Headers
import io.ktor.http.HttpHeaders
import io.ktor.server.application.ApplicationCall
import io.ktor.server.request.userAgent
import dev.marulabs.noodlemap.Config
import dev.marulabs.noodlemap.common.SessionTime
import dev.marulabs.noodlemap.common.storedUuidOrNull
import dev.marulabs.noodlemap.common.uuidOrNull
import dev.marulabs.noodlemap.db.NoodleMapDb
import dev.marulabs.noodlemap.errors.DomainException
import dev.marulabs.noodlemap.generated.models.ApiToken
import dev.marulabs.noodlemap.generated.models.AuthSession
import dev.marulabs.noodlemap.generated.models.CreateApiTokenResponse
import dev.marulabs.noodlemap.generated.models.User
import java.time.Duration
import java.time.Instant
import java.time.temporal.ChronoUnit
import java.util.UUID
import org.slf4j.LoggerFactory

// Some HTTP engines expose separate values while others combine the header before dispatch.
internal fun Headers.shopEditorAuthorization(): String? {
    val values = getAll(HttpHeaders.Authorization) ?: return null
    return values.singleOrNull() ?: throw DomainException.AuthenticationRequired()
}

/**
 * Opaque-token session handling.
 * The raw token lives only in the cookie; the DB stores its SHA-256 hash. Implemented as
 * explicit per-handler checks ([requireUser]/[requireAdmin]) rather than a Ktor
 * Authentication provider — keeps wiring compile-time obvious. Server-side revocation
 * is preserved (no JWT sessions).
 */
class SessionService(
    private val db: NoodleMapDb,
    private val config: Config,
) {
    private val sessions = db.sessionsQueries
    private val apiTokens = db.apiTokensQueries
    private val log = LoggerFactory.getLogger(SessionService::class.java)
    private val adminSubject = resolveAdminSubject(db, config).also {
        if (it == null) log.warn("No administrator bound. Configure ADMIN_GOOGLE_SUB to enable admin access.")
    }

    private data class Session(val id: UUID, val userId: UUID, val email: String, val googleSub: String?)

    private data class CredentialLifetime(val createdAt: Instant, val expiresAt: Instant) {
        fun activeAt(now: Instant) = !createdAt.isAfter(now) && expiresAt.isAfter(now)
    }

    // A credential hidden from the owner's list cannot be individually revoked there.
    private fun credentialLifetime(created: String, expires: String): CredentialLifetime? {
        val start = SessionTime.parseOrNull(created) ?: return null
        val end = SessionTime.parseOrNull(expires) ?: return null
        return if (start.isBefore(end)) CredentialLifetime(start, end) else null
    }

    /** Resolves the current user from the session cookie, sliding the expiry. Null if unauthenticated. */
    fun authenticate(call: ApplicationCall): User? =
        currentSession(call)?.let { toUser(it.userId, it.email, it.googleSub) }

    /** Lists the caller's live sessions, flagging the one that made this request. */
    fun listSessions(call: ApplicationCall): List<AuthSession> {
        val current = requireSession(call)
        val now = Instant.now()
        return sessions.findValidSessionsByUserId(userId = current.userId, now = SessionTime.format(now)).executeAsList().mapNotNull {
            val id = storedUuidOrNull(it.id) ?: return@mapNotNull null
            val lifetime = credentialLifetime(it.created_at, it.expires_at)
            if (lifetime == null) {
                // Skip rather than fail the whole list; revoke-others still removes it.
                log.warn("skipping session {} with invalid timestamps", it.id)
                return@mapNotNull null
            }
            if (!lifetime.activeAt(now)) return@mapNotNull null
            val (createdAt, expiresAt) = lifetime
            AuthSession(
                id = id.toString(),
                userAgent = it.user_agent,
                createdAt = createdAt.toString(),
                lastUsedAt = expiresAt.minus(TTL).toString(),
                current = id == current.id,
            )
        }
    }

    /** Deletes one of the caller's sessions; another user's or an unknown id is 404. */
    fun revokeSession(call: ApplicationCall, id: String) {
        val sessionId = uuidOrNull(id)
        val current = requireSession(call, revoking = sessionId)
        if (sessionId == null) throw DomainException.NotFound()
        if (sessions.deleteSessionOfUser(id = sessionId, userId = current.userId).value == 0L) {
            throw DomainException.NotFound()
        }
        if (sessionId == current.id) clearCookie(call)
    }

    fun revokeOtherSessions(call: ApplicationCall) {
        val current = requireSession(call)
        sessions.deleteOtherSessionsOfUser(userId = current.userId, keepId = current.id)
    }

    private fun requireSession(call: ApplicationCall, revoking: UUID? = null) =
        currentSession(call, revoking) ?: throw DomainException.AuthenticationRequired()

    private fun currentSession(call: ApplicationCall, revoking: UUID? = null): Session? {
        val token = call.request.cookies[COOKIE] ?: return null
        val now = Instant.now()
        val session = sessions.findValidSessionByTokenHash(
            tokenHash = SessionTokens.hash(token),
            now = SessionTime.format(now),
        ).executeAsOneOrNull() ?: return null

        val id = storedUuidOrNull(session.id) ?: return null
        val userId = storedUuidOrNull(session.user_id) ?: return null
        val lifetime = credentialLifetime(session.created_at, session.expires_at) ?: return null
        if (!lifetime.activeAt(now)) return null
        val expiresAt = lifetime.expiresAt

        // Slide the expiry only when the session is stale (last extended more than REFRESH
        // ago), avoiding a row-dirtying write on every authenticated request. Refresh the
        // cookie in lockstep so cookie and stored session share the same expiry.
        val staleBefore = now.plus(TTL).minus(REFRESH).truncatedTo(ChronoUnit.SECONDS)
        if (id != revoking && expiresAt.isBefore(staleBefore)) {
            sessions.extendSession(expiresAt = SessionTime.format(now.plus(TTL)), id = id)
            setCookie(call, token, TTL)
        }

        return Session(id, userId, session.email, session.google_sub)
    }

    fun requireUser(call: ApplicationCall): User =
        authenticate(call) ?: throw DomainException.AuthenticationRequired()

    fun requireAdmin(call: ApplicationCall): User =
        requireUser(call).also { if (!it.isAdmin) throw DomainException.PermissionDenied() }

    /**
     * Authenticates a caller for shop-editor routes, accepting either a short-lived Bearer API token
     * or a browser session cookie. A malformed or invalid Authorization header never falls back to a cookie.
     */
    fun requireShopEditorUser(call: ApplicationCall): User {
        val authHeader = call.request.headers.shopEditorAuthorization()
        if (authHeader != null) {
            return authenticateApiToken(authHeader) ?: throw DomainException.AuthenticationRequired()
        }
        return requireUser(call)
    }

    fun requireShopEditor(call: ApplicationCall): User =
        requireShopEditorUser(call).also { if (!it.isAdmin) throw DomainException.PermissionDenied() }

    fun listApiTokens(call: ApplicationCall): List<ApiToken> {
        val admin = requireAdmin(call)
        val userId = UUID.fromString(admin.id)
        val now = Instant.now()
        return apiTokens.findValidApiTokensByUserId(userId = userId, now = SessionTime.format(now)).executeAsList().mapNotNull {
            val id = storedUuidOrNull(it.id) ?: return@mapNotNull null
            val lifetime = credentialLifetime(it.created_at, it.expires_at)
            if (lifetime == null) {
                log.warn("skipping api token {} with invalid timestamps", it.id)
                return@mapNotNull null
            }
            if (!lifetime.activeAt(now)) return@mapNotNull null
            val (createdAt, expiresAt) = lifetime
            ApiToken(
                id = id.toString(),
                name = it.name,
                tokenPrefix = it.token_prefix,
                createdAt = createdAt.toString(),
                lastUsedAt = it.last_used_at?.let(SessionTime::parseOrNull)?.toString(),
                expiresAt = expiresAt.toString(),
            )
        }
    }

    fun createApiToken(call: ApplicationCall, rawName: String?): CreateApiTokenResponse {
        val admin = requireAdmin(call)
        val userId = UUID.fromString(admin.id)
        val name = (rawName?.trim().orEmpty()).ifEmpty { DEFAULT_API_TOKEN_NAME }
        if (name.codePointCount(0, name.length) > API_TOKEN_NAME_MAX || name.any { it.isISOControl() }) {
            throw DomainException.InvalidRequest("invalid token name")
        }

        val now = Instant.now()
        val nowText = SessionTime.format(now)
        val expiresAt = now.plus(API_TOKEN_TTL)
        val id = UUID.randomUUID()
        val rawToken = "$API_TOKEN_PREFIX${SessionTokens.newToken()}"
        val prefix = rawToken.take(API_TOKEN_PREFIX_LEN)

        db.transaction {
            apiTokens.deleteExpiredApiTokens(nowText)
            val activeCount = apiTokens.findValidApiTokensByUserId(userId = userId, now = nowText).executeAsList()
                .count { storedUuidOrNull(it.id) != null && credentialLifetime(it.created_at, it.expires_at)?.activeAt(now) == true }
            if (activeCount >= MAX_ACTIVE_API_TOKENS) {
                throw DomainException.InvalidRequest("too many active api tokens")
            }
            apiTokens.insertApiToken(
                id = id,
                user_id = userId,
                name = name,
                token_hash = SessionTokens.hash(rawToken),
                token_prefix = prefix,
                created_at = nowText,
                expires_at = SessionTime.format(expiresAt),
            )
        }

        return CreateApiTokenResponse(
            token = rawToken,
            apiToken = ApiToken(
                id = id.toString(),
                name = name,
                tokenPrefix = prefix,
                createdAt = SessionTime.parseOrNull(nowText)!!.toString(),
                lastUsedAt = null,
                expiresAt = SessionTime.parseOrNull(SessionTime.format(expiresAt))!!.toString(),
            ),
        )
    }

    fun revokeApiToken(call: ApplicationCall, id: String) {
        val admin = requireAdmin(call)
        val userId = UUID.fromString(admin.id)
        val tokenId = uuidOrNull(id) ?: throw DomainException.NotFound()
        if (apiTokens.deleteApiTokenOfUser(id = tokenId, userId = userId).value == 0L) {
            throw DomainException.NotFound()
        }
    }

    private fun authenticateApiToken(header: String): User? {
        val match = BEARER_HEADER.matchEntire(header.trim()) ?: return null
        val token = match.groupValues[1]
        if (token.isEmpty()) return null
        val now = Instant.now()
        val nowText = SessionTime.format(now)
        val row = apiTokens.findValidApiTokenByHash(
            tokenHash = SessionTokens.hash(token),
            now = nowText,
        ).executeAsOneOrNull() ?: return null

        val id = storedUuidOrNull(row.id) ?: return null
        val userId = storedUuidOrNull(row.user_id) ?: return null
        if (credentialLifetime(row.created_at, row.expires_at)?.activeAt(now) != true) return null
        val lastUsed = row.last_used_at?.let(SessionTime::parseOrNull)
        if (lastUsed == null || lastUsed.isBefore(now.minus(API_TOKEN_TOUCH_INTERVAL))) {
            apiTokens.touchApiTokenLastUsed(lastUsedAt = nowText, id = id)
        }
        return toUser(userId, row.email, row.google_sub)
    }

    /** Creates a fresh session for [userId] and sets the cookie. */
    fun createSession(call: ApplicationCall, userId: UUID) {
        val token = SessionTokens.newToken()
        sessions.insertSession(
            id = UUID.randomUUID(),
            user_id = userId,
            token_hash = SessionTokens.hash(token),
            user_agent = call.request.userAgent(),
            expires_at = SessionTime.format(Instant.now().plus(TTL)),
        )
        setCookie(call, token, TTL)
    }

    fun logout(call: ApplicationCall) {
        call.request.cookies[COOKIE]?.let { sessions.deleteSessionByTokenHash(SessionTokens.hash(it)) }
        clearCookie(call)
    }

    fun deleteExpired() {
        val now = SessionTime.now()
        sessions.deleteExpiredSessions(now)
        apiTokens.deleteExpiredApiTokens(now)
    }

    /**
     * Only the administrator signs in, so the site keeps no account of anyone else. An installation with no
     * administrator bound yet accepts one account, the first: that is how its Google subject is found.
     */
    fun maySignIn(subject: String): Boolean =
        if (adminSubject != null) subject == adminSubject
        else db.usersQueries.countUsers().executeAsOne() == 0L ||
            db.usersQueries.findUserByGoogleSub(subject).executeAsOneOrNull() != null

    fun toUser(id: UUID, email: String, subject: String?): User =
        User(id = id.toString(), email = email, isAdmin = adminSubject != null && subject == adminSubject)

    private fun setCookie(call: ApplicationCall, token: String, ttl: Duration) =
        call.response.cookies.append(cookie(token, ttl.seconds.toInt()))

    private fun clearCookie(call: ApplicationCall) =
        call.response.cookies.append(cookie("", 0))

    private fun cookie(value: String, maxAgeSeconds: Int) = Cookie(
        name = COOKIE,
        value = value,
        maxAge = maxAgeSeconds,
        path = "/",
        secure = config.cookieSecure,
        httpOnly = true,
        extensions = mapOf("SameSite" to "Lax"),
    )

    companion object {
        const val COOKIE = "noodle_map_session"
        val TTL: Duration = Duration.ofDays(30)
        val REFRESH: Duration = Duration.ofHours(12)
        val API_TOKEN_TTL: Duration = Duration.ofHours(24)
        private val API_TOKEN_TOUCH_INTERVAL: Duration = Duration.ofMinutes(5)
        private const val API_TOKEN_PREFIX = "nm_"
        private const val API_TOKEN_PREFIX_LEN = 10
        private const val API_TOKEN_NAME_MAX = 60
        private const val MAX_ACTIVE_API_TOKENS = 20
        private const val DEFAULT_API_TOKEN_NAME = "MCPトークン"
        private val BEARER_HEADER = Regex("""^Bearer\s+(\S+)$""", RegexOption.IGNORE_CASE)
    }
}

internal fun resolveAdminSubject(db: NoodleMapDb, config: Config): String? = db.transactionWithResult {
    // Pin once before accepting logins. Explicit configuration retires the old binding permanently.
    val legacyEmail = if (config.adminGoogleSub == null) config.adminEmail else ""
    db.usersQueries.pinLegacyAdmin(legacyEmail)
    db.usersQueries.retireLegacyAdmin(legacyEmail)
    config.adminGoogleSub ?: db.usersQueries.legacyAdminSubject(legacyEmail).executeAsOneOrNull()?.google_sub?.takeIf { it.isNotBlank() }
}
