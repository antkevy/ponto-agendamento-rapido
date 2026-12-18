import { useCallback, useSyncExternalStore } from "react";
import {
  applyTheme,
  currentTheme,
  setThemePreference,
  storedTheme,
  THEME_STORAGE_KEY,
  type Theme,
} from "@/lib/theme-boot";

export type { Theme } from "@/lib/theme-boot";

const listeners = new Set<() => void>();
let media: MediaQueryList | undefined;
let mediaListener: ((event: MediaQueryListEvent) => void) | undefined;
let storageListener: ((event: StorageEvent) => void) | undefined;

function emit() {
  listeners.forEach((listener) => listener());
}

function subscribe(onStoreChange: () => void) {
  listeners.add(onStoreChange);

  if (typeof window !== "undefined") {
    if (!media && window.matchMedia) {
      media = window.matchMedia("(prefers-color-scheme: light)");
      mediaListener = (event) => {
        // O sistema só manda enquanto não houver escolha manual gravada.
        if (storedTheme() !== null) return;
        applyTheme(event.matches ? "light" : "dark");
        emit();
      };
      media.addEventListener("change", mediaListener);
    }
    if (!storageListener) {
      // Escolha feita em outra aba vale aqui também.
      storageListener = (event) => {
        if (event.key !== THEME_STORAGE_KEY) return;
        const next = storedTheme();
        if (next) applyTheme(next);
        emit();
      };
      window.addEventListener("storage", storageListener);
    }
  }

  return () => {
    listeners.delete(onStoreChange);
    if (listeners.size === 0) {
      if (media && mediaListener) media.removeEventListener("change", mediaListener);
      if (storageListener) window.removeEventListener("storage", storageListener);
      media = undefined;
      mediaListener = undefined;
      storageListener = undefined;
    }
  };
}

function getSnapshot(): Theme {
  return currentTheme();
}

function getServerSnapshot(): Theme {
  return "dark";
}

export function useTheme() {
  const theme = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const toggle = useCallback(() => {
    const next: Theme = currentTheme() === "dark" ? "light" : "dark";
    // Grava a escolha: ela vence o sistema e sobrevive a reload/fechar.
    setThemePreference(next);
    emit();
  }, []);

  return { theme, toggle };
}
