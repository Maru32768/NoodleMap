import { mapValues } from "es-toolkit";
import type { Theme } from "react-select";

// Each color reads a CSS variable from index.css and falls back to react-select's default where none is set.
export function selectTheme(theme: Theme): Theme {
  return {
    ...theme,
    colors: mapValues(
      theme.colors,
      (value, name) => `var(--nm-select-${name}, ${value})`,
    ),
  };
}
