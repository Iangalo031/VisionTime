"use client";

import * as React from "react";
import { ThemeProvider as NextThemesProvider } from "next-themes";

export type BrandTheme = "visiontime" | "bigbrew";

type BrandThemeContextValue = {
  brandTheme: BrandTheme;
  setBrandTheme: (theme: BrandTheme) => void;
  mounted: boolean;
};

const BRAND_THEME_STORAGE_KEY = "visiontime-brand-theme";
const BrandThemeContext = React.createContext<BrandThemeContextValue | null>(null);

function isBrandTheme(value: string | null): value is BrandTheme {
  return value === "visiontime" || value === "bigbrew";
}

function BrandThemeBridge({ children }: { children: React.ReactNode }) {
  const [brandTheme, setBrandThemeState] = React.useState<BrandTheme>("visiontime");
  const [mounted, setMounted] = React.useState(false);

  const applyBrandTheme = React.useCallback((theme: BrandTheme) => {
    document.documentElement.dataset.brandTheme = theme;
  }, []);

  React.useEffect(() => {
    const stored = window.localStorage.getItem(BRAND_THEME_STORAGE_KEY);
    const nextTheme = isBrandTheme(stored) ? stored : "visiontime";
    setBrandThemeState(nextTheme);
    applyBrandTheme(nextTheme);
    setMounted(true);
  }, [applyBrandTheme]);

  const setBrandTheme = React.useCallback(
    (theme: BrandTheme) => {
      setBrandThemeState(theme);
      window.localStorage.setItem(BRAND_THEME_STORAGE_KEY, theme);
      applyBrandTheme(theme);
    },
    [applyBrandTheme],
  );

  return (
    <BrandThemeContext.Provider value={{ brandTheme, setBrandTheme, mounted }}>
      {children}
    </BrandThemeContext.Provider>
  );
}

export function ThemeProvider({
  children,
  ...props
}: React.ComponentProps<typeof NextThemesProvider>) {
  return (
    <NextThemesProvider {...props}>
      <BrandThemeBridge>{children}</BrandThemeBridge>
    </NextThemesProvider>
  );
}

export function useBrandTheme() {
  const context = React.useContext(BrandThemeContext);
  if (!context) {
    throw new Error("useBrandTheme must be used within ThemeProvider.");
  }
  return context;
}
