import type { PaletteMode } from "@mui/material";
import { createTheme, type Theme } from "@mui/material/styles";

const lightPalette = {
  primary: {
    main: "#2f6f5e",
    contrastText: "#ffffff",
  },
  secondary: {
    main: "#8a6d2f",
  },
  background: {
    default: "#f3f5f4",
    paper: "#ffffff",
  },
  text: {
    primary: "#18221e",
    secondary: "#5d6a64",
  },
  divider: "rgba(24, 34, 30, 0.12)",
};

const darkPalette = {
  primary: {
    main: "#74c7ad",
    contrastText: "#08120e",
  },
  secondary: {
    main: "#d0b574",
  },
  background: {
    default: "#111513",
    paper: "#181d1b",
  },
  text: {
    primary: "#e7ece9",
    secondary: "#a2aea8",
  },
  divider: "rgba(231, 236, 233, 0.1)",
};

export function createAppTheme(mode: PaletteMode): Theme {
  const isDark = mode === "dark";
  const palette = isDark ? darkPalette : lightPalette;

  return createTheme({
    palette: {
      mode,
      ...palette,
      action: {
        selected: isDark ? "rgba(116, 199, 173, 0.14)" : "rgba(47, 111, 94, 0.1)",
        hover: isDark ? "rgba(231, 236, 233, 0.06)" : "rgba(24, 34, 30, 0.05)",
      },
    },
    shape: {
      borderRadius: 10,
    },
    typography: {
      fontFamily: '"Inter", "Segoe UI", system-ui, -apple-system, sans-serif',
      h4: {
        fontWeight: 700,
        letterSpacing: "-0.02em",
      },
      h5: {
        fontWeight: 700,
        letterSpacing: "-0.015em",
      },
      h6: {
        fontWeight: 600,
      },
      body2: {
        lineHeight: 1.6,
      },
      button: {
        fontWeight: 600,
        textTransform: "none",
      },
    },
    components: {
      MuiPaper: {
        defaultProps: {
          elevation: 0,
        },
        styleOverrides: {
          root: {
            backgroundImage: "none",
          },
        },
      },
      MuiButton: {
        defaultProps: {
          disableElevation: true,
        },
      },
      MuiListItemButton: {
        styleOverrides: {
          root: {
            borderRadius: 8,
          },
        },
      },
      MuiChip: {
        styleOverrides: {
          root: {
            fontWeight: 600,
          },
        },
      },
      MuiTooltip: {
        defaultProps: {
          arrow: true,
        },
      },
    },
  });
}
