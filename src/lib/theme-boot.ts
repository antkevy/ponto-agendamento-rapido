/**
 * Tema global.
 *
 * A escolha manual do usuário (botão sol/lua) é gravada em localStorage e
 * vence o tema do sistema operacional nas próximas cargas. Sem escolha
 * gravada, o site segue o sistema. Antes não havia persistência: num
 * celular em modo escuro, alternar para claro durava só até o próximo
 * reload — daí a sensação de que "não há tema claro".
 */

export type Theme = "light" | "dark";

export const THEME_STORAGE_KEY = "agendai-theme";

/** Fundo pintado no <html> antes do CSS carregar, para não haver flash. */
const THEME_BACKGROUND: Record<Theme, string> = {
  light: "#ffffff",
  dark: "#0A0A0A",
};

export function systemTheme(): Theme {
  if (typeof window === "undefined" || !window.matchMedia) return "dark";
  return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

/** Preferência manual gravada, ou null se o usuário nunca escolheu. */
export function storedTheme(): Theme | null {
  if (typeof window === "undefined") return null;
  try {
    const value = window.localStorage.getItem(THEME_STORAGE_KEY);
    return value === "light" || value === "dark" ? value : null;
  } catch {
    return null;
  }
}

/** Tema que deve valer agora: escolha manual, senão o sistema. */
export function preferredTheme(): Theme {
  return storedTheme() ?? systemTheme();
}

export function currentTheme(): Theme {
  if (typeof document === "undefined") return "dark";
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

export function applyTheme(theme: Theme): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.classList.toggle("dark", theme === "dark");
  root.style.colorScheme = theme;
  root.style.backgroundColor = THEME_BACKGROUND[theme];
}

/** Grava a escolha manual e aplica. É o que o botão de tema chama. */
export function setThemePreference(theme: Theme): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Sem storage (modo privado etc.) o tema vale só nesta sessão.
  }
  applyTheme(theme);
}

/**
 * Executado inline no <head>, antes da folha de estilo e da primeira
 * pintura: lê a preferência gravada (ou o sistema) e já aplica a classe
 * `dark` e o fundo no <html>, então a página nasce no tema certo, sem
 * renderizar escura e virar clara depois. Mudanças do sistema só valem
 * enquanto não houver escolha manual gravada.
 */
export const THEME_BOOT_SCRIPT = `(function(){try{var r=document.documentElement,k="${THEME_STORAGE_KEY}",m=window.matchMedia&&window.matchMedia("(prefers-color-scheme: light)"),saved=null;try{saved=window.localStorage.getItem(k)}catch(e){}var set=function(theme){var dark=theme==="dark";r.classList.toggle("dark",dark);r.style.colorScheme=theme;r.style.backgroundColor=dark?"${THEME_BACKGROUND.dark}":"${THEME_BACKGROUND.light}"};try{var pal=window.localStorage.getItem("agendai-palette")||"azul-ceu";if(pal!=="preto-branco")r.dataset.palette=pal}catch(e){r.dataset.palette="azul-ceu"}set(saved==="light"||saved==="dark"?saved:m&&m.matches?"light":"dark");if(m&&m.addEventListener){m.addEventListener("change",function(e){var s=null;try{s=window.localStorage.getItem(k)}catch(err){}if(s!=="light"&&s!=="dark"){set(e.matches?"light":"dark")}})}}catch(e){document.documentElement.classList.add("dark");document.documentElement.style.colorScheme="dark"}})();`;
