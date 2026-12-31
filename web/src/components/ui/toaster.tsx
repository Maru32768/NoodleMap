"use client";

import {
  Toaster as ChakraToaster,
  Portal,
  Spinner,
  Stack,
  Text,
  Toast,
  createToaster,
} from "@chakra-ui/react";

export const toaster = createToaster({
  placement: "bottom-end",
  pauseOnPageIdle: true,
  // Above the phone-width tab bar, which a toast would otherwise cover.
  offsets: {
    top: "1rem",
    right: "1rem",
    bottom: "calc(var(--nm-footer-h) + 1rem)",
    left: "1rem",
  },
});

export const Toaster = () => {
  return (
    <Portal>
      <ChakraToaster toaster={toaster} insetInline={{ mdDown: "4" }}>
        {(toast) => (
          <Toast.Root width={{ md: "sm" }}>
            {toast.type === "loading" ? (
              <Spinner size="sm" color="blue.solid" />
            ) : (
              <Toast.Indicator />
            )}
            <Stack gap="1" flex="1" maxWidth="100%">
              {toast.title && <Toast.Title>{toast.title}</Toast.Title>}
              {toast.description && (
                <Toast.Description>{toast.description}</Toast.Description>
              )}
              {typeof toast.meta?.apiErrorCode === "string" && (
                <Text as="code" fontSize="xs" overflowWrap="anywhere">
                  {toast.meta.apiErrorCode}
                </Text>
              )}
            </Stack>
            {toast.action && (
              <Toast.ActionTrigger>{toast.action.label}</Toast.ActionTrigger>
            )}
            {toast.type !== "loading" && (
              <Toast.CloseTrigger aria-label="通知を消す" />
            )}
          </Toast.Root>
        )}
      </ChakraToaster>
    </Portal>
  );
};
