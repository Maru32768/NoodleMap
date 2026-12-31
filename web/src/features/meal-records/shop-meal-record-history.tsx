import { Button } from "@/components/ui/button.tsx";
import { useMealRecords } from "@/features/meal-records/api/use-meal-records.ts";
import {
  MealRecordList,
  MealRecordsLoadState,
} from "@/features/meal-records/meal-record-list.tsx";
import { Box } from "@chakra-ui/react";

/** A shop's 食べた記録 for everyone, loaded when shown; メモ（自分用） only when the API returns it (admin). */
export function ShopMealRecordHistory({
  shopId,
  onAdd,
}: {
  shopId: string;
  onAdd?: (id: string) => void;
}) {
  const { mealRecords, error, isValidating, retry } = useMealRecords(shopId);
  const partial = !mealRecords && !!error?.partialRecords;

  return (
    <Box>
      <Box
        display="flex"
        alignItems="center"
        justifyContent="space-between"
        gap="0.5rem"
        mb="0.5rem"
        minH={onAdd ? "44px" : undefined}
      >
        <Box
          fontFamily="mono"
          fontSize="0.6875rem"
          letterSpacing="0.18em"
          color="nm.inkMuted"
          textTransform="uppercase"
        >
          食べた記録 - Records
        </Box>
        {onAdd && (
          <Button
            size="sm"
            variant="outline"
            position="relative"
            h="32px"
            color="nm.shu"
            borderColor="nm.shu"
            borderRadius="full"
            onClick={() => onAdd(shopId)}
            _after={{ content: '""', position: "absolute", inset: "-7px 0" }}
          >
            この店で記録
          </Button>
        )}
      </Box>
      <MealRecordsLoadState
        mealRecords={mealRecords ?? error?.partialRecords}
        partial={partial}
        error={error}
        isValidating={isValidating}
        onRetry={retry}
      >
        {(mealRecords) => (
          <MealRecordList mealRecords={mealRecords} contextShopId={shopId} />
        )}
      </MealRecordsLoadState>
    </Box>
  );
}
