import type { components } from "@/generated/api.ts";
import { isApiUuid } from "@/utils/api-uuid.ts";

type AuthSession = components["schemas"]["AuthSession"];
type ApiToken = components["schemas"]["ApiToken"];
type IssuedToken = components["schemas"]["CreateApiTokenResponse"];

function instant(value: string) {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(value)
  ) {
    return false;
  }
  const date = new Date(value);
  return (
    Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 19) === value.slice(0, 19)
  );
}

function distinct(rows: { id: string }[]) {
  return new Set(rows.map((row) => row.id)).size === rows.length;
}

export function validSessions(
  sessions: AuthSession[] | undefined,
): sessions is AuthSession[] {
  return (
    Array.isArray(sessions) &&
    sessions.every(
      (session) =>
        isApiUuid(session?.id) &&
        typeof session.current === "boolean" &&
        (session.userAgent === undefined ||
          typeof session.userAgent === "string") &&
        instant(session.createdAt) &&
        instant(session.lastUsedAt),
    ) &&
    distinct(sessions) &&
    sessions.filter((session) => session.current).length <= 1
  );
}

function validToken(token: ApiToken | undefined): token is ApiToken {
  return (
    !!token &&
    isApiUuid(token.id) &&
    typeof token.name === "string" &&
    typeof token.tokenPrefix === "string" &&
    token.tokenPrefix.length > 0 &&
    !/\s/.test(token.tokenPrefix) &&
    instant(token.createdAt) &&
    instant(token.expiresAt) &&
    Date.parse(token.createdAt) < Date.parse(token.expiresAt) &&
    (token.lastUsedAt === undefined || instant(token.lastUsedAt))
  );
}

export function validTokens(
  tokens: ApiToken[] | undefined,
): tokens is ApiToken[] {
  return Array.isArray(tokens) && tokens.every(validToken) && distinct(tokens);
}

export function validIssuedToken(
  data: IssuedToken | undefined,
): data is IssuedToken {
  return (
    validToken(data?.apiToken) &&
    typeof data.token === "string" &&
    !/\s/.test(data.token) &&
    data.token.startsWith(data.apiToken.tokenPrefix) &&
    data.token.length > data.apiToken.tokenPrefix.length
  );
}
