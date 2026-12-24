import { ModalDialog } from "@/components/modal-dialog.tsx";
import { toaster } from "@/components/ui/toaster.tsx";
import { useMealRecordDraftMutations } from "@/features/meal-records/api/use-meal-record-drafts.ts";
import { useMealRecordMutations } from "@/features/meal-records/api/use-meal-records.ts";
import {
  MealRecordForm,
  type MealRecordFormPrefill,
  type RecordScope,
} from "@/features/meal-records/meal-record-form.tsx";
import { useState } from "react";

const ALL: RecordScope = { kind: "all" };

/** The admin adds a 食べた記録 with no shop or venue preset, e.g. at a 催事 that has no page yet. */
export function AddMealRecordDialog({
  open,
  initialPrefill,
  onClose,
}: {
  open: boolean;
  initialPrefill?: MealRecordFormPrefill;
  onClose: () => void;
}) {
  const { addMealRecord, updateMealRecord } = useMealRecordMutations();
  const { createDraft, updateDraft, publishDraft } =
    useMealRecordDraftMutations();
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <ModalDialog
      open={open}
      // A backdrop click or Esc leaves an edited draft open; キャンセル discards it.
      onOpenChange={(isOpen) => !isOpen && !dirty && !busy && onClose()}
      width="100%"
      maxWidth="640px"
      title="食べた記録を追加"
      // Sticky elements stop at the padding: the form's action row is the footer.
      bodyProps={{ pb: 0 }}
    >
      {/* The dialog mounts its content fresh on each open and unmounts it after the close animation. */}
      <MealRecordForm
        scope={ALL}
        initialPrefill={initialPrefill}
        onDirtyChange={setDirty}
        onBusyChange={setBusy}
        onCancel={onClose}
        onSave={(input, savedId) =>
          savedId ? updateMealRecord(savedId, input) : addMealRecord(input)
        }
        onSaveDraft={(input, savedDraftId) =>
          savedDraftId ? updateDraft(savedDraftId, input) : createDraft(input)
        }
        onPublishDraft={publishDraft}
        onSaved={(mode) => {
          onClose();
          toaster.success({
            description:
              mode === "draft"
                ? "下書きを保存しました"
                : "食べた記録を保存しました",
          });
        }}
      />
    </ModalDialog>
  );
}
