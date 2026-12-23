/**
 * Paletas do painel e da landing (teste reversível).
 * Azul céu + Branco é o padrão (escolha do Antony, 2026-12-23);
 * Preto & Branco puro continua como opção. A escolha fica no aparelho
 * (localStorage) e NÃO toca a página pública /p/:slug, que mantém
 * a cor do negócio via variáveis inline no elemento raiz dela.
 */
export type PaletteId =
  | "azul-ceu"
  | "preto-branco"
  | "verde-floresta"
  | "azul-profundo"
  | "vinho"
  | "terracota";

export const DEFAULT_PALETTE: PaletteId = "azul-ceu";

export const PALETTE_STORAGE_KEY = "agendai-palette";

export const PALETTES: Array<{
  id: PaletteId;
  name: string;
  swatch: string;
  darkSwatch: string;
}> = [
  {
    id: "azul-ceu",
    name: "Azul céu + Branco",
    swatch: "#0EA5E9",
    darkSwatch: "#082F49",
  },
  {
    id: "preto-branco",
    name: "Preto & Branco puro",
    swatch: "#0A0A0A",
    darkSwatch: "#FFFFFF",
  },
  {
    id: "verde-floresta",
    name: "Verde Floresta",
    swatch: "#166534",
    darkSwatch: "#4ADE80",
  },
  {
    id: "azul-profundo",
    name: "Azul Profundo",
    swatch: "#1D4ED8",
    darkSwatch: "#60A5FA",
  },
  { id: "vinho", name: "Vinho", swatch: "#881337", darkSwatch: "#FB7185" },
  {
    id: "terracota",
    name: "Terracota",
    swatch: "#C2410C",
    darkSwatch: "#FB923C",
  },
];

export function isPaletteId(value: string | null): value is PaletteId {
  return PALETTES.some((p) => p.id === value);
}

export function storedPalette(): PaletteId {
  if (typeof window === "undefined") return DEFAULT_PALETTE;
  try {
    const value = window.localStorage.getItem(PALETTE_STORAGE_KEY);
    return isPaletteId(value) ? value : DEFAULT_PALETTE;
  } catch {
    return DEFAULT_PALETTE;
  }
}

export function applyPalette(id: PaletteId): void {
  if (typeof document === "undefined") return;
  if (id === "preto-branco")
    document.documentElement.removeAttribute("data-palette");
  else document.documentElement.dataset.palette = id;
}

export function setPalette(id: PaletteId): void {
  try {
    window.localStorage.setItem(PALETTE_STORAGE_KEY, id);
  } catch {
    /* sessão apenas */
  }
  applyPalette(id);
  window.dispatchEvent(new Event("agendai-palette-change"));
}
