import { Button } from "@/components/ui/button.tsx";
import { UnderlineLink } from "@/components/underline-link.tsx";
import { useAuth } from "@/features/auth/use-auth.ts";
import { useDocumentTitle } from "@/utils/document-title.ts";
import { PRIVACY_POLICY_PATH } from "@/utils/path.ts";
import { toastApiError } from "@/utils/toast.ts";
import { Box, Flex, VStack } from "@chakra-ui/react";
import { useEffect, useRef, useState } from "react";

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize: (config: {
            client_id: string;
            callback: (response: { credential?: string }) => void;
          }) => void;
          renderButton: (
            parent: HTMLElement,
            options: {
              theme: "outline" | "filled_blue" | "filled_black";
              size: "large" | "medium" | "small";
              width?: number;
            },
          ) => void;
        };
      };
    };
  }
}

const googleIdentityScript = "https://accounts.google.com/gsi/client";
let googleIdentityScriptPromise: Promise<void> | undefined;

function googleIdentity() {
  const identity = window.google?.accounts?.id;
  return typeof identity?.initialize === "function" &&
    typeof identity.renderButton === "function"
    ? identity
    : undefined;
}

function loadGoogleIdentityScript() {
  if (googleIdentity()) {
    return Promise.resolve();
  }

  googleIdentityScriptPromise ??= new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${googleIdentityScript}"]`,
    );
    const script = existing ?? document.createElement("script");

    const fail = () => {
      window.clearTimeout(timer);
      // Remove the failed element so a later retry inserts a fresh one
      // instead of attaching to a script that has already errored.
      script.remove();
      reject(new Error("Google Identity Services unavailable"));
    };
    const timer = window.setTimeout(fail, 15_000);
    const loaded = () => {
      window.clearTimeout(timer);
      if (googleIdentity()) {
        resolve();
      } else {
        fail();
      }
    };
    script.addEventListener("load", loaded, { once: true });
    script.addEventListener("error", fail, { once: true });

    if (existing) {
      // The script may have finished loading before our listener attached, in
      // which case the "load" event will never fire again. Resolve directly.
      if (googleIdentity()) {
        loaded();
      }
      return;
    }

    script.src = googleIdentityScript;
    script.async = true;
    script.defer = true;
    document.head.append(script);
  }).catch((err) => {
    // Drop the cached rejected promise so future mounts can retry.
    googleIdentityScriptPromise = undefined;
    throw err;
  });

  return googleIdentityScriptPromise;
}

export default function LoginPage() {
  useDocumentTitle("ログイン");
  const { loginWithGoogle } = useAuth();
  const buttonRef = useRef<HTMLDivElement>(null);

  const clientId = import.meta.env.VITE_GOOGLE_OAUTH_CLIENT_ID;
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!clientId) {
      console.error("VITE_GOOGLE_OAUTH_CLIENT_ID is not configured.");
      return;
    }

    let cancelled = false;
    let submitting = false;

    loadGoogleIdentityScript()
      .then(() => {
        if (cancelled || !buttonRef.current) {
          return;
        }
        const identity = googleIdentity();
        if (!identity) {
          throw new Error("Google Identity Services unavailable");
        }

        buttonRef.current.replaceChildren();
        identity.initialize({
          client_id: clientId,
          callback: (response) => {
            if (
              cancelled ||
              submitting ||
              typeof response?.credential !== "string" ||
              !response.credential.trim()
            ) {
              return;
            }

            submitting = true;
            loginWithGoogle(response.credential).then((result) => {
              if (result.ok || cancelled) {
                return;
              }

              submitting = false;
              toastApiError(result.error, {
                fallbackTitle:
                  result.error.type === "permission_denied"
                    ? "ログインは管理者専用です"
                    : "Googleログインに失敗しました",
              });
            });
          },
        });
        identity.renderButton(buttonRef.current, {
          theme: "outline",
          size: "large",
          width: 320,
        });
      })
      .catch(() => {
        if (!cancelled) {
          setFailed(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [attempt, clientId, loginWithGoogle]);

  return (
    <Flex
      boxSize="full"
      overflowY="auto"
      justifyContent="center"
      paddingTop={10}
      paddingBottom={10}
    >
      <VStack
        height="fit-content"
        width="30rem"
        maxWidth="calc(100vw - 2rem)"
        bg="bg.muted"
        padding={10}
        borderRadius="md"
      >
        {!clientId ? (
          <Box role="alert">現在Googleログインを利用できません</Box>
        ) : failed ? (
          <VStack role="alert">
            <Box>Googleログインを読み込めませんでした</Box>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setFailed(false);
                setAttempt((previous) => previous + 1);
              }}
            >
              再試行
            </Button>
          </VStack>
        ) : (
          <Box ref={buttonRef} minHeight="44px" />
        )}
        <Box fontSize="12px" color="fg.muted">
          ログインは管理者専用です。本サイトでの情報の扱いは
          <UnderlineLink to={PRIVACY_POLICY_PATH}>
            プライバシーポリシー
          </UnderlineLink>
          に書いています
        </Box>
      </VStack>
    </Flex>
  );
}
