import { useAuth } from "@/features/auth/use-auth.ts";
import { renderHookWithProviders } from "@/test/render.tsx";
import { damagedJson, server } from "@/test/server.ts";
import { act, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

const user = {
  id: "00000000-0000-4000-8000-0000000000c3",
  email: "admin@example.com",
  isAdmin: true,
};

// Components read these during render, which is what subscribes them to SWR
// updates; reading them lazily from the test would miss re-renders.
function renderAuth() {
  return renderHookWithProviders(() => {
    const { currentUser, isLoading, error, loginWithGoogle, logout } =
      useAuth();
    return { currentUser, isLoading, error, loginWithGoogle, logout };
  });
}

describe("useAuth", () => {
  it("uses the same UUID spelling for sign-in and subsequent user reads", async () => {
    const upper = { ...user, id: user.id.toUpperCase() };
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json(upper)),
      http.post("/api/v1/auth/google", () =>
        HttpResponse.json({ user: upper }),
      ),
    );
    const { result } = renderAuth();
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.currentUser).toEqual(user);
    await act(async () => {
      expect(await result.current.loginWithGoogle("test-credential")).toEqual({
        ok: true,
        data: user,
      });
    });
    expect(result.current.currentUser).toEqual(user);
  });

  it("exposes the signed-in user", async () => {
    server.use(http.get("/api/v1/auth/me", () => HttpResponse.json(user)));

    const { result } = renderAuth();

    await waitFor(() => expect(result.current.currentUser).toEqual(user));
  });

  it.each([
    { ...user, isAdmin: "false" },
    { ...user, isAdmin: 1 },
    { ...user, email: null },
    { ...user, id: "1-2-3-4-5" },
    { ...user, id: [user.id] },
    {},
  ])("rejects malformed session and login responses (%j)", async (invalid) => {
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json(invalid)),
      http.post("/api/v1/auth/google", () =>
        HttpResponse.json({ user: invalid }),
      ),
    );
    const { result } = renderAuth();
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.currentUser).toBeUndefined();
    expect(result.current.error?.status).toBe(200);

    await act(async () => {
      const login = await result.current.loginWithGoogle("test-credential");
      expect(login.ok).toBe(false);
      expect(!login.ok && login.error.status).toBe(200);
    });
    expect(result.current.currentUser).toBeUndefined();
  });

  it("keeps a damaged email out of the current user after refresh and sign-in", async () => {
    server.use(
      http.get("/api/v1/auth/me", () => damagedJson(user)),
      http.post("/api/v1/auth/google", () => damagedJson({ user })),
    );
    const { result } = renderAuth();
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.error).toMatchObject({
      status: 200,
      invalidResponse: true,
    });
    expect(result.current.currentUser).toBeUndefined();
    await act(async () => {
      expect(
        await result.current.loginWithGoogle("test-credential"),
      ).toMatchObject({
        ok: false,
        error: { status: 200, invalidResponse: true },
      });
    });
    expect(result.current.currentUser).toBeUndefined();
  });

  it("keeps a regular user when a partial login response claims admin", async () => {
    const normal = { ...user, isAdmin: false };
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json(normal)),
      http.post("/api/v1/auth/google", () =>
        HttpResponse.json({ user }, { status: 206 }),
      ),
    );
    const { result } = renderAuth();
    await waitFor(() => expect(result.current.currentUser).toEqual(normal));

    await act(async () => {
      const login = await result.current.loginWithGoogle("test-credential");
      expect(login.ok).toBe(false);
      expect(!login.ok && login.error.status).toBe(206);
    });
    expect(result.current.currentUser).toEqual(normal);
  });

  it("rechecks the signed-in role and session when restoring a cached page", async () => {
    let status = "admin";
    server.use(
      http.get("/api/v1/auth/me", () =>
        status === "expired"
          ? new HttpResponse(null, { status: 401 })
          : HttpResponse.json({ ...user, isAdmin: status === "admin" }),
      ),
    );
    const { result } = renderAuth();
    await waitFor(() => expect(result.current.currentUser).toEqual(user));

    const restore = () =>
      act(() => {
        window.dispatchEvent(
          Object.assign(new Event("pageshow"), { persisted: true }),
        );
      });
    status = "normal";
    restore();
    await waitFor(() =>
      expect(result.current.currentUser).toEqual({ ...user, isAdmin: false }),
    );

    status = "expired";
    restore();
    await waitFor(() => expect(result.current.currentUser).toBeUndefined());
    expect(result.current.error).toBeUndefined();
  });

  it.each([200, 503])(
    "keeps the signed-in user during a failed session refresh (HTTP %s) and clears the error on recovery or logout",
    async (status) => {
      let available = true;
      server.use(
        http.get("/api/v1/auth/me", () =>
          available
            ? HttpResponse.json(user)
            : HttpResponse.json({ message: "unrecognized" }, { status }),
        ),
        http.post("/api/v1/auth/logout", () => new HttpResponse(null)),
      );
      const { result } = renderAuth();
      await waitFor(() => expect(result.current.currentUser).toEqual(user));
      available = false;
      act(() => {
        window.dispatchEvent(new Event("focus"));
      });
      await waitFor(() => expect(result.current.error?.status).toBe(status));
      expect(result.current.currentUser).toEqual(user);
      available = true;
      act(() => {
        window.dispatchEvent(new Event("focus"));
      });
      await waitFor(() => expect(result.current.error).toBeUndefined());
      expect(result.current.currentUser).toEqual(user);

      available = false;
      act(() => {
        window.dispatchEvent(new Event("focus"));
      });
      await waitFor(() => expect(result.current.error?.status).toBe(status));
      await act(async () => {
        expect((await result.current.logout()).ok).toBe(true);
      });
      expect(result.current.currentUser).toBeUndefined();
      expect(result.current.error).toBeUndefined();
    },
  );

  it("treats 401 as signed out instead of an error", async () => {
    let calls = 0;
    server.use(
      http.get("/api/v1/auth/me", () => {
        calls++;
        return HttpResponse.json(
          { type: "authentication_required" },
          { status: 401 },
        );
      }),
    );

    const { result } = renderAuth();

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.currentUser).toBeUndefined();
    expect(calls).toBe(1);
  });

  it("signs in with a Google credential and updates the current user", async () => {
    let credential: unknown;
    server.use(
      http.get("/api/v1/auth/me", () =>
        HttpResponse.json({ type: "authentication_required" }, { status: 401 }),
      ),
      http.post("/api/v1/auth/google", async ({ request }) => {
        credential = ((await request.json()) as { credential: string })
          .credential;
        return HttpResponse.json({ user });
      }),
    );
    const { result } = renderAuth();
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    await act(async () => {
      await result.current.loginWithGoogle("google-id-token");
    });

    expect(credential).toBe("google-id-token");
    expect(result.current.currentUser).toEqual(user);
  });

  it("preserves HTTP status on a logout page and clears the user only after an empty 200", async () => {
    let confirmed = false;
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json(user)),
      http.post("/api/v1/auth/logout", () =>
        confirmed ? new HttpResponse("") : HttpResponse.html("<p>wait</p>"),
      ),
    );
    const { result } = renderAuth();
    await waitFor(() => expect(result.current.currentUser).toEqual(user));
    await act(async () => {
      expect(await result.current.logout()).toMatchObject({
        ok: false,
        error: { status: 200, invalidResponse: true },
      });
    });
    expect(result.current.currentUser).toEqual(user);

    confirmed = true;
    await act(async () => {
      expect((await result.current.logout()).ok).toBe(true);
    });
    expect(result.current.currentUser).toBeUndefined();
  });

  it("clears the current user on logout", async () => {
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json(user)),
      http.post("/api/v1/auth/logout", () => new HttpResponse(null)),
    );
    const { result } = renderAuth();
    await waitFor(() => expect(result.current.currentUser).toEqual(user));

    await act(async () => {
      await result.current.logout();
    });

    expect(result.current.currentUser).toBeUndefined();
  });

  // openapi-fetch leaves `error` undefined for a non-OK response with an empty body.
  it("fails a sign-in answered with an empty-body error", async () => {
    server.use(
      http.get("/api/v1/auth/me", () =>
        HttpResponse.json({ type: "authentication_required" }, { status: 401 }),
      ),
      http.post(
        "/api/v1/auth/google",
        () => new HttpResponse(null, { status: 502 }),
      ),
    );
    const { result } = renderAuth();
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    let outcome: Awaited<ReturnType<typeof result.current.loginWithGoogle>>;
    await act(async () => {
      outcome = await result.current.loginWithGoogle("google-id-token");
    });

    expect(outcome!.ok).toBe(false);
    expect(!outcome!.ok && outcome!.error.status).toBe(502);
    expect(result.current.currentUser).toBeUndefined();
  });

  it.each([500, 202, 204, 200])(
    "keeps the current user on an unconfirmed logout (HTTP %s)",
    async (status) => {
      server.use(
        http.get("/api/v1/auth/me", () => HttpResponse.json(user)),
        http.post("/api/v1/auth/logout", () =>
          status === 200
            ? HttpResponse.json({ type: "internal_error" }, { status })
            : new HttpResponse(null, { status }),
        ),
      );
      const { result } = renderAuth();
      await waitFor(() => expect(result.current.currentUser).toEqual(user));

      let outcome: Awaited<ReturnType<typeof result.current.logout>>;
      await act(async () => {
        outcome = await result.current.logout();
      });

      expect(outcome!.ok).toBe(false);
      expect(result.current.currentUser).toEqual(user);
    },
  );
});
