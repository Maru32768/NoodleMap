import { ModalDialog } from "@/components/modal-dialog.tsx";
import { toaster } from "@/components/ui/toaster.tsx";
import {
  type MealRecordDraft,
  useMealRecordDraftMutations,
} from "@/features/meal-records/api/use-meal-record-drafts.ts";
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
  draft: MealRecordDraft;
  open: boolean;
  onClose: () => void;
}) {
  const { updateDraft, publishDraft } = useMealRecordDraftMutations();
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
        draftRecord={draft}
        onDirtyChange={setDirty}
        onBusyChange={setBusy}
        onCancel={onClose}
        onSaveDraft={(input) => updateDraft(draft.id, input)}
        onPublishDraft={publishDraft}
        onSaved={(mode) => {
          onClose();
          toaster.success({
            description:
              mode === "draft" ? "下書きを保存しました" : "下書きを公開しました",
          });
        }}
      />
    </ModalDialog>
  );
}
