import { Button } from "@/components/ui/button.tsx";
import { APP_ERROR_RELOAD_LABEL } from "@/utils/toast.ts";
import { Box, VStack } from "@chakra-ui/react";
import { Component, ReactNode, Suspense } from "react";

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
}

interface State {
  hasError: boolean;
}

/**
 * Isolates lazy-chunk load failures to the sub-panel that triggered them so a
 * stale deploy or offline chunk fetch does not replace the whole page.
 */
class ChunkErrorBoundaryInner extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }
    return (
      <VStack
        gap="10px"
        p="16px"
        textAlign="center"
        role="alert"
        bg="nm.paper"
        borderRadius="nmMd"
      >
        <Box fontSize="13px" color="nm.inkMuted">
          読み込みに失敗しました
        </Box>
        <Button
          size="xs"
          variant="outline"
          onClick={() => window.location.reload()}
        >
          {APP_ERROR_RELOAD_LABEL}
        </Button>
      </VStack>
    );
  }
}

export function LazyBoundary({ children, fallback = null }: Props) {
  return (
    <ChunkErrorBoundaryInner>
      <Suspense fallback={fallback}>{children}</Suspense>
    </ChunkErrorBoundaryInner>
  );
}
