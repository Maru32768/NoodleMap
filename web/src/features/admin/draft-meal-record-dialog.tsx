import { ModalDialog } from "@/components/modal-dialog.tsx";
import { toaster } from "@/components/ui/toaster.tsx";
import {
  type MealRecord,
  useMealRecordMutations,
} from "@/features/meal-records/api/use-meal-records.ts";
import {
  MealRecordForm,
  type RecordScope,
} from "@/features/meal-records/meal-record-form.tsx";
import { useState } from "react";

const ALL_SCOPE: RecordScope = { kind: "all" };

export function DraftMealRecordDialog({
  draft,
  open,
  onClose,
}: {
  draft: MealRecord;
  open: boolean;
  onClose: () => void;
}) {
  const { updateMealRecord } = useMealRecordMutations();
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);

  return (
    <ModalDialog
      open={open}
      onOpenChange={(isOpen) => !isOpen && !dirty && !busy && onClose()}
      width="100%"
      maxWidth="640px"
      title="下書きを編集･公開"
      bodyProps={{ pb: 0 }}
    >
      <MealRecordForm
        scope={ALL_SCOPE}
        mealRecord={draft}
        onDirtyChange={setDirty}
        onBusyChange={setBusy}
        onCancel={onClose}
        onSave={(input) => updateMealRecord(draft.id, input)}
        onSaved={() => {
          onClose();
          toaster.success({ description: "食べた記録を保存しました" });
        }}
      />
    </ModalDialog>
  );
}
