/**
 * Sistema de cores 100% configurável.
 *
 * As cores escolhidas na Dashboard (Aparência → Cores do Tema) são aplicadas
 * SOMENTE na página pública de agendamento (/p/:slug), via variáveis CSS
 * no elemento raiz dessa página. O restante do sistema usa os padrões.
 */

import type React from "react";

export type AppearanceKey =
  | "primary"
  | "secondary"
  | "accent"
  | "button"
  | "icon"
  | "link"
  | "badge"
  | "card"
  | "border"
  | "background"
  | "header"
  | "input"
  | "hover"
  | "text"
  | "textMuted";

export type Appearance = Record<AppearanceKey, string>;

/**
 * Cores do tema persistidas por profissional (coluna profissionais.theme_colors).
 * Visíveis para todos os visitantes da página pública de agendamento (/p/:slug).
 */
export type ProfessionalTheme = {
  light?: Appearance;
  dark?: Appearance;
};

export const APPEARANCE_FIELDS: Array<{ key: AppearanceKey; label: string; hint: string }> = [
  { key: "primary", label: "Cor Primária", hint: "Identidade principal da marca" },
  { key: "secondary", label: "Cor Secundária", hint: "Superfícies de apoio" },
  { key: "accent", label: "Cor de Destaque", hint: "Ênfase e estados ativos" },
  { key: "button", label: "Cor dos Botões", hint: "Botões principais e gradientes" },
  { key: "icon", label: "Cor dos Ícones", hint: "Ícones decorativos" },
  { key: "link", label: "Cor dos Links", hint: "Links de texto" },
  { key: "badge", label: "Cor dos Badges", hint: "Selos e etiquetas" },
  { key: "card", label: "Cor dos Cards", hint: "Superfície elevada" },
  { key: "border", label: "Cor das Bordas", hint: "Contornos e divisores" },
  { key: "background", label: "Cor do Fundo", hint: "Fundo geral das páginas" },
  { key: "header", label: "Cor do Header", hint: "Topo e barras fixas" },
  { key: "input", label: "Cor dos Inputs", hint: "Fundo dos campos" },
  { key: "hover", label: "Cor dos Hover", hint: "Realce ao passar o mouse" },
  { key: "text", label: "Cor do Texto Principal", hint: "Títulos e conteúdo" },
  { key: "textMuted", label: "Cor do Texto Secundário", hint: "Legendas e apoios" },
];

/**
 * Preset claro da página pública — Verde Floresta sobre branco.
 * A cor da marca padrão não é mais o preto puro: o verde floresta escuro
 * combina com a paleta Preto & Branco do painel, tem cara de barbearia/
 * bem-estar e mantém contraste alto no branco (7,1:1). Texto continua
 * quase preto para leitura; quem já salvou cor própria mantém a sua.
 */
export const LIGHT_PRESET: Appearance = {
  primary: "#166534",
  secondary: "#F0FDF4",
  accent: "#166534",
  button: "#166534",
  icon: "#166534",
  link: "#166534",
  badge: "#166534",
  card: "#FFFFFF",
  border: "#E5E5E5",
  background: "#FFFFFF",
  header: "#FFFFFF",
  input: "#FFFFFF",
  hover: "#F5F5F5",
  text: "#0A0A0A",
  textMuted: "#737373",
};

/**
 * Preset escuro da página pública — o mesmo Verde Floresta, num tom mais
 * claro para continuar legível sobre o preto dominante.
 */
export const DARK_PRESET: Appearance = {
  primary: "#4ADE80",
  secondary: "#262626",
  accent: "#4ADE80",
  button: "#4ADE80",
  icon: "#4ADE80",
  link: "#4ADE80",
  badge: "#4ADE80",
  card: "#171717",
  border: "#2E2E2E",
  background: "#0A0A0A",
  header: "#171717",
  input: "#262626",
  hover: "#262626",
  text: "#F5F5F5",
  textMuted: "#A3A3A3",
};

export const COLOR_PRESETS: Array<{ name: string; color: string; darkColor?: string }> = [
  { name: "Vinho", color: "#881337", darkColor: "#B3123F" },
  { name: "Verde Floresta", color: "#166534", darkColor: "#4ADE80" },
  // Preto no claro, branco no escuro: o visual Preto & Branco da
  // reformulação, como opção de marca da página pública.
  { name: "Preto & Branco", color: "#0A0A0A", darkColor: "#FFFFFF" },
  { name: "Preto & Ciano", color: "#22D3EE" },
  { name: "Azul", color: "#0284C7" },
  { name: "Dourado", color: "#EAB308" },
  { name: "Vermelho", color: "#DC2626" },
  { name: "Verde", color: "#16A34A" },
  { name: "Roxo", color: "#7C3AED" },
  { name: "Laranja", color: "#EA580C" },
];

const KEY_LIGHT = "agendai-appearance-light";
const KEY_DARK = "agendai-appearance-dark";

export function storageKey(mode: "light" | "dark") {
  return mode === "dark" ? KEY_DARK : KEY_LIGHT;
}

export function loadAppearance(mode: "light" | "dark", saved?: Appearance | null): Appearance {
  const base = mode === "dark" ? DARK_PRESET : LIGHT_PRESET;
  let merged = base;
  if (typeof window !== "undefined") {
    try {
      const raw = window.localStorage.getItem(storageKey(mode));
      if (raw) merged = { ...merged, ...(JSON.parse(raw) as Partial<Appearance>) };
    } catch {
      /* ignore */
    }
  }
  // As cores salvas no banco (visíveis para o público) têm prioridade sobre o
  // ajuste local do dono, para que todos vejam o mesmo visual.
  if (saved) merged = { ...merged, ...saved };
  return sanitizeSurfaces(mode, merged);
}

/** Luminância relativa (WCAG) de uma cor hex; -1 se não for hex de 6 dígitos. */
function luminance(color: string): number {
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) return -1;
  const hex = color.slice(1);
  const toLin = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return (
    0.2126 * toLin(parseInt(hex.slice(0, 2), 16)) +
    0.7152 * toLin(parseInt(hex.slice(2, 4), 16)) +
    0.0722 * toLin(parseInt(hex.slice(4, 6), 16))
  );
}

/**
 * Garante que o modo escolhido apareça de verdade na página pública: se as
 * superfícies salvas (banco ou ajuste local antigo) forem do modo oposto —
 * fundo claro no escuro ou fundo escuro no claro — elas voltam ao preset do
 * modo, mantendo as cores da marca (primária, botões, ícones etc.). Sem
 * isso, alternar para o tema escuro podia deixar a página pública clara.
 */
export function sanitizeSurfaces(mode: "light" | "dark", a: Appearance): Appearance {
  const bg = luminance(a.background);
  const wrongMode = mode === "dark" ? bg > 0.35 : bg >= 0 && bg < 0.05;
  if (!wrongMode) return a;
  const preset = mode === "dark" ? DARK_PRESET : LIGHT_PRESET;
  return {
    ...a,
    secondary: preset.secondary,
    card: preset.card,
    border: preset.border,
    background: preset.background,
    header: preset.header,
    input: preset.input,
    hover: preset.hover,
    text: preset.text,
    textMuted: preset.textMuted,
  };
}

export function saveAppearance(mode: "light" | "dark", value: Appearance) {
  try {
    window.localStorage.setItem(storageKey(mode), JSON.stringify(value));
  } catch {
    /* ignore */
  }
}

/**
 * Escolhe o texto com melhor contraste para uma cor de fundo (hex).
 * Retorna o tom escuro do design system (#0A0A0A) para cores claras e branco
 * para cores escuras, seguindo a luminância relativa (WCAG).
 */
export function foregroundFor(color: string): string {
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) return "#FFFFFF";
  const hex = color.slice(1);
  const toLin = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  const L =
    0.2126 * toLin(parseInt(hex.slice(0, 2), 16)) +
    0.7152 * toLin(parseInt(hex.slice(2, 4), 16)) +
    0.0722 * toLin(parseInt(hex.slice(4, 6), 16));
  return L > 0.35 ? "#0A0A0A" : "#FFFFFF";
}

/**
 * Mapa único de derivação: TODAS as variáveis que a cor escolhida controla
 * na página pública. Página (applyAppearance), pré-visualização da
 * Aparência (appearanceCssVars) e reset usam este mesmo mapa, para a cor
 * mudar em tudo ao mesmo tempo — antes, --medal e derivados ficavam de
 * fora e partes da página continuavam na paleta Preto & Branco do painel.
 */
function appearanceVars(a: Appearance): Record<string, string> {
  return {
    "--primary": a.primary,
    "--primary-foreground": foregroundFor(a.primary),
    "--brand": a.primary,
    "--brand-foreground": foregroundFor(a.primary),
    "--medal": a.primary,
    "--medal-foreground": foregroundFor(a.primary),
    "--sidebar-primary": a.primary,
    "--sidebar-primary-foreground": foregroundFor(a.primary),
    "--secondary": a.secondary,
    "--secondary-foreground": a.text,
    "--accent": a.accent,
    "--accent-foreground": foregroundFor(a.accent),
    "--accent-strong": a.accent,
    "--ring": a.accent,
    "--sidebar-ring": a.accent,
    "--btn-color": a.button,
    "--btn-foreground": foregroundFor(a.button),
    "--icon-color": a.icon,
    "--link-color": a.link,
    "--badge-color": a.badge,
    "--card": a.card,
    "--card-foreground": a.text,
    "--popover": a.card,
    "--popover-foreground": a.text,
    "--border": a.border,
    "--sidebar-border": a.border,
    "--input": a.border,
    "--background": a.background,
    "--surface": a.background,
    "--header-color": a.header,
    "--sidebar": a.header,
    "--sidebar-foreground": a.text,
    "--input-bg": a.input,
    "--hover-color": a.hover,
    "--muted": a.hover,
    "--muted-foreground": a.textMuted,
    "--sidebar-accent": a.hover,
    "--sidebar-accent-foreground": a.text,
    "--foreground": a.text,
  };
}

/**
 * Aplica os tokens nas variáveis CSS. As cores escolhidas na Dashboard só
 * devem valer para a página pública de agendamento (/p/:slug) — por isso o
 * alvo padrão não é mais o <html>, e sim o elemento raiz da página de
 * agendamento (via useBookingTheme). Passar target deixa o escopo explícito.
 */
export function applyAppearance(a: Appearance, target?: HTMLElement) {
  if (typeof document === "undefined") return;
  const s = (target ?? document.documentElement).style;
  for (const [name, value] of Object.entries(appearanceVars(a))) {
    s.setProperty(name, value);
  }
}

export function resetAppearance(mode: "light" | "dark", target?: HTMLElement) {
  try {
    window.localStorage.removeItem(storageKey(mode));
  } catch {
    /* ignore */
  }
  if (typeof document !== "undefined") {
    const el = (target ?? document.documentElement) as HTMLElement;
    for (const name of Object.keys(appearanceVars(mode === "dark" ? DARK_PRESET : LIGHT_PRESET))) {
      el.style.removeProperty(name);
    }
  }
}

/** Retorna true se o usuário já personalizou alguma cor do tema. */
export function isCustomizedAppearance(a: Appearance, mode: "light" | "dark") {
  const preset = mode === "dark" ? DARK_PRESET : LIGHT_PRESET;
  return APPEARANCE_FIELDS.some((f) => a[f.key] !== preset[f.key]);
}

/** Converte a aparência em variáveis CSS para uso inline (preview e página). */
export function appearanceCssVars(a: Appearance): React.CSSProperties {
  return appearanceVars(a) as React.CSSProperties;
}
