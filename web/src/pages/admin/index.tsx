import { Button } from "@/components/ui/button.tsx";
import { AddModal } from "@/features/admin/add-modal.tsx";
import { AdminFilters } from "@/features/admin/admin-filters.tsx";
import {
  AdminInboxView,
  buildAdminInbox,
} from "@/features/admin/admin-inbox-view.tsx";
import { AdminMap } from "@/features/admin/admin-map.tsx";
import { AdminSettingsView } from "@/features/admin/admin-settings-view.tsx";
import { AdminTable } from "@/features/admin/admin-table.tsx";
import { AdminTodayView } from "@/features/admin/admin-today-view.tsx";
import { DraftMealRecordDialog } from "@/features/admin/draft-meal-record-dialog.tsx";
import { ForceBackupButton } from "@/features/admin/force-backup-button.tsx";
import {
  matchesMealRecordFilter,
  MealRecordFilter,
} from "@/features/admin/meal-record-filter.ts";
import { MobileShopList } from "@/features/admin/mobile-shop-list.tsx";
import { TagManagementModal } from "@/features/admin/tag-management-modal.tsx";
import { AccountLink } from "@/features/auth/account-link.tsx";
import type { CategoryType } from "@/features/categories/categories.ts";
import { AddMealRecordDialog } from "@/features/meal-records/add-meal-record-dialog.tsx";
import {
  type MealRecordDraft,
  useMealRecordDrafts,
} from "@/features/meal-records/api/use-meal-record-drafts.ts";
import type { MealRecordFormPrefill } from "@/features/meal-records/meal-record-form.tsx";
import { PhotoImportModal } from "@/features/photo-import/photo-import-modal.tsx";
import { DEFAULT_MAP_VIEW } from "@/features/search/search-state-storage.ts";
import {
  createQueryMatcher,
  matchesWishLevels,
  sortShopsByDistance,
} from "@/features/search/utils.ts";
import { ShopEnrichmentModal } from "@/features/shop-enrichment/shop-enrichment-modal.tsx";
import { useShops } from "@/features/shops/api/use-shops.ts";
import { ShopEditModal } from "@/features/shops/shop-edit-modal.tsx";
import { ShopsLoadState } from "@/features/shops/shops-load-state.tsx";
import type { WishLevel } from "@/features/shops/status.ts";
import { SITE_TITLE, useDocumentTitle } from "@/utils/document-title.ts";
import { ADMIN_REQUESTS_PATH } from "@/utils/path.ts";
import { useIsPc } from "@/utils/use-is-pc.ts";
import { useTransitionInput } from "@/utils/use-transition-input.ts";
import { useUserGeolocation } from "@/utils/use-user-geolocation.ts";
import { Box, Input, Span } from "@chakra-ui/react";
import { memo, useCallback, useDeferredValue, useMemo, useState } from "react";
import { CiLocationOn, CiSearch } from "react-icons/ci";
import {
  LuBookOpen,
  LuCamera,
  LuChartColumn,
  LuFileCheck,
  LuImagePlus,
  LuInbox,
  LuList,
  LuMap,
  LuPlus,
  LuSettings,
  LuTags,
} from "react-icons/lu";
import { Link } from "react-router";

type MobileLedgerView = "list" | "map";
type AdminSection = "today" | "inbox" | "ledger" | "settings";

const DEFAULT_ORIGIN = {
  lat: DEFAULT_MAP_VIEW.center[0],
  lng: DEFAULT_MAP_VIEW.center[1],
} as const;

function AdminStat({
  value,
  label,
  tone,
}: {
  value: number | undefined;
  label: string;
  tone?: "warning";
}) {
  return (
    <Box
      fontFamily="mono"
      fontSize="11px"
      color="nm.inkMuted"
      letterSpacing="0.05em"
      whiteSpace="nowrap"
    >
      <Span
        fontFamily="display"
        fontSize="16px"
        color={tone === "warning" ? "nm.shuDeep" : "nm.ink"}
        mr="4px"
        fontWeight="700"
      >
        {value ?? "–"}
      </Span>
      {label}
    </Box>
  );
}

const AdminSearchBox = memo(function AdminSearchBox({
  keyword,
  onKeywordChange,
  placement,
}: {
  keyword: string;
  onKeywordChange: (keyword: string) => void;
  placement: "header" | "mobile";
}) {
  const [localKeyword, handleLocalKeywordChange] = useTransitionInput(
    keyword,
    onKeywordChange,
  );

  const input = (
    <Box position="relative">
      <Box
        as={CiSearch}
        position="absolute"
        left="12px"
        top="50%"
        transform="translateY(-50%)"
        w="14px"
        h="14px"
        color="nm.inkMuted"
        pointerEvents="none"
        zIndex="1"
      />
      <Input
        placeholder="店名・読み・住所・タグで絞り込み..."
        value={localKeyword}
        onChange={(e) => handleLocalKeywordChange(e.target.value)}
        w="100%"
        pl="36px"
        pr="14px"
        py="9px"
        h="auto"
        bg="nm.bg"
        rounded="nmMd"
        fontSize="13px"
        color="nm.ink"
        outline="none"
        transition="border-color 0.15s, background 0.15s"
        _focus={{ borderColor: "nm.shu", bg: "nm.field", boxShadow: "none" }}
      />
    </Box>
  );

  if (placement === "mobile") {
    return (
      <Box
        display={{ base: "block", md: "none" }}
        px="12px"
        py="10px"
        bg="nm.paper"
        borderBottom="1px solid"
        borderBottomColor="nm.line"
      >
        {input}
      </Box>
    );
  }

  return (
    <Box
      flex="1"
      minW="120px"
      maxW="480px"
      position="relative"
      display={{ base: "none", md: "block" }}
    >
      {input}
    </Box>
  );
});

export default function AdminPage() {
  useDocumentTitle(undefined, `${SITE_TITLE} Admin`);
  const isPc = useIsPc();
  const { shops: loadedShops, fromSavedCopy, mutate: mutateShops } = useShops();
  // Edits start from these rows, and a list saved on this device may predate edits made elsewhere.
  const shops = fromSavedCopy ? undefined : loadedShops;
  const {
    data: drafts,
    error: draftsError,
    mutate: mutateDrafts,
  } = useMealRecordDrafts();

  const [desktopSection, setDesktopSection] =
    useState<Exclude<AdminSection, "settings">>("ledger");
  const [mobileSection, setMobileSection] = useState<AdminSection>("today");
  const activeSection: AdminSection = isPc ? desktopSection : mobileSection;

  const [keyword, setKeyword] = useState("");
  const deferredKeyword = useDeferredValue(keyword);
  const [categoryFilter, setCategoryFilter] = useState<CategoryType>("all");
  const [mealRecordFilter, setMealRecordFilter] =
    useState<MealRecordFilter>("all");
  const [wishLevels, setWishLevels] = useState<WishLevel[]>([]);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mobileLedgerView, setMobileLedgerView] =
    useState<MobileLedgerView>("list");
  const [editId, setEditId] = useState<string | null>(null);
  const [editTab, setEditTab] = useState<"info" | "mealRecord">("info");
  const [editingDraft, setEditingDraft] = useState<MealRecordDraft | null>(
    null,
  );
  const [showAdd, setShowAdd] = useState(false);
  const [showAddMealRecord, setShowAddMealRecord] = useState(false);
  const [addMealRecordPrefill, setAddMealRecordPrefill] =
    useState<MealRecordFormPrefill>();
  const [showAddMenu, setShowAddMenu] = useState(false);
  const [showTagManagement, setShowTagManagement] = useState(false);
  const [showPhotoImport, setShowPhotoImport] = useState(false);
  const [showShopEnrichment, setShowShopEnrichment] = useState(false);

  const [addingMode, setAddingMode] = useState(false);
  const [draftLatLng, setDraftLatLng] = useState<{
    lat: number;
    lng: number;
  } | null>(null);

  // One-shot fix so GPS jitter does not shuffle rows under the admin's cursor.
  const { coords } = useUserGeolocation({ watchPosition: false });
  const userLat = coords?.latitude;
  const userLng = coords?.longitude;
  const userLocation = useMemo(
    () =>
      userLat !== undefined && userLng !== undefined
        ? { lat: userLat, lng: userLng }
        : null,
    [userLat, userLng],
  );
  const origin = userLocation ?? DEFAULT_ORIGIN;

  const inbox = useMemo(() => buildAdminInbox(shops, drafts), [shops, drafts]);

  const filtered = useMemo(() => {
    const matchesKeyword = createQueryMatcher(deferredKeyword);
    return (
      shops?.filter((shop) => {
        if (!matchesKeyword(shop)) {
          return false;
        }
        if (categoryFilter !== "all" && shop.category !== categoryFilter) {
          return false;
        }
        return (
          matchesMealRecordFilter(shop, mealRecordFilter) &&
          matchesWishLevels(shop, wishLevels)
        );
      }) ?? []
    );
  }, [shops, deferredKeyword, categoryFilter, mealRecordFilter, wishLevels]);

  const sorted = useMemo(
    () => sortShopsByDistance(filtered, origin),
    [filtered, origin],
  );

  // Counts stay undefined until the shops load so the UI shows a placeholder, not 0.
  const total = shops?.length;
  // Same rules as the meal record filter, so a count matches its filtered list.
  const eatenCount = shops?.filter((shop) =>
    matchesMealRecordFilter(shop, "eaten"),
  ).length;
  const wishCount = shops?.filter((shop) =>
    matchesMealRecordFilter(shop, "wish"),
  ).length;
  const closedCount = shops?.filter((shop) =>
    matchesMealRecordFilter(shop, "closed"),
  ).length;
  const editShop = shops?.find((shop) => shop.id === editId);
  const mapPaneDisplay = {
    base: mobileLedgerView === "map" ? "block" : "none",
    lg: "block",
  };

  const handleEdit = (id: string, tab?: "mealRecord") => {
    setEditId(id);
    setEditTab(tab ?? "info");
  };

  const handleSelect = useCallback((id: string) => {
    setSelectedId(id);
    setMobileLedgerView("list");
  }, []);

  const handleShopDeleted = useCallback((id: string) => {
    setSelectedId((current) => (current === id ? null : current));
  }, []);

  const handleMapClick = useCallback(
    (latlng: { lat: number; lng: number } | null) => {
      if (!latlng) {
        setAddingMode(false);
        setDraftLatLng(null);
        return;
      }
      setDraftLatLng(latlng);
      setAddingMode(false);
      setShowAdd(true);
    },
    [],
  );

  return (
    <Box
      display="grid"
      gridTemplateRows={{ base: "52px 1fr", md: "56px 1fr" }}
      h="100vh"
      w="100vw"
      bg="nm.bg"
      overflow="hidden"
    >
      {/* Topbar */}
      <Box
        as="header"
        display="flex"
        alignItems="center"
        // Phones down to 320px have to fit the logo, ADMIN, two icons and 店舗追加 on one row.
        gap={{ base: "8px", md: "16px" }}
        px={{ base: "12px", md: "18px" }}
        bg="nm.paper"
        borderBottom="1px solid"
        borderBottomColor="nm.line"
        zIndex="800"
        position="relative"
      >
        <Box
          display="flex"
          alignItems="center"
          gap={{ base: "8px", md: "12px" }}
          flexShrink="0"
        >
          <Box
            boxSize="32px"
            rounded="full"
            bg="nm.ink"
            color="nm.paper"
            display="grid"
            placeItems="center"
            fontFamily="display"
            fontWeight="700"
            fontSize="15px"
            position="relative"
            flexShrink="0"
            _after={{
              content: '""',
              position: "absolute",
              top: "-2px",
              right: "-2px",
              w: "8px",
              h: "8px",
              rounded: "full",
              bg: "nm.shu",
              border: "1.5px solid",
              borderColor: "nm.paper",
            }}
          >
            麺
          </Box>
          <Box
            as="span"
            fontFamily="mono"
            fontSize="11px"
            letterSpacing="0.1em"
            bg="nm.ink"
            color="nm.paper"
            px="7px"
            py="3px"
            rounded="3px"
            ml={{ base: "0", md: "6px" }}
          >
            ADMIN
          </Box>
        </Box>

        {isPc && (
          <AdminSearchBox
            keyword={keyword}
            onKeywordChange={setKeyword}
            placement="header"
          />
        )}

        {/* The topbar has room for summary counts only on wide viewports; the list pane below shows the filtered total. */}
        <Box
          display={{ base: "none", "2xl": "flex" }}
          gap="18px"
          alignItems="baseline"
          flexShrink="0"
        >
          <AdminStat value={total} label="店舗" />
          <AdminStat value={eatenCount} label="食べた" />
          <AdminStat value={wishCount} label="気になる" tone="warning" />
          <AdminStat value={closedCount} label="閉店" />
        </Box>

        <Box
          ml="auto"
          display="flex"
          alignItems="center"
          gap={{ base: "4px", md: "8px" }}
          flexShrink="0"
        >
          {/* Selecting thousands of photos from a folder is a desktop job. */}
          <Button
            variant="plain"
            display={{ base: "none", md: "flex" }}
            alignItems="center"
            gap="6px"
            px="12px"
            py="8px"
            h="auto"
            minH="auto"
            rounded="nmMd"
            bg="nm.bg"
            color="nm.ink"
            border="1px solid"
            borderColor="nm.line"
            fontSize="13px"
            fontWeight={600}
            _hover={{ borderColor: "nm.ink" }}
            disabled={!shops}
            onClick={() => setShowPhotoImport(true)}
          >
            <LuImagePlus />
            写真から取り込み
          </Button>
          {/* Reviewing a whole batch is a desktop job, and the topbar has no room for this below lg. */}
          <Button
            variant="plain"
            display={{ base: "none", lg: "flex" }}
            alignItems="center"
            gap="6px"
            px="12px"
            py="8px"
            h="auto"
            minH="auto"
            rounded="nmMd"
            bg="nm.bg"
            color="nm.ink"
            border="1px solid"
            borderColor="nm.line"
            fontSize="13px"
            fontWeight={600}
            _hover={{ borderColor: "nm.ink" }}
            disabled={!shops}
            onClick={() => setShowShopEnrichment(true)}
          >
            <LuFileCheck />
            調査結果を取り込み
          </Button>
          {/* Forced DB backup is desktop-only, and the topbar is already tight below xl. */}
          <ForceBackupButton display={{ base: "none", xl: "flex" }} />
          <Button
            variant="plain"
            display="flex"
            alignItems="center"
            gap="6px"
            px={{ base: "10px", md: "12px" }}
            py="8px"
            h="auto"
            minH="auto"
            rounded="nmMd"
            bg="nm.bg"
            color="nm.ink"
            border="1px solid"
            borderColor="nm.line"
            fontSize="13px"
            fontWeight={600}
            _hover={{ borderColor: "nm.ink" }}
            onClick={() => setShowTagManagement(true)}
            aria-label="タグ管理"
          >
            <LuTags />
            <Box as="span" display={{ base: "none", md: "inline" }}>
              タグ管理
            </Box>
          </Button>
          <AccountLink />
        </Box>

        <Box position="relative" flexShrink="0">
          <Button
            variant="plain"
            display="flex"
            alignItems="center"
            gap="6px"
            px={{ base: "10px", md: "14px" }}
            py="8px"
            h="auto"
            minH="auto"
            rounded="nmMd"
            bg="nm.shu"
            color="nm.onAccent"
            fontSize="13px"
            fontWeight={600}
            _hover={{ bg: "nm.shuDeep" }}
            onClick={() => setShowAddMenu((v) => !v)}
          >
            <LuPlus />
            店舗追加
          </Button>

          {showAddMenu && (
            <>
              <Box
                position="fixed"
                inset="0"
                zIndex="850"
                onClick={() => setShowAddMenu(false)}
              />
              <Box
                position="absolute"
                top="calc(100% + 6px)"
                right="0"
                zIndex="860"
                bg="nm.paper"
                border="1px solid"
                borderColor="nm.line"
                rounded="nmMd"
                boxShadow="nmLg"
                minW="260px"
                p="6px"
                display="flex"
                flexDirection="column"
                gap="2px"
                animation="adm-modal-in 0.16s cubic-bezier(0.2, 0.8, 0.2, 1)"
              >
                <Button
                  variant="plain"
                  display="flex"
                  alignItems="center"
                  gap="12px"
                  p="10px 12px"
                  rounded="6px"
                  textAlign="left"
                  w="100%"
                  justifyContent="flex-start"
                  fontFamily="body"
                  _hover={{ bg: "nm.bg" }}
                  onClick={() => {
                    setShowAddMenu(false);
                    setShowAdd(true);
                  }}
                >
                  <Box
                    w="32px"
                    h="32px"
                    rounded="6px"
                    bg="nm.bg"
                    color="nm.shu"
                    display="grid"
                    placeItems="center"
                    flexShrink="0"
                  >
                    <CiSearch />
                  </Box>
                  <Box display="flex" flexDirection="column" gap="1px" minW="0">
                    <Box
                      as="span"
                      fontSize="13px"
                      fontWeight="600"
                      color="nm.ink"
                    >
                      フォームから追加
                    </Box>
                    <Box as="span" fontSize="12px" color="nm.inkMuted">
                      住所入力やPlace ID検索で追加
                    </Box>
                  </Box>
                </Button>
                <Button
                  variant="plain"
                  display="flex"
                  alignItems="center"
                  gap="12px"
                  p="10px 12px"
                  rounded="6px"
                  textAlign="left"
                  w="100%"
                  justifyContent="flex-start"
                  fontFamily="body"
                  _hover={{ bg: "nm.bg" }}
                  onClick={() => {
                    setShowAddMenu(false);
                    setAddingMode(true);
                    setDesktopSection("ledger");
                    setMobileSection("ledger");
                    setMobileLedgerView("map");
                  }}
                >
                  <Box
                    w="32px"
                    h="32px"
                    rounded="6px"
                    bg="nm.bg"
                    color="nm.shu"
                    display="grid"
                    placeItems="center"
                    flexShrink="0"
                  >
                    <CiLocationOn />
                  </Box>
                  <Box display="flex" flexDirection="column" gap="1px" minW="0">
                    <Box
                      as="span"
                      fontSize="13px"
                      fontWeight="600"
                      color="nm.ink"
                    >
                      地図上でピンを立てて追加
                    </Box>
                    <Box as="span" fontSize="12px" color="nm.inkMuted">
                      地図をクリックして位置を指定
                    </Box>
                  </Box>
                </Button>
              </Box>
            </>
          )}
        </Box>
      </Box>

      {/* Workspace container: optional desktop section sub-bar + active section */}
      <Box
        display="grid"
        gridTemplateRows={{ base: "1fr", md: "38px 1fr" }}
        h="100%"
        minH="0"
        overflow="hidden"
      >
        {/* Desktop workspace switcher (keeps topbar compact for existing layout contracts) */}
        <Box
          as="nav"
          display={{ base: "none", md: "flex" }}
          alignItems="center"
          gap="4px"
          px="18px"
          bg="nm.bgSoft"
          borderBottom="1px solid"
          borderBottomColor="nm.line"
          aria-label="管理ワークスペース"
        >
          {(
            [
              { id: "ledger", label: "店舗台帳", icon: LuBookOpen, badge: 0 },
              {
                id: "today",
                label: "今日",
                icon: LuCamera,
                badge: drafts?.length ?? 0,
              },
              {
                id: "inbox",
                label: "整理する",
                icon: LuInbox,
                badge: inbox.totalCount,
              },
            ] as const
          ).map(({ id, label, icon: Icon, badge }) => {
            const active = desktopSection === id;
            return (
              <Button
                key={id}
                aria-current={active ? "page" : undefined}
                variant="plain"
                minW="auto"
                minH="auto"
                h="28px"
                px="10px"
                rounded="nmSm"
                fontSize="12px"
                fontWeight={active ? 700 : 500}
                bg={active ? "nm.paper" : "transparent"}
                color={active ? "nm.ink" : "nm.inkMuted"}
                border="1px solid"
                borderColor={active ? "nm.line" : "transparent"}
                _hover={{ color: "nm.ink" }}
                onClick={() => setDesktopSection(id)}
              >
                <Icon size={13} aria-hidden="true" />
                {label}
                {badge > 0 && (
                  <Box
                    as="span"
                    ml="2px"
                    px="5px"
                    rounded="full"
                    fontFamily="mono"
                    fontSize="11px"
                    bg={id === "today" ? "nm.shu" : "nm.bg"}
                    color={id === "today" ? "nm.paper" : "nm.inkSoft"}
                  >
                    {badge}
                  </Box>
                )}
              </Button>
            );
          })}
          <Button
            asChild
            variant="plain"
            minW="auto"
            minH="auto"
            h="28px"
            ml="auto"
            px="10px"
            rounded="nmSm"
            fontSize="12px"
            fontWeight={500}
            color="nm.inkMuted"
            _hover={{ color: "nm.ink" }}
          >
            <Link to={ADMIN_REQUESTS_PATH}>
              <LuChartColumn size={13} aria-hidden="true" />
              リクエスト
            </Link>
          </Button>
        </Box>

        {activeSection === "today" ? (
          <AdminTodayView
            shops={shops}
            drafts={drafts}
            draftsError={draftsError}
            onRetryDrafts={() => void mutateDrafts()}
            inboxCount={inbox.totalCount}
            userLocation={userLocation}
            onEditDraft={setEditingDraft}
            onOpenAddMealRecord={(prefill) => {
              setAddMealRecordPrefill(prefill);
              setShowAddMealRecord(true);
            }}
            onOpenAddShop={() => setShowAdd(true)}
            onGoInbox={() => {
              setDesktopSection("inbox");
              setMobileSection("inbox");
            }}
            onGoLedger={() => {
              setDesktopSection("ledger");
              setMobileSection("ledger");
            }}
          />
        ) : activeSection === "inbox" ? (
          <AdminInboxView
            inbox={inbox}
            draftsLoaded={drafts !== undefined}
            draftsError={draftsError}
            onRetryDrafts={() => void mutateDrafts()}
            onEditDraft={setEditingDraft}
            onEditShop={handleEdit}
            onOpenPhotoImport={() => setShowPhotoImport(true)}
            onOpenShopEnrichment={() => setShowShopEnrichment(true)}
          />
        ) : activeSection === "settings" ? (
          <AdminSettingsView
            shopsLoaded={Boolean(shops)}
            onOpenTagManagement={() => setShowTagManagement(true)}
            onOpenPhotoImport={() => setShowPhotoImport(true)}
            onOpenShopEnrichment={() => setShowShopEnrichment(true)}
          />
        ) : (
          <Box
            display="grid"
            gridTemplateColumns={{
              base: "1fr",
              lg: "minmax(380px, 0.9fr) 1.6fr",
            }}
            gridTemplateRows={{ base: "auto 1fr", lg: "1fr" }}
            h="100%"
            minH="0"
            overflow="hidden"
          >
            {/* Narrow-viewport ledger sub-switch: リスト / 地図 (matches lg split breakpoint) */}
            <Box
              display={{ base: "flex", lg: "none" }}
              gap="6px"
              px="12px"
              py="6px"
              bg="nm.bgSoft"
              borderBottom="1px solid"
              borderBottomColor="nm.line"
            >
              <Button
                variant="plain"
                flex="1"
                h="30px"
                minH="30px"
                rounded="nmSm"
                fontSize="12px"
                fontWeight={mobileLedgerView === "list" ? 700 : 500}
                bg={mobileLedgerView === "list" ? "nm.paper" : "transparent"}
                color={mobileLedgerView === "list" ? "nm.ink" : "nm.inkMuted"}
                border="1px solid"
                borderColor={
                  mobileLedgerView === "list" ? "nm.line" : "transparent"
                }
                aria-label="リストを表示"
                onClick={() => setMobileLedgerView("list")}
              >
                <LuList size={13} aria-hidden="true" />
                リスト
              </Button>
              <Button
                variant="plain"
                flex="1"
                h="30px"
                minH="30px"
                rounded="nmSm"
                fontSize="12px"
                fontWeight={mobileLedgerView === "map" ? 700 : 500}
                bg={mobileLedgerView === "map" ? "nm.paper" : "transparent"}
                color={mobileLedgerView === "map" ? "nm.ink" : "nm.inkMuted"}
                border="1px solid"
                borderColor={
                  mobileLedgerView === "map" ? "nm.line" : "transparent"
                }
                aria-label="地図を表示"
                onClick={() => setMobileLedgerView("map")}
              >
                <LuMap size={13} aria-hidden="true" />
                地図
              </Button>
            </Box>
            {shops ? (
              <AdminMap
                shops={shops}
                filtered={filtered}
                selectedId={selectedId}
                onSelect={handleSelect}
                addingMode={addingMode}
                onMapClick={handleMapClick}
                draftLatLng={draftLatLng}
                display={mapPaneDisplay}
              />
            ) : (
              <Box display={mapPaneDisplay} bg="nm.bgSoft">
                {/* On lg+ the list pane beside it already shows the load state. */}
                <Box hideFrom="lg">
                  <ShopsLoadState latestOnly />
                </Box>
              </Box>
            )}

            {/* List pane */}
            <Box
              display={{
                base: mobileLedgerView === "list" ? "grid" : "none",
                lg: "grid",
              }}
              // AdminFilters renders two grid children (filter bar + count bar).
              gridTemplateRows={{
                base: "auto auto auto 1fr",
                md: "auto auto 1fr",
              }}
              minH="0"
              bg="nm.paper"
              h="100%"
              overflow="hidden"
              pb={{ base: "70px", md: 0 }}
            >
              {!isPc && (
                <AdminSearchBox
                  keyword={keyword}
                  onKeywordChange={setKeyword}
                  placement="mobile"
                />
              )}
              <AdminFilters
                categoryFilter={categoryFilter}
                setCategoryFilter={setCategoryFilter}
                mealRecordFilter={mealRecordFilter}
                setMealRecordFilter={setMealRecordFilter}
                wishLevels={wishLevels}
                setWishLevels={setWishLevels}
                filteredCount={shops && filtered.length}
                totalCount={total}
                onClearAll={() => {
                  setCategoryFilter("all");
                  setMealRecordFilter("all");
                  setWishLevels([]);
                }}
              />
              <ShopsLoadState latestOnly>
                <Box h="100%" minH="0" overflow="hidden">
                  {isPc ? (
                    <AdminTable
                      shops={sorted}
                      selectedId={selectedId}
                      onSelect={setSelectedId}
                      onEdit={handleEdit}
                    />
                  ) : (
                    <MobileShopList
                      shops={sorted}
                      selectedId={selectedId}
                      onEdit={handleEdit}
                    />
                  )}
                </Box>
              </ShopsLoadState>
            </Box>
          </Box>
        )}
      </Box>

      {/* Mobile bottom nav (Astra field PWA: 今日 / 整理する / 店舗台帳 / 設定) */}
      <Box
        as="nav"
        aria-label="管理ナビゲーション"
        position="fixed"
        bottom="0"
        left="0"
        right="0"
        bg="nm.paper"
        borderTop="1px solid"
        borderTopColor="nm.line"
        display={{ base: "flex", md: "none" }}
        zIndex="700"
        p="6px 8px calc(6px + env(safe-area-inset-bottom))"
      >
        {(
          [
            { id: "today", label: "今日", icon: LuCamera, badge: 0 },
            {
              id: "inbox",
              label: "整理する",
              icon: LuInbox,
              badge: drafts?.length ?? 0,
            },
            { id: "ledger", label: "店舗台帳", icon: LuBookOpen, badge: 0 },
            { id: "settings", label: "設定", icon: LuSettings, badge: 0 },
          ] as const
        ).map(({ id, label, icon: Icon, badge }) => {
          const active = mobileSection === id;
          return (
            <Button
              key={id}
              variant="plain"
              flex="1"
              position="relative"
              display="flex"
              flexDirection="column"
              alignItems="center"
              gap="2px"
              py="6px"
              px="0"
              h="auto"
              minH="auto"
              fontSize="12px"
              fontWeight={active ? 700 : 500}
              aria-current={active ? "page" : undefined}
              color={active ? "nm.shu" : "nm.inkMuted"}
              onClick={() => setMobileSection(id)}
            >
              <Icon size={19} aria-hidden="true" />
              {label}
              {badge > 0 && (
                <Box
                  as="span"
                  position="absolute"
                  top="2px"
                  right="18%"
                  px="4px"
                  minW="16px"
                  h="16px"
                  rounded="full"
                  bg="nm.shu"
                  color="nm.paper"
                  fontFamily="mono"
                  fontSize="11px"
                  display="grid"
                  placeItems="center"
                >
                  {badge}
                </Box>
              )}
            </Button>
          );
        })}
      </Box>

      {editShop && (
        <ShopEditModal
          shop={editShop}
          open={!!editId}
          initialTab={editTab}
          onClose={() => setEditId(null)}
          onDeleted={handleShopDeleted}
        />
      )}

      {/* Add modal — mount fresh each time so state resets */}
      {showAdd && (
        <AddModal
          key={draftLatLng ? `${draftLatLng.lat},${draftLatLng.lng}` : "new"}
          open={true}
          onClose={() => {
            setShowAdd(false);
            setDraftLatLng(null);
          }}
          initialLatLng={draftLatLng ?? undefined}
        />
      )}

      {showPhotoImport && shops && (
        <PhotoImportModal
          shops={shops}
          open={true}
          onClose={() => setShowPhotoImport(false)}
          onShopsChanged={() => {
            void mutateShops();
          }}
        />
      )}

      {showShopEnrichment && (
        <ShopEnrichmentModal
          open={true}
          onClose={() => setShowShopEnrichment(false)}
        />
      )}

      {editingDraft && (
        <DraftMealRecordDialog
          key={editingDraft.id}
          draft={editingDraft}
          open={true}
          onClose={() => setEditingDraft(null)}
        />
      )}

      {showAddMealRecord && (
        <AddMealRecordDialog
          open={true}
          initialPrefill={addMealRecordPrefill}
          onClose={() => {
            setShowAddMealRecord(false);
            setAddMealRecordPrefill(undefined);
          }}
        />
      )}

      {showTagManagement && (
        <TagManagementModal
          open={true}
          onClose={() => setShowTagManagement(false)}
          onShopsChanged={() => {
            void mutateShops();
          }}
        />
      )}
    </Box>
  );
}
