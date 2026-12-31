import { createSystem, defaultConfig, defineConfig } from "@chakra-ui/react";

// Text tokens keep 4.5:1 and graphic tokens 3:1 against the surfaces they sit on (theme.test.ts).
export const NM_COLORS = {
  bg: "#f4ede0",
  bgSoft: "#ebe1cf",
  paper: "#faf6ec",
  ink: "#1a1614",
  inkSoft: "#3a322c",
  inkMuted: "#6b5e52",
  // Icons, handles and input borders; text uses inkMuted.
  inkFaint: "#8c7e6f",
  shu: "#b24638",
  shuDeep: "#8c2e21",
  shuSoft: "#d97a6c",
  kincha: "#b88947",
  // kincha is too light to carry text; surfaces with text use this.
  kinchaDeep: "#8c6332",
  kinchaSoft: "#d4a96a",
  matcha: "#63713a",
  line: "rgba(26, 22, 20, 0.12)",
  lineStrong: "rgba(26, 22, 20, 0.22)",
  lineFaint: "rgba(26, 22, 20, 0.06)",
} as const;

const config = defineConfig({
  theme: {
    tokens: {
      colors: {
        noodle: {
          50: { value: "#FFF7ED" },
          100: { value: "#FFE7CC" },
          200: { value: "#FFD0A3" },
          300: { value: "#FFB176" },
          400: { value: "#FF934D" },
          500: { value: "#E67633" },
          600: { value: "#C35A23" },
          700: { value: "#9C441A" },
          800: { value: "#6A2D10" },
          900: { value: "#421A09" },
          950: { value: "#260E04" },
        },
      },
      fonts: {
        display: {
          value:
            '"Shippori Mincho", "Hiragino Mincho ProN", "Yu Mincho", serif',
        },
        body: {
          value: '"Noto Sans JP", "Hiragino Sans", "Yu Gothic", sans-serif',
        },
        mono: {
          value: '"JetBrains Mono", ui-monospace, monospace',
        },
      },
      shadows: {
        nmSm: {
          value:
            "0 1px 2px rgba(26, 22, 20, 0.06), 0 1px 1px rgba(26, 22, 20, 0.04)",
        },
        nmMd: {
          value:
            "0 4px 14px rgba(26, 22, 20, 0.08), 0 2px 4px rgba(26, 22, 20, 0.05)",
        },
        nmLg: {
          value:
            "0 18px 48px rgba(26, 22, 20, 0.18), 0 6px 14px rgba(26, 22, 20, 0.08)",
        },
      },
      radii: {
        nmSm: { value: "4px" },
        nmMd: { value: "8px" },
        nmLg: { value: "14px" },
      },
    },

    semanticTokens: {
      colors: {
        noodle: {
          solid: { value: "{colors.noodle.700}" },
          contrast: { value: "white" },
          subtle: { value: "{colors.noodle.50}" },
          muted: { value: "{colors.noodle.100}" },
          emphasized: { value: "{colors.noodle.800}" },
          fg: { value: "{colors.noodle.900}" },
          focusRing: { value: "{colors.noodle.600}" },
        },
        nm: Object.fromEntries(
          Object.entries(NM_COLORS).map(([name, value]) => [name, { value }]),
        ),
      },
    },
    recipes: {
      button: {
        variants: {
          variant: {
            // The noodle palette has no semantic shades, so the default outline drew almost no border.
            outline: {
              bg: "nm.paper",
              color: "nm.ink",
              borderWidth: "1px",
              borderColor: "nm.lineStrong",
              boxShadow: "nmSm",
              _hover: { bg: "nm.bg", borderColor: "nm.ink" },
              _expanded: { bg: "nm.bg" },
            },
          },
        },
      },
    },
  },

  globalCss: {
    html: {
      colorPalette: "noodle",
      height: "100%",
      minHeight: "100vh",
      minWidth: "20rem",
    },
    body: {
      fontFamily: "body",
      fontWeight: "400",
      fontSize: "0.875rem",
      lineHeight: "1.6",
      color: "{colors.nm.ink}",
      background: "{colors.nm.bg}",
    },
    "#root": {
      width: "100vw",
      height: "100vh",
    },
  },
});

export const system = createSystem(defaultConfig, config);
