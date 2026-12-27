import { DialogRoot } from "@/components/ui/dialog.tsx";
import { LoginStatusError } from "@/features/auth/protected-route.tsx";
import {
  type AuthenticatedUser,
  type CurrentUser,
  CurrentUserProvider,
  EditorPausedProvider,
  RegisterEditorProvider,
} from "@/features/auth/use-current-user.ts";
import { Dialog, Portal } from "@chakra-ui/react";
import { type ReactNode, useCallback, useLayoutEffect, useState } from "react";
import { useLocation } from "react-router";
import { SWRConfig } from "swr";

interface Editor {
  owner: AuthenticatedUser;
  pathname: string;
}

export function EditorSessionProvider({
  user,
  children,
}: {
  user: CurrentUser;
  children: ReactNode;
}) {
  const { pathname } = useLocation();
  const [editor, setEditor] = useState<Editor>();
  const register = useCallback(
    (owner: AuthenticatedUser) => {
      const session = { owner, pathname };
      setEditor(session);
      return () =>
        setEditor((current) => (current === session ? undefined : current));
    },
    [pathname],
  );

  // Only an already open editor can survive an inconclusive refresh. A 401,
  // a confirmed user or a different page always goes through the usual guards.
  const error =
    user.type === "guest" && editor?.pathname === pathname
      ? user.authError
      : undefined;

  // Chakra defers registering the top dialog until the next frame. Escape
  // must not reach a pending editor or the map during that interval.
  useLayoutEffect(() => {
    if (!error) {
      return;
    }
    const blockEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    document.body.dataset.editorPaused = "";
    window.addEventListener("keydown", blockEscape, true);
    return () => {
      delete document.body.dataset.editorPaused;
      window.removeEventListener("keydown", blockEscape, true);
    };
  }, [error]);

  return (
    <>
      <SWRConfig value={{ isPaused: () => !!error }}>
        <RegisterEditorProvider value={register}>
          <CurrentUserProvider value={error && editor ? editor.owner : user}>
            <EditorPausedProvider value={!!error}>
              {children}
            </EditorPausedProvider>
          </CurrentUserProvider>
        </RegisterEditorProvider>
      </SWRConfig>
      <DialogRoot
        open={!!error}
        closeOnEscape={false}
        closeOnInteractOutside={false}
        motionPreset="none"
        placement="center"
        unmountOnExit
      >
        <Portal>
          <Dialog.Positioner
            aria-live="assertive"
            data-editor-retry=""
            bg="nm.paper"
          >
            <Dialog.Content
              aria-label="ログイン状態の確認"
              p="24px"
              bg="nm.paper"
              shadow="none"
            >
              {error && <LoginStatusError error={error} />}
            </Dialog.Content>
          </Dialog.Positioner>
        </Portal>
      </DialogRoot>
    </>
  );
}
