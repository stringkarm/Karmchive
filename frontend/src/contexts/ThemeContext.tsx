import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { AccentColor, LayoutDensity, ThemeMode } from "@/lib/types";

interface ThemeContextValue {
  theme: ThemeMode;
  resolvedTheme: "light" | "dark";
  accentColor: AccentColor;
  layoutDensity: LayoutDensity;
  setTheme: (theme: ThemeMode) => void;
  setAccentColor: (accent: AccentColor) => void;
  setLayoutDensity: (density: LayoutDensity) => void;
  applyPreferences: (prefs: {
    theme?: ThemeMode;
    accent_color?: AccentColor;
    layout_density?: LayoutDensity;
  }) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

const STORAGE_THEME = "karmchive.theme";
const STORAGE_ACCENT = "karmchive.accent";
const STORAGE_DENSITY = "karmchive.density";

function getSystemTheme(): "light" | "dark" {
  if (typeof window === "undefined") return "light";
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<ThemeMode>(
    () => (localStorage.getItem(STORAGE_THEME) as ThemeMode) || "light"
  );
  const [accentColor, setAccentState] = useState<AccentColor>(
    () => (localStorage.getItem(STORAGE_ACCENT) as AccentColor) || "walnut"
  );
  const [layoutDensity, setDensityState] = useState<LayoutDensity>(
    () => (localStorage.getItem(STORAGE_DENSITY) as LayoutDensity) || "comfortable"
  );
  const [systemTheme, setSystemTheme] = useState<"light" | "dark">(getSystemTheme);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const listener = (e: MediaQueryListEvent) => setSystemTheme(e.matches ? "dark" : "light");
    media.addEventListener("change", listener);
    return () => media.removeEventListener("change", listener);
  }, []);

  const resolvedTheme = theme === "system" ? systemTheme : theme;

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("dark", resolvedTheme === "dark");
    root.setAttribute("data-accent", accentColor);
    root.setAttribute("data-density", layoutDensity);
    const metaTheme = document.getElementById("karmchive-theme-color");
    if (metaTheme) {
      metaTheme.setAttribute("content", resolvedTheme === "dark" ? "#0A0A0A" : "#FAFAFA");
    }
    localStorage.setItem(STORAGE_THEME, theme);
    localStorage.setItem(STORAGE_ACCENT, accentColor);
    localStorage.setItem(STORAGE_DENSITY, layoutDensity);
  }, [theme, resolvedTheme, accentColor, layoutDensity]);

  const applyPreferences = (prefs: {
    theme?: ThemeMode;
    accent_color?: AccentColor;
    layout_density?: LayoutDensity;
  }) => {
    if (prefs.theme) setThemeState(prefs.theme);
    if (prefs.accent_color) setAccentState(prefs.accent_color);
    if (prefs.layout_density) setDensityState(prefs.layout_density);
  };

  return (
    <ThemeContext.Provider
      value={{
        theme,
        resolvedTheme,
        accentColor,
        layoutDensity,
        setTheme: setThemeState,
        setAccentColor: setAccentState,
        setLayoutDensity: setDensityState,
        applyPreferences,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used inside ThemeProvider");
  return ctx;
}
