import { startTransition, useCallback, useState } from "react";

/**
 * Keeps text input responsive by updating local value urgently while deferring
 * downstream state propagation via `startTransition`, resyncing when `value`
 * changes externally.
 */
export function useTransitionInput(
  value: string,
  onChange: (next: string) => void,
): [string, (next: string) => void] {
  const [localValue, setLocalValue] = useState(value);
  const [prevValue, setPrevValue] = useState(value);
  if (prevValue !== value) {
    setLocalValue(value);
    setPrevValue(value);
  }

  const handleChange = useCallback(
    (next: string) => {
      setLocalValue(next);
      startTransition(() => {
        onChange(next);
      });
    },
    [onChange],
  );

  return [localValue, handleChange];
}
