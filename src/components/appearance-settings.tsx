import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Palette, RotateCcw, CheckCircle2, MapPin, Check } from "lucide-react";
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
import { assertRowsAffected } from "@/lib/update-result";

function notifyChange() {
  window.dispatchEvent(new Event("agendai-appearance-change"));
}

/** Campos que uma cor predefinida altera na página de agendamento. */
const PRESET_KEYS = ["primary", "accent", "button", "icon", "link", "badge"] as const;

function AppearancePreview({ colors, mode }: { colors: Appearance; mode: "light" | "dark" }) {
  // Mantém a composição original, só corrigindo a base dos temas: branco no
  // claro e preto puro no escuro, sem fundo azulado herdado de presets antigos.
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
      : {
          ...colors,
          background: "#FFFFFF",
          card: "#FFFFFF",
          header: "#FFFFFF",
        };

  return (
    <div>
      <div className="flex items-baseline gap-2 mb-3">
        <HelpLabel
          label="Pré-visualização"
          className="text-sm font-semibold"
          purpose="mostra como sua página pública fica para o cliente com a cor escolhida."
          how="troque a cor ou o tema e confira botões, preços e seleções aqui antes de divulgar o link."
        />
        <span className="text-xs text-muted-foreground">como fica na página de agendamento</span>
      </div>

      <div className="mx-auto w-full max-w-sm lg:mx-0 xl:max-w-[360px]">
        <div
          className="rounded-[28px] p-3"
          style={{
            ...appearanceCssVars(previewColors),
            background: "var(--background)",
          }}
        >
          <div className="rounded-3xl border border-[var(--border)] bg-[var(--card)] shadow-[var(--shadow-card)]">
            {/* Cabeçalho */}
            <div
              className="px-4 pt-4 pb-2 rounded-t-3xl"
              style={{
                backgroundColor: "color-mix(in oklab, var(--header-color) 55%, transparent)",
              }}
            >
              <div className="flex items-center gap-3">
                <div
                  className="h-12 w-12 rounded-2xl grid place-items-center text-lg font-bold text-brand-foreground shadow-md"
                  style={{ backgroundColor: "var(--brand)" }}
                >
                  B
                </div>
                <div className="min-w-0 pt-1.5 pb-2">
                  <div className="h-3.5 w-32 rounded bg-foreground/15"></div>
                  <div className="h-2 w-24 rounded bg-muted-foreground/30 mt-1.5"></div>
                </div>
              </div>
            </div>

            <div className="space-y-3 p-4">
              {/* Hero sólido na cor da marca, igual ao topo da página pública */}
              <div className="rounded-2xl bg-primary p-3 text-primary-foreground">
                <p className="text-sm font-bold leading-tight">Agende seu horário</p>
                <span className="mt-2 inline-flex rounded-full bg-primary-foreground px-3 py-1.5 text-xs font-bold text-primary">
                  Agendar agora
                </span>
                <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-primary-foreground/30">
                  <div className="h-full w-2/3 rounded-full bg-primary-foreground" />
                </div>
              </div>
              {/* Aviso */}
              <div className="ui-notice">
                <CheckCircle2 className="h-5 w-5 shrink-0 ui-accent-text mt-0.5" />
                <div className="min-w-0">
                  <p className="font-semibold text-foreground text-sm">Confirmação automática</p>
                  <p className="text-sm text-muted-foreground leading-relaxed mt-0.5">
                    Aviso do estabelecimento
                  </p>
                </div>
              </div>

              {/* Cartão com preço + profissional */}
              <div
                className="rounded-2xl border-2 border-primary p-3 ring-2 ring-primary"
                style={{ background: "var(--card)" }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="h-2.5 w-24 rounded bg-muted-foreground/30"></div>
                  <span className="rounded-full bg-primary px-2.5 py-1 text-sm font-bold tabular-nums text-primary-foreground">
                    R$ 59,90
                  </span>
                </div>
                <div className="my-3 border-t border-[var(--border)]"></div>
                <div className="flex items-center gap-2">
                  <div
                    className="h-7 w-7 rounded-full grid place-items-center text-[10px] font-bold text-secondary-foreground"
                    style={{ backgroundColor: "var(--secondary)" }}
                  >
                    J
                  </div>
                  <div className="h-2 w-20 rounded bg-muted-foreground/30"></div>
                  <span className="ui-badge ml-auto">Popular</span>
                </div>
              </div>

              {/* Chips */}
              <div className="flex flex-wrap gap-1.5">
                <button type="button" data-selected="true" className="chip">
                  Corte
                </button>
                <button
                  type="button"
                  className="chip"
                  style={{
                    backgroundColor: "var(--hover-color)",
                    color: "var(--foreground)",
                    filter: "brightness(1.03)",
                  }}
                >
                  Barba
                </button>
              </div>

              {/* Campo de preenchimento */}
              <input className="ui-field-input" placeholder="Seu nome e WhatsApp..." readOnly />

              {/* Link */}
              <span className="ui-link inline-flex items-center gap-1 text-xs">
                <MapPin className="h-3 w-3 ui-icon-color" /> Ver no mapa
              </span>

              {/* Botão principal */}
              <button
                type="button"
                className="ui-btn-primary w-full min-h-[48px] px-5 text-sm font-semibold rounded-2xl"
              >
                Confirmar agendamento
              </button>
            </div>
          </div>
        </div>

        <p className="mt-4 text-center text-xs text-muted-foreground px-2">
          A cor da marca aparece em botões, preços, ícones, links e seleções da página pública.
        </p>
      </div>
    </div>
  );
}

export function AppearanceSettings({
  proId,
  initialTheme,
}: {
  proId?: string;
  initialTheme?: ProfessionalTheme | null;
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
      let error: { message: string } | null = null;
      try {
        assertRowsAffected(
          await supabase
            .from(db.profissionais)
            .update({ theme_colors: theme })
            .eq("id", proId)
            .select("id"),
        );
      } catch (e) {
        error = e as { message: string };
      }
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
          <AppearancePreview colors={colors} mode={mode} />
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
