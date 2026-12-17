import { User } from "@/features/auth/use-auth.ts";
import { createContext, useContext } from "react";

export type UserType = "guest" | "admin" | "normal";

type UserProfile = Omit<User, "isAdmin">;

// `authFailed`: /auth/me failed, so the viewer may in fact be signed in.
// `authPending`: /auth/me is still in flight; public pages render immediately while protected/private reads wait.
export type GuestUser = {
  type: "guest";
  authFailed?: boolean;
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
  authFailed = false,
  authPending = false,
): CurrentUser {
  if (!user) {
    if (authPending) {
      return PENDING_GUEST_USER;
    }
    return authFailed ? { type: "guest", authFailed } : GUEST_USER;
  }

  const { isAdmin, ...profile } = user;
  return { ...profile, type: isAdmin ? "admin" : "normal" };
}

const currentUserContext = createContext<CurrentUser>(GUEST_USER);

export const CurrentUserProvider = currentUserContext.Provider;

export function useCurrentUser(): CurrentUser {
  return useContext(currentUserContext);
}
