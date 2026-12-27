import type { User } from "@/features/auth/use-auth.ts";
import type { ApiError } from "@/utils/request.ts";
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
} from "react";

export type UserType = "guest" | "admin" | "normal";

type UserProfile = Omit<User, "isAdmin">;

// `authError`: /auth/me failed, so the viewer may in fact be signed in.
// `authPending`: /auth/me is still in flight; public pages render immediately while protected/private reads wait.
export type GuestUser = {
  type: "guest";
  authError?: ApiError;
  authPending?: boolean;
};
export type AuthenticatedUser = UserProfile & { type: "admin" | "normal" };
export type CurrentUser = GuestUser | AuthenticatedUser;

export const GUEST_USER: GuestUser = { type: "guest" };
export const PENDING_GUEST_USER: GuestUser = {
  type: "guest",
  authPending: true,
};

export function toCurrentUser(
  user: User | undefined,
  authError?: ApiError,
  authPending = false,
): CurrentUser {
  if (!user) {
    if (authPending) {
      return PENDING_GUEST_USER;
    }
    return authError ? { type: "guest", authError } : GUEST_USER;
  }

  const { isAdmin, ...profile } = user;
  return { ...profile, type: isAdmin ? "admin" : "normal" };
}

const currentUserContext = createContext<CurrentUser>(GUEST_USER);

export const CurrentUserProvider = currentUserContext.Provider;

export function useCurrentUser(): CurrentUser {
  return useContext(currentUserContext);
}

const registerEditorContext = createContext<
  ((owner: AuthenticatedUser) => () => void) | undefined
>(undefined);

export const RegisterEditorProvider = registerEditorContext.Provider;

export function useAdminEditor(active: boolean) {
  const register = useContext(registerEditorContext);
  const user = useCurrentUser();
  useLayoutEffect(() => {
    if (active && user.type === "admin") {
      return register?.(user);
    }
  }, [active, register, user]);
}

const editorPausedContext = createContext(false);
export const EditorPausedProvider = editorPausedContext.Provider;

// A queued write must stay cancelled even if the same user is confirmed
// before the read or upload ahead of it completes.
export function useStartEditorTask() {
  const paused = useContext(editorPausedContext);
  const task = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => task.current?.abort(), [paused]);

  return useCallback(() => {
    task.current?.abort();
    const controller = new AbortController();
    if (paused) {
      controller.abort();
    }
    task.current = controller;
    return controller;
  }, [paused]);
}
