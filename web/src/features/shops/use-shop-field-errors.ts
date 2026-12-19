import { useRevealFirstError } from "@/components/use-reveal-first-error.ts";
import { shopFieldErrorMessage, toastShopFieldErrors } from "@/utils/toast.ts";
import { useCallback, useState } from "react";
import {
  clearShopFieldErrors,
  toShopFieldErrors,
  type FieldErrorType,
  type ShopFieldErrors,
  type UpdateShopField,
} from "./shop-field-errors.ts";

export function useShopFieldErrors<F extends UpdateShopField>({
  fieldsWithInput,
  tagsAvailable,
  title,
}: {
  fieldsWithInput: readonly F[];
  tagsAvailable: boolean;
  title: string;
}) {
  const [fieldErrors, setFieldErrors] = useState<ShopFieldErrors<F>>({});
  const { ref: formRef, reveal: revealFirstError } =
    useRevealFirstError<HTMLDivElement>();

  const errorOf = (field: F) => {
    const type = fieldErrors[field];
    return type && shopFieldErrorMessage(field, type);
  };

  const clearErrors = useCallback((fields: readonly F[]) => {
    setFieldErrors((errors) => clearShopFieldErrors(errors, fields));
  }, []);

  const showErrors = (
    errors: readonly { field: F; type: FieldErrorType }[],
  ) => {
    const hasInput = (field: F) =>
      fieldsWithInput.includes(field) && (field !== "tagIds" || tagsAvailable);
    const shown = errors.filter((e) => hasInput(e.field));
    if (shown.length > 0) {
      setFieldErrors(toShopFieldErrors(shown));
      revealFirstError();
    }
    toastShopFieldErrors(
      title,
      errors.filter((e) => !hasInput(e.field)),
    );
  };

  return {
    formRef,
    revealFirstError,
    errorOf,
    clearErrors,
    resetErrors: () => setFieldErrors({}),
    showErrors,
  };
}
