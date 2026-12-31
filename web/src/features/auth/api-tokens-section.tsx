import { ApiErrorCode } from "@/components/api-error-code.tsx";
import { LoadableButton } from "@/components/loadable-button.tsx";
import { Loading } from "@/components/loading.tsx";
import { Button } from "@/components/ui/button.tsx";
import { toaster } from "@/components/ui/toaster.tsx";
import {
  ApiToken,
  CreateApiTokenResponse,
  useApiTokens,
} from "@/features/auth/use-api-tokens.ts";
import { toastApiError, toastError } from "@/utils/toast.ts";
import { Box, Flex, Heading, Input, Text } from "@chakra-ui/react";
import dayjs from "dayjs";
import { useState } from "react";

function formatTime(iso: string) {
  return dayjs(iso).format("YYYY/MM/DD HH:mm");
}

export function ApiTokensSection() {
  const {
    apiTokens,
    error,
    isValidating,
    mutate,
    createApiToken,
    revokeApiToken,
  } = useApiTokens();
  const [name, setName] = useState("");
  // HTML maxLength counts UTF-16 units. The API counts code points after trimming.
  const nameTooLong = Array.from(name.trim()).length > 60;
  const [issued, setIssued] = useState<CreateApiTokenResponse | null>(null);

  const handleCreate = async () => {
    const result = await createApiToken(name);
    if (!result.ok) {
      toastApiError(result.error, {
        fallbackTitle: "一時APIトークンを発行できませんでした",
      });
      return;
    }
    setIssued(result.data);
    setName("");
    toaster.success({ description: "一時APIトークンを発行しました" });
  };

  const handleCopy = async () => {
    if (!issued) {
      return;
    }
    try {
      await navigator.clipboard.writeText(issued.token);
      toaster.success({ description: "トークンをコピーしました" });
    } catch {
      toastError({ title: "コピーできませんでした" });
    }
  };

  const handleRevoke = async (token: ApiToken) => {
    const result = await revokeApiToken(token.id);
    if (!result.ok) {
      toastApiError(result.error, {
        fallbackTitle: "一時APIトークンを失効できませんでした",
      });
      return;
    }
    setIssued((current) =>
      current?.apiToken.id === token.id ? null : current,
    );
    toaster.success({ description: "一時APIトークンを失効しました" });
  };

  return (
    <Box as="section" display="flex" flexDirection="column" gap="12px">
      <Box>
        <Heading as="h2" fontSize="18px" color="nm.ink">
          一時APIトークン
        </Heading>
        <Text fontSize="13px" color="nm.inkMuted" mt="4px">
          MCPから店舗情報を登録･更新するための24時間限定トークンです。削除や食事記録には使えません。
        </Text>
      </Box>

      <Flex gap="8px" wrap="wrap">
        <Input
          aria-label="トークン名"
          placeholder="用途メモ(例: claude-p用)"
          aria-invalid={nameTooLong || undefined}
          aria-describedby={nameTooLong ? "token-name-error" : undefined}
          value={name}
          onChange={(e) => setName(e.target.value)}
          flex="1"
          minW="200px"
          size="sm"
          bg="nm.paper"
        />
        <LoadableButton
          size="sm"
          bg="nm.shu"
          color="nm.onAccent"
          disabled={!apiTokens || nameTooLong}
          onClick={handleCreate}
        >
          発行(24時間有効)
        </LoadableButton>
      </Flex>

      {nameTooLong && (
        <Text
          id="token-name-error"
          role="alert"
          color="nm.shuDeep"
          fontSize="13px"
        >
          トークン名は60文字以内で入力してください
        </Text>
      )}

      {issued && (
        <Box
          role="status"
          bg="nm.paper"
          border="1px solid"
          borderColor="nm.shu"
          rounded="nmMd"
          p="14px"
          display="flex"
          flexDirection="column"
          gap="8px"
        >
          <Text fontSize="13px" fontWeight={600} color="nm.ink">
            新しいトークン(この画面を閉じると再表示できません)
          </Text>
          <Flex alignItems="center" gap="8px" wrap="wrap">
            <Box
              as="code"
              flex="1"
              minW="0"
              fontSize="12px"
              p="8px"
              bg="nm.bg"
              rounded="4px"
              wordBreak="break-all"
              data-testid="issued-api-token"
            >
              {issued.token}
            </Box>
            <Button size="sm" variant="outline" onClick={handleCopy}>
              コピー
            </Button>
          </Flex>
        </Box>
      )}

      {apiTokens ? (
        apiTokens.length > 0 ? (
          <Box
            as="ul"
            aria-label="有効な一時APIトークン"
            listStyleType="none"
            display="flex"
            flexDirection="column"
            gap="8px"
          >
            {apiTokens.map((token) => (
              <Box
                as="li"
                key={token.id}
                bg="nm.paper"
                border="1px solid"
                borderColor="nm.line"
                rounded="nmMd"
                p="14px"
                display="flex"
                alignItems="center"
                gap="12px"
              >
                <Box flex="1" minW="0">
                  <Flex alignItems="center" gap="8px" wrap="wrap">
                    <Text fontWeight={600} color="nm.ink">
                      {token.name}
                    </Text>
                    <Box
                      as="code"
                      fontSize="12px"
                      color="nm.inkMuted"
                      bg="nm.bg"
                      px="6px"
                      py="1px"
                      rounded="4px"
                    >
                      {token.tokenPrefix}...
                    </Box>
                  </Flex>
                  <Text fontSize="12px" color="nm.inkMuted">
                    発行: {formatTime(token.createdAt)} / 期限:{" "}
                    {formatTime(token.expiresAt)}
                  </Text>
                  <Text fontSize="12px" color="nm.inkMuted">
                    最終利用:{" "}
                    {token.lastUsedAt ? formatTime(token.lastUsedAt) : "未使用"}
                  </Text>
                </Box>
                <LoadableButton
                  size="sm"
                  variant="outline"
                  onClick={() => handleRevoke(token)}
                >
                  失効
                </LoadableButton>
              </Box>
            ))}
          </Box>
        ) : (
          <Text fontSize="13px" color="nm.inkMuted">
            有効な一時APIトークンはありません
          </Text>
        )
      ) : error ? (
        <Box
          role="alert"
          aria-busy={isValidating}
          display="flex"
          flexWrap="wrap"
          alignItems="center"
          justifyContent="center"
          gap="0.75rem"
          py="1rem"
          color="nm.inkMuted"
          fontSize="0.8125rem"
        >
          一時APIトークンを読み込めませんでした
          <ApiErrorCode error={error} />
          <LoadableButton
            size="sm"
            variant="outline"
            loading={isValidating}
            onClick={() => mutate()}
          >
            再試行
          </LoadableButton>
        </Box>
      ) : (
        <Loading size="lg" aria-label="一時APIトークンを読み込み中" />
      )}
    </Box>
  );
}
