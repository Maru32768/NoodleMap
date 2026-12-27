import { ApiErrorCode } from "@/components/api-error-code.tsx";
import { LoadableButton } from "@/components/loadable-button.tsx";
import { Loading } from "@/components/loading.tsx";
import { CURRENT_USER_KEY } from "@/features/auth/use-auth.ts";
import {
  AuthenticatedUser,
  useCurrentUser,
} from "@/features/auth/use-current-user.ts";
import { loginPathFor, SEARCH_PATH } from "@/utils/path.ts";
import type { ApiError } from "@/utils/request.ts";
import { AbsoluteCenter, Box } from "@chakra-ui/react";
import { Fragment, ReactNode } from "react";
import { Navigate, useLocation } from "react-router";
import { useSWRConfig } from "swr";

interface Props {
  children: ReactNode;
  permissionPredicate?: (user: AuthenticatedUser) => boolean;
}

export function ProtectedRoute({ children, permissionPredicate }: Props) {
  const currentUser = useCurrentUser();
  const location = useLocation();
  if (currentUser.type === "guest" && currentUser.authPending) {
    return (
      <Box position="relative" height="100vh" width="100vw">
        <AbsoluteCenter>
          <Loading size="xl" />
        </AbsoluteCenter>
      </Box>
    );
  }
  if (currentUser.type === "guest" && currentUser.authError) {
    return (
      <AbsoluteCenter>
        <LoginStatusError error={currentUser.authError} />
      </AbsoluteCenter>
    );
  }
  if (currentUser.type === "guest") {
    const redirectTo = `${location.pathname}${location.search}${location.hash}`;
    return <Navigate to={loginPathFor(redirectTo)} replace />;
  }

  if (permissionPredicate && !permissionPredicate(currentUser)) {
    return <Navigate to={SEARCH_PATH} replace />;
  }

  // A valid session in another tab can now belong to a different user.
  return <Fragment key={currentUser.id}>{children}</Fragment>;
}

export function LoginStatusError({ error }: { error: ApiError }) {
  const { mutate } = useSWRConfig();
  return (
    <Box role="alert" textAlign="center" color="nm.ink">
      ログイン状態を確認できませんでした
      <ApiErrorCode error={error} />
      <LoadableButton
        mt="12px"
        variant="outline"
        size="sm"
        onClick={() => mutate(CURRENT_USER_KEY)}
      >
        再試行
      </LoadableButton>
    </Box>
  );
}
