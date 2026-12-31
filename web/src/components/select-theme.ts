import { mapValues } from "es-toolkit";
import type { Theme } from "react-select";

// Each color reads a CSS variable that only dark mode sets (index.css), so light mode keeps react-select's defaults.
export function selectTheme(theme: Theme): Theme {
  return {
    ...theme,
    colors: mapValues(
      theme.colors,
      (value, name) => `var(--nm-select-${name}, ${value})`,
    ),
  };
}
