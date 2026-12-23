import js from "@eslint/js";
import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import eslintPluginUnicorn from "eslint-plugin-unicorn";
import globals from "globals";
import tseslint from "typescript-eslint";

const tsconfigRootDir = import.meta.dirname;

export default tseslint.config(
  { ignores: ["dist", ".react-router", "coverage", "storybook-static"] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: 2023,
      globals: globals.builtin,
      parserOptions: {
        projectService: true,
        tsconfigRootDir,
      },
    },
    plugins: {
      react,
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
      unicorn: eslintPluginUnicorn,
    },
    settings: {
      react: {
        version: "detect",
      },
    },
    rules: {
      ...react.configs.recommended.rules,
      ...reactHooks.configs.recommended.rules,
      "react/jsx-uses-react": "off",
      "react/react-in-jsx-scope": "off",
      "@typescript-eslint/no-empty-object-type": "off",
      "react/prop-types": "off",
      "@typescript-eslint/switch-exhaustiveness-check": "error",
      curly: ["error", "all"],
    },
  },
  {
    files: ["src/pages/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "JSXAttribute[name.name=/^(minH|minHeight)$/][value.value=/100d?vh/]",
          message:
            '#root has fixed viewport height with overflow:hidden; use <ScrollPage> or h="100%" overflowY="auto" instead of minH/minHeight="100vh".',
        },
        {
          selector:
            "JSXAttribute[name.name=/^(minH|minHeight)$/] JSXExpressionContainer Literal[value=/100d?vh/]",
          message:
            '#root has fixed viewport height with overflow:hidden; use <ScrollPage> or h="100%" overflowY="auto" instead of minH/minHeight="100vh".',
        },
      ],
    },
  },
);
