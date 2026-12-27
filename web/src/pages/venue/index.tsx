import { LazyBoundary } from "@/components/chunk-error-boundary.tsx";
import { ScrollPage } from "@/components/layout/scroll-page.tsx";
import { Button } from "@/components/ui/button.tsx";
import {
  useAdminEditor,
  useCurrentUser,
} from "@/features/auth/use-current-user.ts";
import { useVenueMealRecords } from "@/features/meal-records/api/use-venues.ts";
import { MealRecordGrid } from "@/features/meal-records/meal-record-grid.tsx";
import { MealRecordsLoadState } from "@/features/meal-records/meal-record-list.tsx";
import { BackToMapLink } from "@/features/search/search-navigation.tsx";
import { useDocumentTitle } from "@/utils/document-title.ts";
import { Box } from "@chakra-ui/react";
import { lazy, useState } from "react";
import { useParams } from "react-router";

const LazyMealRecordsAdmin = lazy(() =>
  import("@/features/meal-records/meal-record-editor.tsx").then((m) => ({
    default: m.MealRecordsAdmin,
  })),
);

export default function VenuePage() {
  const { venueId = "" } = useParams();
  const { data, error, isValidating, mutate } = useVenueMealRecords(venueId);
  const partialRecords = data ? undefined : error?.partialRecords;
  const isAdmin = useCurrentUser().type === "admin";
  const title =
    data?.venue.name ?? partialRecords?.[0]?.venue?.name ?? "催事・出店先";
  useDocumentTitle(title);
  const [managing, setManaging] = useState(false);
  // An open form leaves by its own キャンセル, so switching views never drops a draft or a save.
  const [formOpen, setFormOpen] = useState(false);
  useAdminEditor(formOpen);
  const [busy, setBusy] = useState(false);
  return (
    <ScrollPage size="wide">
      {(scrollParent) => (
        <>
          <BackToMapLink />
          <Box as="h1" fontSize="24px" fontWeight={700} mt="24px" mb="8px">
            {title}
          </Box>
          <Box
            display="flex"
            alignItems="center"
            justifyContent="space-between"
            gap="12px"
            mb="24px"
          >
            <Box as="p" fontSize="14px">
              ここで食べた記録
            </Box>
            {isAdmin && data && (
              <Button
                variant="outline"
                size="sm"
                disabled={formOpen || busy}
                onClick={() => setManaging((managing) => !managing)}
              >
                {managing ? "一覧に戻る" : "記録を管理"}
              </Button>
            )}
          </Box>
          {/* The admin manages the venue's records here, those served by no registered shop included. */}
          {isAdmin && data && managing ? (
            <LazyBoundary>
              <LazyMealRecordsAdmin
                scope={{ kind: "venue", venueId, venueName: data.venue.name }}
                mealRecords={data.mealRecords}
                error={error}
                isValidating={isValidating}
                onRetry={() => mutate()}
                onFormOpenChange={setFormOpen}
                onBusyChange={setBusy}
              />
            </LazyBoundary>
          ) : (
            <MealRecordsLoadState
              mealRecords={data?.mealRecords ?? partialRecords}
              partial={!!partialRecords}
              error={error}
              isValidating={isValidating}
              onRetry={() => mutate()}
            >
              {(mealRecords) => (
                <MealRecordGrid
                  mealRecords={mealRecords}
                  scrollParent={scrollParent}
                  showVenue={false}
                />
              )}
            </MealRecordsLoadState>
          )}
        </>
      )}
    </ScrollPage>
  );
}
