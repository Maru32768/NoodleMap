import { Button } from "@/components/ui/button.tsx";
import type { MealRecord } from "@/features/meal-records/api/use-meal-records.ts";
import { formatMealRecordDate } from "@/features/meal-records/meal-record-list.tsx";
import type { Shop } from "@/features/shops/api/use-shops.ts";
import { Box, Image } from "@chakra-ui/react";
import { useMemo, useState } from "react";
import {
  LuClock,
  LuFileCheck,
  LuImagePlus,
  LuPenLine,
  LuSparkles,
} from "react-icons/lu";

export interface AdminInboxBuckets {
  drafts: readonly MealRecord[];
  missingHours: Shop[];
  missingKana: Shop[];
  unratedEaten: Shop[];
  totalCount: number;
}

type InboxTab = "all" | "drafts" | "hours" | "kana" | "unrated";

function sortPriorityShops(shops: Shop[]): Shop[] {
  return [...shops].sort((a, b) => {
    const eatenDiff = (b.eaten ? 1 : 0) - (a.eaten ? 1 : 0);
    if (eatenDiff !== 0) {
      return eatenDiff;
    }
    const rateDiff = (b.rate ?? -1) - (a.rate ?? -1);
    if (rateDiff !== 0) {
      return rateDiff;
    }
    return a.name.localeCompare(b.name, "ja");
  });
}

export function buildAdminInbox(
  shops: readonly Shop[] | undefined,
  drafts: readonly MealRecord[] | undefined,
): AdminInboxBuckets {
  const safeDrafts = drafts ?? [];
  const activeShops = (shops ?? []).filter(
    (s) => s.lifecycleStatus !== "closed",
  );
  const missingHours = sortPriorityShops(
    activeShops.filter((s) => !s.businessHours),
  );
  const missingKana = sortPriorityShops(
    activeShops.filter((s) => !s.nameKana?.trim()),
  );
  const unratedEaten = sortPriorityShops(
    activeShops.filter((s) => s.eaten && s.rate === undefined),
  );
  return {
    drafts: safeDrafts,
    missingHours,
    missingKana,
    unratedEaten,
    totalCount:
      safeDrafts.length +
      missingHours.length +
      missingKana.length +
      unratedEaten.length,
  };
}

const SHOP_LIST_LIMIT = 25;

export function AdminInboxView({
  inbox,
  draftsLoaded = true,
  draftsError,
  onRetryDrafts,
  onEditDraft,
  onEditShop,
  onOpenPhotoImport,
  onOpenShopEnrichment,
}: {
  inbox: AdminInboxBuckets;
  draftsLoaded?: boolean;
  draftsError?: unknown;
  onRetryDrafts?: () => void;
  onEditDraft: (draft: MealRecord) => void;
  onEditShop: (shopId: string, tab?: "mealRecord") => void;
  onOpenPhotoImport: () => void;
  onOpenShopEnrichment: () => void;
}) {
  const [tab, setTab] = useState<InboxTab>("all");

  const tabs = useMemo(
    () =>
      [
        { id: "all", label: "すべて", count: inbox.totalCount },
        { id: "drafts", label: "下書き", count: inbox.drafts.length },
        { id: "hours", label: "営業時間未登録", count: inbox.missingHours.length },
        { id: "kana", label: "かな未設定", count: inbox.missingKana.length },
        { id: "unrated", label: "好み度未設定", count: inbox.unratedEaten.length },
      ] as const,
    [inbox],
  );

  const showDrafts = tab === "all" || tab === "drafts";
  const showHours = tab === "all" || tab === "hours";
  const showKana = tab === "all" || tab === "kana";
  const showUnrated = tab === "all" || tab === "unrated";

  return (
    <Box
      h="100%"
      overflowY="auto"
      px={{ base: "12px", md: "24px" }}
      pt="16px"
      pb={{ base: "88px", md: "28px" }}
    >
      <Box
        maxW="900px"
        mx="auto"
        display="flex"
        flexDirection="column"
        gap="14px"
      >
        <Box
          display="flex"
          alignItems="center"
          justifyContent="space-between"
          flexWrap="wrap"
          gap="8px"
        >
          <Box>
            <Box
              fontFamily="mono"
              fontSize="10px"
              letterSpacing="0.16em"
              color="nm.inkMuted"
              fontWeight={700}
            >
              INBOX
            </Box>
            <Box
              fontFamily="display"
              fontSize="18px"
              fontWeight={700}
              color="nm.ink"
            >
              整理する(受信箱)
            </Box>
          </Box>
          <Box display="flex" gap="6px" flexWrap="wrap">
            <Button
              variant="plain"
              px="10px"
              py="6px"
              h="auto"
              minH="auto"
              rounded="nmMd"
              bg="nm.paper"
              border="1px solid"
              borderColor="nm.line"
              fontSize="12px"
              fontWeight={600}
              color="nm.ink"
              _hover={{ borderColor: "nm.ink" }}
              onClick={onOpenPhotoImport}
            >
              <LuImagePlus size={13} aria-hidden="true" />
              写真一括取り込み
            </Button>
            <Button
              variant="plain"
              px="10px"
              py="6px"
              h="auto"
              minH="auto"
              rounded="nmMd"
              bg="nm.paper"
              border="1px solid"
              borderColor="nm.line"
              fontSize="12px"
              fontWeight={600}
              color="nm.ink"
              _hover={{ borderColor: "nm.ink" }}
              onClick={onOpenShopEnrichment}
            >
              <LuFileCheck size={13} aria-hidden="true" />
              調査結果を取り込み
            </Button>
          </Box>
        </Box>

        {/* Filter pills */}
        <Box
          display="flex"
          flexWrap="wrap"
          gap="6px"
          role="group"
          aria-label="受信箱の絞り込み"
        >
          {tabs.map((t) => {
            const active = tab === t.id;
            return (
              <Button
                key={t.id}
                aria-pressed={active}
                variant="plain"
                minW="auto"
                minH="auto"
                h="auto"
                px="10px"
                py="5px"
                rounded="full"
                fontSize="12px"
                fontWeight={active ? 700 : 500}
                bg={active ? "nm.ink" : "nm.paper"}
                color={active ? "nm.paper" : "nm.inkSoft"}
                border="1px solid"
                borderColor={active ? "nm.ink" : "nm.line"}
                onClick={() => setTab(t.id)}
              >
                {t.label}
                <Box
                  as="span"
                  ml="4px"
                  fontFamily="mono"
                  fontSize="10px"
                  opacity={0.85}
                >
                  {t.count}
                </Box>
              </Button>
            );
          })}
        </Box>

        {showDrafts && (
          <Box
            bg="nm.paper"
            border="1px solid"
            borderColor="nm.line"
            rounded="nmLg"
            p="14px"
          >
            <Box
              fontFamily="display"
              fontSize="14px"
              fontWeight={700}
              color="nm.ink"
              mb="8px"
            >
              下書きの食べた記録({draftsLoaded ? `${inbox.drafts.length}件` : "–"})
            </Box>
            {draftsError ? (
              <Box
                role="alert"
                display="flex"
                alignItems="center"
                justifyContent="space-between"
                gap="8px"
                fontSize="12px"
                color="nm.shuDeep"
              >
                <span>下書きを読み込めませんでした。</span>
                {onRetryDrafts && (
                  <Button
                    variant="outline"
                    size="xs"
                    borderColor="nm.lineStrong"
                    onClick={onRetryDrafts}
                  >
                    再試行
                  </Button>
                )}
              </Box>
            ) : !draftsLoaded ? (
              <Box fontSize="12px" color="nm.inkMuted">
                下書きを読み込み中...
              </Box>
            ) : inbox.drafts.length === 0 ? (
              <Box fontSize="12px" color="nm.inkMuted">
                未公開の下書きはありません。
              </Box>
            ) : (
              <Box display="flex" flexDirection="column" gap="6px">
                {inbox.drafts.map((draft) => {
                  const thumb = draft.images[0]?.thumbUrl ?? draft.images[0]?.url;
                  const title =
                    draft.shops.map((s) => s.name).join(" × ") ||
                    draft.venue?.name ||
                    "店舗未設定";
                  return (
                    <Box
                      key={draft.id}
                      display="flex"
                      alignItems="center"
                      gap="10px"
                      p="8px"
                      bg="nm.bg"
                      rounded="nmMd"
                    >
                      {thumb && (
                        <Image
                          src={thumb}
                          alt=""
                          w="40px"
                          h="40px"
                          rounded="nmSm"
                          objectFit="cover"
                          flexShrink={0}
                        />
                      )}
                      <Box flex="1" minW="0">
                        <Box fontSize="13px" fontWeight={700} color="nm.ink">
                          {title}
                        </Box>
                        <Box
                          fontSize="11px"
                          fontFamily="mono"
                          color="nm.inkMuted"
                        >
                          {formatMealRecordDate(draft.eatenOn)}
                          {draft.privateNote ? ` · ${draft.privateNote}` : ""}
                        </Box>
                      </Box>
                      <Button
                        variant="plain"
                        px="10px"
                        py="5px"
                        h="auto"
                        minH="auto"
                        rounded="nmSm"
                        bg="nm.shu"
                        color="nm.paper"
                        fontSize="11px"
                        fontWeight={600}
                        onClick={() => onEditDraft(draft)}
                      >
                        <LuPenLine size={11} aria-hidden="true" />
                        仕上げる
                      </Button>
                    </Box>
                  );
                })}
              </Box>
            )}
          </Box>
        )}

        {showHours && inbox.missingHours.length > 0 && (
          <InboxShopBucket
            icon={<LuClock size={14} aria-hidden="true" />}
            title={`営業時間が未登録の営業中店舗(${inbox.missingHours.length}軒)`}
            shops={inbox.missingHours}
            onEdit={(id) => onEditShop(id)}
          />
        )}

        {showUnrated && inbox.unratedEaten.length > 0 && (
          <InboxShopBucket
            icon={<LuSparkles size={14} aria-hidden="true" />}
            title={`食べた記録あり･好み度未設定(${inbox.unratedEaten.length}軒)`}
            shops={inbox.unratedEaten}
            onEdit={(id) => onEditShop(id)}
          />
        )}

        {showKana && inbox.missingKana.length > 0 && (
          <InboxShopBucket
            icon={<LuPenLine size={14} aria-hidden="true" />}
            title={`読み仮名(かな)未設定(${inbox.missingKana.length}軒)`}
            shops={inbox.missingKana}
            onEdit={(id) => onEditShop(id)}
          />
        )}
      </Box>
    </Box>
  );
}

function InboxShopBucket({
  icon,
  title,
  shops,
  onEdit,
}: {
  icon: React.ReactNode;
  title: string;
  shops: readonly Shop[];
  onEdit: (id: string) => void;
}) {
  return (
    <Box
      bg="nm.paper"
      border="1px solid"
      borderColor="nm.line"
      rounded="nmLg"
      p="14px"
    >
      <Box
        display="flex"
        alignItems="center"
        gap="6px"
        fontFamily="display"
        fontSize="14px"
        fontWeight={700}
        color="nm.ink"
        mb="8px"
      >
        {icon}
        {title}
      </Box>
      <Box display="flex" flexDirection="column" gap="6px">
        {shops.slice(0, SHOP_LIST_LIMIT).map((shop) => (
          <Box
            key={shop.id}
            display="flex"
            alignItems="center"
            justifyContent="space-between"
            gap="10px"
            px="10px"
            py="7px"
            bg="nm.bg"
            rounded="nmSm"
          >
            <Box minW="0">
              <Box
                fontSize="13px"
                fontWeight={600}
                color="nm.ink"
                whiteSpace="nowrap"
                overflow="hidden"
                textOverflow="ellipsis"
              >
                {shop.name}
              </Box>
              <Box fontSize="11px" color="nm.inkMuted">
                {shop.category === "udon" ? "うどん" : "ラーメン"} ·{" "}
                {shop.eaten ? "食べた" : "気になる"} ·{" "}
                {shop.nearestStation?.name
                  ? `${shop.nearestStation.name}駅`
                  : shop.address.slice(0, 14)}
              </Box>
            </Box>
            <Button
              variant="plain"
              px="10px"
              py="5px"
              h="auto"
              minH="auto"
              rounded="nmSm"
              bg="nm.paper"
              border="1px solid"
              borderColor="nm.lineStrong"
              fontSize="11px"
              fontWeight={600}
              color="nm.ink"
              flexShrink={0}
              onClick={() => onEdit(shop.id)}
            >
              編集
            </Button>
          </Box>
        ))}
        {shops.length > SHOP_LIST_LIMIT && (
          <Box fontSize="11px" color="nm.inkMuted" pt="4px">
            ほか{shops.length - SHOP_LIST_LIMIT}軒(店舗台帳から絞り込み可能)
          </Box>
        )}
      </Box>
    </Box>
  );
}
