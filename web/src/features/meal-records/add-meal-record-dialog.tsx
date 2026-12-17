import { ModalDialog } from "@/components/modal-dialog.tsx";
import { toaster } from "@/components/ui/toaster.tsx";
import { useMealRecordMutations } from "@/features/meal-records/api/use-meal-records.ts";
import {
  MealRecordForm,
  type RecordScope,
} from "@/features/meal-records/meal-record-form.tsx";
import { useState } from "react";

const ALL: RecordScope = { kind: "all" };

/** The admin adds a 食べた記録 with no shop or venue preset, e.g. at a 催事 that has no page yet. */
export function AddMealRecordDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { addMealRecord, updateMealRecord } = useMealRecordMutations();
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <ModalDialog
      open={open}
      // A backdrop click or Esc leaves an edited draft open; キャンセル discards it.
      onOpenChange={(open) => !open && !dirty && !busy && onClose()}
      width="100%"
      maxWidth="640px"
      title="食べた記録を追加"
      // Sticky elements stop at the padding: the form's action row is the footer.
      bodyProps={{ pb: 0 }}
    >
      {/* The dialog mounts its content fresh on each open and unmounts it after the close animation. */}
      <MealRecordForm
        scope={ALL}
        onDirtyChange={setDirty}
        onBusyChange={setBusy}
        onCancel={onClose}
        onSave={(input, savedId) =>
          savedId ? updateMealRecord(savedId, input) : addMealRecord(input)
        }
        onSaved={() => {
          onClose();
          toaster.success({ description: "食べた記録を保存しました" });
        }}
      />
    </ModalDialog>
  );
}
