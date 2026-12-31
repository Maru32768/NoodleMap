import { createSystem, defaultConfig, defineConfig } from "@chakra-ui/react";
import { nativeSelectAnatomy } from "@chakra-ui/react/anatomy";

// Text tokens keep 4.5:1 and graphic tokens 3:1 against the surfaces they sit on, in both modes (theme.test.ts).
export const NM_COLORS = {
  bg: { _light: "#f4ede0", _dark: "#1d1a16" },
  bgSoft: { _light: "#ebe1cf", _dark: "#353029" },
  paper: { _light: "#faf6ec", _dark: "#282420" },
  // A focused input's fill.
  field: { _light: "#ffffff", _dark: "#2f2a25" },
  ink: { _light: "#1a1614", _dark: "#efe6d6" },
  inkSoft: { _light: "#3a322c", _dark: "#dbd0be" },
  inkBase: { _light: "#4f453b", _dark: "#cfc4b2" },
  inkMuted: { _light: "#6b5e52", _dark: "#b3a795" },
  // Icons, handles and input borders; text uses inkMuted.
  inkFaint: { _light: "#8c7e6f", _dark: "#8b7f71" },
  shu: { _light: "#b24638", _dark: "#e88674" },
  shuDeep: { _light: "#8c2e21", _dark: "#f4a898" },
  shuSoft: { _light: "#d97a6c", _dark: "#a5574a" },
  shuTint: { _light: "#fdf3f0", _dark: "#3b2520" },
  kincha: { _light: "#b88947", _dark: "#d6a865" },
  // kincha is too light to carry text; surfaces with text use this.
  kinchaDeep: { _light: "#8c6332", _dark: "#d6a865" },
  kinchaSoft: { _light: "#d4a96a", _dark: "#9c7a45" },
  matcha: { _light: "#63713a", _dark: "#a9bb72" },
  matchaDeep: { _light: "#526029", _dark: "#c3d18c" },
  matchaTint: { _light: "#f3f6eb", _dark: "#2b301f" },
  // Text and icons on the filled accents above and on ink.
  onAccent: { _light: "#ffffff", _dark: "#1d1a16" },
  link: { _light: "#2563eb", _dark: "#8ab4f8" },
  linkHover: { _light: "#1d4ed8", _dark: "#aecbfa" },
  sysNew: { _light: "#8c2e21", _dark: "#f0a090" },
  sysUpcoming: { _light: "#7a6436", _dark: "#d8bd7f" },
  sysClosingSoon: { _light: "#6e2117", _dark: "#e8968a" },
  sysClosurePlanned: { _light: "#5d6b78", _dark: "#a9b8c6" },
  sysTemporarilyClosed: { _light: "#3f4c59", _dark: "#8fa3b6" },
  sysOpen: { _light: "#6b7a3c", _dark: "#a9bb72" },
  sysClosed: { _light: "#1a1614", _dark: "#cfc6b6" },
  line: {
    _light: "rgba(26, 22, 20, 0.12)",
    _dark: "rgba(239, 230, 214, 0.14)",
  },
  lineStrong: {
    _light: "rgba(26, 22, 20, 0.22)",
    _dark: "rgba(239, 230, 214, 0.26)",
  },
  lineFaint: {
    _light: "rgba(26, 22, 20, 0.06)",
    _dark: "rgba(239, 230, 214, 0.07)",
  },
} as const;

// Chakra's own parts keep their light colors and take the app's surfaces in dark mode.
function chakraDark(light: string, dark: keyof typeof NM_COLORS) {
  return {
    value: { _light: `{colors.${light}}`, _dark: `{colors.nm.${dark}}` },
  };
}

const config = defineConfig({
  theme: {
    tokens: {
      colors: {
        // Thumbnails and category art look the same in both modes.
        nmFixed: {
          ink: { value: NM_COLORS.ink._light },
          paper: { value: NM_COLORS.paper._light },
        },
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
      radii: {
        nmSm: { value: "4px" },
        nmMd: { value: "8px" },
        nmLg: { value: "14px" },
      },
    },

    semanticTokens: {
      colors: {
        noodle: {
          solid: {
            value: {
              _light: "{colors.noodle.700}",
              _dark: "{colors.noodle.300}",
            },
          },
          contrast: {
            value: { _light: "white", _dark: "{colors.nm.onAccent}" },
          },
          subtle: {
            value: {
              _light: "{colors.noodle.50}",
              _dark: "{colors.noodle.950}",
            },
          },
          muted: {
            value: {
              _light: "{colors.noodle.100}",
              _dark: "{colors.noodle.900}",
            },
          },
          emphasized: {
            value: {
              _light: "{colors.noodle.800}",
              _dark: "{colors.noodle.200}",
            },
          },
          fg: {
            value: {
              _light: "{colors.noodle.900}",
              _dark: "{colors.noodle.200}",
            },
          },
          focusRing: {
            value: {
              _light: "{colors.noodle.600}",
              _dark: "{colors.noodle.300}",
            },
          },
        },
        nm: Object.fromEntries(
          Object.entries(NM_COLORS).map(([name, value]) => [name, { value }]),
        ),
        bg: {
          DEFAULT: chakraDark("white", "bg"),
          subtle: chakraDark("gray.50", "paper"),
          muted: chakraDark("gray.100", "bgSoft"),
          emphasized: chakraDark("gray.200", "bgSoft"),
          panel: chakraDark("white", "paper"),
          inverted: chakraDark("black", "ink"),
        },
        fg: {
          DEFAULT: chakraDark("black", "ink"),
          muted: chakraDark("gray.600", "inkMuted"),
          subtle: chakraDark("gray.400", "inkFaint"),
          inverted: chakraDark("gray.50", "bg"),
          // Chakra's red.500 reaches only 3.5:1 on paper.
          error: { value: "{colors.nm.shuDeep}" },
        },
        border: {
          DEFAULT: chakraDark("gray.200", "line"),
          muted: chakraDark("gray.100", "lineFaint"),
          subtle: chakraDark("gray.50", "lineFaint"),
          emphasized: chakraDark("gray.300", "lineStrong"),
        },
        gray: {
          contrast: chakraDark("white", "paper"),
          fg: chakraDark("gray.800", "ink"),
          subtle: chakraDark("gray.100", "bgSoft"),
          muted: chakraDark("gray.200", "bgSoft"),
          emphasized: chakraDark("gray.300", "lineStrong"),
          solid: chakraDark("gray.900", "ink"),
          focusRing: chakraDark("gray.400", "inkFaint"),
          border: chakraDark("gray.200", "line"),
        },
      },
      shadows: {
        nmSm: {
          value: {
            _light:
              "0 1px 2px rgba(26, 22, 20, 0.06), 0 1px 1px rgba(26, 22, 20, 0.04)",
            _dark:
              "0 1px 2px rgba(0, 0, 0, 0.32), 0 1px 1px rgba(0, 0, 0, 0.2)",
          },
        },
        nmMd: {
          value: {
            _light:
              "0 4px 14px rgba(26, 22, 20, 0.08), 0 2px 4px rgba(26, 22, 20, 0.05)",
            _dark:
              "0 4px 14px rgba(0, 0, 0, 0.4), 0 2px 4px rgba(0, 0, 0, 0.28)",
          },
        },
        nmLg: {
          value: {
            _light:
              "0 18px 48px rgba(26, 22, 20, 0.18), 0 6px 14px rgba(26, 22, 20, 0.08)",
            _dark:
              "0 18px 48px rgba(0, 0, 0, 0.55), 0 6px 14px rgba(0, 0, 0, 0.35)",
          },
        },
      },
    },
    recipes: {
      // Input borders need 3:1 against their surface; Chakra's border token draws them at about 1.3:1.
      input: {
        variants: { variant: { outline: { borderColor: "nm.inkFaint" } } },
      },
      textarea: {
        variants: { variant: { outline: { borderColor: "nm.inkFaint" } } },
      },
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
    slotRecipes: {
      nativeSelect: {
        slots: nativeSelectAnatomy.keys(),
        variants: {
          variant: { outline: { field: { borderColor: "nm.inkFaint" } } },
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
