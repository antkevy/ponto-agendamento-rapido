import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Palette, RotateCcw, Check, Clock, Copy, ExternalLink } from "lucide-react";
import {
  COLOR_PRESETS,
  DARK_PRESET,
  LIGHT_PRESET,
  appearanceCssVars,
  foregroundFor,
  loadAppearance,
  resetAppearance,
  saveAppearance,
  type Appearance,
  type ProfessionalTheme,
} from "@/lib/appearance";
import { UIButton, UICard, UICardHeader } from "@/components/ui-kit";
import { supabase } from "@/integrations/supabase/client";
import { HelpLabel, HelpTip } from "@/components/help-tip";
import { db } from "@/lib/db-tables";
import { formatBRL } from "@/lib/booking";
import { optimizedImageUrl } from "@/lib/image";

function notifyChange() {
  window.dispatchEvent(new Event("agendai-appearance-change"));
}

/** Campos que uma cor predefinida altera na página de agendamento. */
const PRESET_KEYS = ["primary", "accent", "button", "icon", "link", "badge"] as const;

export type PublicPagePreviewData = {
  businessName: string;
  slug: string;
  description?: string | null;
  logoUrl?: string | null;
};

type PreviewService = {
  id: string;
  name: string;
  duration_minutes: number;
  price_cents: number;
  image_url: string | null;
};

/*
 * Preview real da página pública: nome, logo, descrição e serviços
 * ativos (foto, duração e preço) do próprio negócio, na cor escolhida.
 * Nada de exemplo inventado: sem serviço ativo, diz isso; o link
 * copia/abre a página de verdade (/p/<slug> publicado).
 */
function AppearancePreview({
  colors,
  mode,
  proId,
  page,
}: {
  colors: Appearance;
  mode: "light" | "dark";
  proId?: string;
  page?: PublicPagePreviewData;
}) {
  const [copied, setCopied] = useState(false);
  const services = useQuery({
    queryKey: ["public-page-preview-services", proId],
    enabled: !!proId,
    staleTime: 60_000,
    retry: false,
    queryFn: async () => {
      const { data, error } = await supabase
        .from(db.servicos)
        .select("id,name,duration_minutes,price_cents,image_url")
        .eq("professional_id", proId!)
        .eq("is_active", true)
        .order("created_at")
        .limit(4);
      if (error) throw error;
      return (data ?? []) as PreviewService[];
    },
  });
  const previewColors: Appearance =
    mode === "dark"
      ? {
          ...colors,
          background: "#000000",
          card: "#0A0A0A",
          header: "#000000",
          border: "#262626",
          input: "#171717",
          hover: "#171717",
          secondary: "#171717",
          text: "#FAFAFA",
          textMuted: "#A3A3A3",
        }
      : { ...colors, background: "#FFFFFF", card: "#FFFFFF", header: "#FFFFFF" };
  const businessName = page?.businessName?.trim() || "Seu negócio";
  const slug = page?.slug?.trim();

  return (
    <div>
      <div className="mb-3 flex items-baseline gap-2">
        <HelpLabel
          label="Pré-visualização"
          className="text-sm font-semibold"
          purpose="mostra sua página pública com seus dados e serviços reais, na cor escolhida."
          how="troque a cor ou o tema e confira aqui. Copiar link e Ver página usam o endereço publicado."
        />
        <span className="text-xs text-muted-foreground">com seus dados reais</span>
      </div>
      <div className="mx-auto w-full max-w-sm lg:mx-0 xl:max-w-[360px]">
        <div
          className="rounded-[28px] p-3"
          style={{ ...appearanceCssVars(previewColors), background: "var(--background)" }}
        >
          <div className="overflow-hidden rounded-3xl border border-[var(--border)] bg-[var(--card)] shadow-[var(--shadow-card)]">
            <div
              className="px-4 pb-3 pt-4"
              style={{
                backgroundColor: "color-mix(in oklab, var(--header-color) 55%, transparent)",
              }}
            >
              <div className="flex min-w-0 items-center gap-3">
                {page?.logoUrl ? (
                  <img
                    src={optimizedImageUrl(page.logoUrl, 128) ?? page.logoUrl}
                    alt={`Logo de ${businessName}`}
                    className="h-12 w-12 shrink-0 rounded-2xl object-cover shadow-md"
                  />
                ) : (
                  <div
                    aria-hidden
                    className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl text-lg font-bold text-brand-foreground shadow-md"
                    style={{ backgroundColor: "var(--brand)" }}
                  >
                    {businessName.charAt(0).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0">
                  <p className="line-clamp-2 break-words text-[15px] font-bold leading-tight text-foreground" title={businessName}>
                    {businessName}
                  </p>
                  {page?.description?.trim() && (
                    <p className="mt-0.5 line-clamp-2 text-xs leading-snug text-muted-foreground">
                      {page.description.trim()}
                    </p>
                  )}
                </div>
              </div>
            </div>
            <div className="space-y-3 p-4">
              <div className="rounded-2xl bg-primary p-3 text-primary-foreground">
                <p className="text-sm font-bold leading-tight">Agende seu horário</p>
                <span className="mt-2 inline-flex rounded-full bg-primary-foreground px-3 py-1.5 text-xs font-bold text-primary">
                  Agendar agora
                </span>
              </div>
              {services.isLoading ? (
                <p
                  role="status"
                  className="rounded-2xl border border-[var(--border)] p-3 text-sm text-muted-foreground"
                >
                  Carregando serviços…
                </p>
              ) : (services.data ?? []).length === 0 ? (
                <p className="rounded-2xl border border-[var(--border)] p-3 text-sm text-muted-foreground">
                  Nenhum serviço ativo ainda. Cadastre serviços para eles aparecerem aqui e na
                  página pública.
                </p>
              ) : (
                <ul className="space-y-2">
                  {(services.data ?? []).map((service) => (
                    <li
                      key={service.id}
                      className="flex min-w-0 items-center gap-3 rounded-2xl border border-[var(--border)] p-2.5"
                      style={{ background: "var(--card)" }}
                    >
                      {service.image_url ? (
                        <img
                          src={optimizedImageUrl(service.image_url, 128) ?? service.image_url}
                          alt=""
                          loading="lazy"
                          className="h-11 w-11 shrink-0 rounded-xl object-cover"
                        />
                      ) : (
                        <span
                          aria-hidden
                          className="grid h-11 w-11 shrink-0 place-items-center rounded-xl text-sm font-bold text-brand-foreground"
                          style={{ backgroundColor: "var(--brand)" }}
                        >
                          {service.name.trim().charAt(0).toUpperCase() || "?"}
                        </span>
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="block line-clamp-2 break-words text-sm font-semibold text-foreground" title={service.name}>
                          {service.name}
                        </span>
                        <span className="mt-0.5 inline-flex items-center gap-1 text-xs tabular-nums text-muted-foreground">
                          <Clock className="h-3 w-3" /> {service.duration_minutes} min
                        </span>
                      </span>
                      <span className="shrink-0 rounded-full bg-primary px-2.5 py-1 text-xs font-bold tabular-nums text-primary-foreground">
                        {formatBRL(service.price_cents)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <span
                aria-hidden
                className="ui-btn-primary flex min-h-[48px] w-full items-center justify-center px-5 text-sm font-semibold rounded-2xl"
              >
                Confirmar agendamento
              </span>
            </div>
          </div>
        </div>
        {slug && (
          <div className="mt-3 space-y-2">
            <p className="break-all text-center font-mono text-xs text-muted-foreground">
              /p/{slug}
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(`${window.location.origin}/p/${slug}`);
                  toast.success("Link copiado!");
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 2000);
                }}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 panel-btn border border-border px-3 text-sm font-semibold text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                {copied ? "Copiado" : "Copiar link"}
              </button>
              <a
                href={`/p/${slug}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 panel-btn bg-medal px-3 text-sm font-semibold text-medal-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ExternalLink className="h-4 w-4" /> Ver página
              </a>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function AppearanceSettings({
  proId,
  initialTheme,
  page,
}: {
  proId?: string;
  initialTheme?: ProfessionalTheme | null;
  page?: PublicPagePreviewData;
}) {
  const [mode, setMode] = useState<"light" | "dark">("light");
  const [light, setLight] = useState<Appearance>(LIGHT_PRESET);
  const [dark, setDark] = useState<Appearance>(DARK_PRESET);
  const saveTimer = useRef<number | null>(null);

  const colors = mode === "light" ? light : dark;

  // Monta os dois temas (claro/escuro). As cores salvas no banco têm prioridade
  // sobre o localStorage, garantindo que o painel mostre o que o público vê.
  useEffect(() => {
    const current = document.documentElement.classList.contains("dark") ? "dark" : "light";
    setMode(current);
    const l = loadAppearance("light", initialTheme?.light);
    const d = loadAppearance("dark", initialTheme?.dark);
    setLight(l);
    setDark(d);
    saveAppearance("light", l);
    saveAppearance("dark", d);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(
    () => () => {
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
    },
    [],
  );

  function persistToDb(nextLight: Appearance, nextDark: Appearance) {
    if (!proId) return;
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(async () => {
      const theme: ProfessionalTheme = { light: nextLight, dark: nextDark };
      const { error } = await supabase
        .from(db.profissionais)
        .update({ theme_colors: theme })
        .eq("id", proId);
      if (error) {
        console.error("Falha ao salvar theme_colors:", error);
        toast.error("Não foi possível salvar as cores no servidor.");
      }
    }, 500);
  }

  function applyPreset(preset: (typeof COLOR_PRESETS)[number]) {
    // A cor da marca vale para os DOIS temas (claro e escuro). Assim, trocar o
    // tema na página pública mantém a cor escolhida — antes ela só era gravada
    // no modo ativo e o outro voltava ao padrão. Preset com darkColor usa um
    // tom mais claro no escuro para não perder contraste sobre o preto.
    const branded = (hex: string): Partial<Appearance> => ({
      primary: hex,
      accent: hex,
      button: hex,
      icon: hex,
      link: hex,
      badge: hex,
    });
    const lightNext: Appearance = { ...light, ...branded(preset.color) };
    const darkNext: Appearance = {
      ...dark,
      ...branded(preset.darkColor ?? preset.color),
    };
    setLight(lightNext);
    setDark(darkNext);
    saveAppearance("light", lightNext);
    saveAppearance("dark", darkNext);
    notifyChange();
    persistToDb(lightNext, darkNext);
    toast.success("Identidade visual atualizada.");
  }

  function reset() {
    resetAppearance("light");
    resetAppearance("dark");
    setLight(LIGHT_PRESET);
    setDark(DARK_PRESET);
    notifyChange();
    persistToDb(LIGHT_PRESET, DARK_PRESET);
    toast.success("Cores restauradas para o padrão.");
  }

  const activePreset = COLOR_PRESETS.find((p) =>
    PRESET_KEYS.every((k) => colors[k] === (mode === "dark" ? (p.darkColor ?? p.color) : p.color)),
  );

  return (
    <UICard className="w-full max-w-4xl p-4 sm:p-6 xl:max-w-none">
      <UICardHeader
        icon={Palette}
        title="Aparência — Cor da Marca"
        action={
          <span className="inline-flex items-center gap-0.5">
            <HelpTip
              label="Restaurar cores"
              align="end"
              purpose="volta a página pública para as cores padrão da Zodyn."
              how="toque em Restaurar. A cor da marca escolhida é apagada nos temas claro e escuro."
            />
            <UIButton
              variant="ghost"
              onClick={reset}
              icon={RotateCcw}
              className="!min-h-[44px] !px-3 text-xs"
            >
              Restaurar
            </UIButton>
          </span>
        }
      />

      <p className="text-sm text-muted-foreground -mt-2 mb-5">
        Escolha a cor da sua marca. Ela é aplicada na hora na sua página pública de agendamento, nos
        temas claro e escuro. O painel da Zodyn é vinho.
      </p>

      <p className="mb-1.5">
        <HelpLabel
          label="Tema claro ou escuro"
          purpose="alterna só a prévia entre fundo branco e fundo preto, como o cliente pode ver a página."
          how="toque em Tema claro ou Tema escuro e confira se a cor continua legível nos dois."
        />
      </p>
      <div className="mb-6 grid w-full max-w-full grid-cols-2 items-center gap-0.5 rounded-full border border-border bg-card p-1 shadow-[var(--shadow-card)] sm:flex sm:w-fit sm:gap-1">
        {(["light", "dark"] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setMode(m)}
            data-selected={mode === m || undefined}
            aria-pressed={mode === m}
            className="min-h-[44px] min-w-0 shrink-0 whitespace-nowrap rounded-full px-3 text-sm font-semibold sm:px-4 text-muted-foreground transition-colors duration-150 hover:text-foreground data-[selected]:bg-medal data-[selected]:text-medal-foreground data-[selected]:hover:text-medal-foreground"
          >
            {m === "light" ? "Tema claro" : "Tema escuro"}
          </button>
        ))}
      </div>

      <div className="grid min-w-0 gap-8 xl:grid-cols-[360px_minmax(0,1fr)] lg:items-start">
        <div className="order-2 min-w-0 lg:sticky lg:top-6 xl:order-1">
          <AppearancePreview colors={colors} mode={mode} proId={proId} page={page} />
        </div>

        <div className="order-1 min-w-0 xl:order-2">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 mb-3">
            <HelpLabel
              label="Cores predefinidas"
              className="text-sm font-semibold"
              purpose="define a cor da sua marca em botões, preços, ícones e seleções da página pública."
              how="toque em uma cor: ela é aplicada e salva na hora, nos temas claro e escuro. O painel da Zodyn é vinho."
            />
            <span className="text-xs text-muted-foreground">
              escolha uma e ela é aplicada na hora
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2 xl:grid-cols-3">
            {COLOR_PRESETS.map((p) => {
              const selected = activePreset?.name === p.name;
              return (
                <button
                  key={p.name}
                  type="button"
                  onClick={() => applyPreset(p)}
                  data-selected={selected || undefined}
                  className="flex min-h-[56px] min-w-0 items-center gap-2 rounded-2xl border border-border p-2 sm:gap-3 sm:p-2.5 transition-colors duration-150 hover:bg-[var(--hover-color)] data-[selected]:border-accent data-[selected]:ring-2 data-[selected]:ring-accent/30"
                >
                  <span
                    className="grid aspect-square h-8 w-8 flex-none shrink-0 place-items-center rounded-lg border border-border sm:h-9 sm:w-9"
                    style={{
                      background: p.darkColor
                        ? `linear-gradient(135deg, ${p.color} 50%, ${p.darkColor} 50%)`
                        : p.color,
                    }}
                  >
                    {selected && (
                      <Check className="h-4 w-4" style={{ color: foregroundFor(p.color) }} />
                    )}
                  </span>
                  <span className="min-w-0 flex-1 break-words text-left text-sm font-medium leading-snug">
                    {p.name}
                  </span>
                  {selected && <Check className="ml-auto h-4 w-4 ui-accent-text" />}
                </button>
              );
            })}
          </div>
          <p className="text-xs text-muted-foreground mt-4">
            A cor escolhida é salva no servidor e vale para todos os visitantes da sua página de
            agendamento.
          </p>
        </div>
      </div>
    </UICard>
  );
}
