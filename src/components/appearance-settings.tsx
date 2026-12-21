import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Palette,
  RotateCcw,
  CheckCircle2,
  MapPin,
  Check,
  Globe,
  Lock,
  CalendarCheck,
  Clock,
  Star,
  ChevronRight,
} from "lucide-react";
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
import { db } from "@/lib/db-tables";

function notifyChange() {
  window.dispatchEvent(new Event("agendai-appearance-change"));
}

/** Campos que uma cor predefinida altera na página de agendamento. */
const PRESET_KEYS = [
  "primary",
  "accent",
  "button",
  "icon",
  "link",
  "badge",
] as const;

function AppearancePreview({
  colors,
  mode,
  businessName,
  slug,
}: {
  colors: Appearance;
  mode: "light" | "dark";
  businessName?: string;
  slug?: string;
}) {
  const name = businessName?.trim() || "Seu negócio";
  const publicSlug = slug?.trim() || "seu-negocio";
  const initial = name.charAt(0).toUpperCase() || "A";
  // A prévia escura é preto puro, igual ao painel: o preset salvo pode
  // trazer fundo/card azulados de versões antigas e achatar o mockup.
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

  const services = [
    { name: "Corte degradê", detail: "45 min", price: "R$ 45", selected: true },
    { name: "Barba", detail: "30 min", price: "R$ 35", selected: false },
    { name: "Sobrancelha", detail: "15 min", price: "R$ 20", selected: false },
  ];

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold">Página pública</span>
        <span className="inline-flex items-center gap-1 rounded-full bg-foreground px-2 py-0.5 text-[11px] font-bold text-background">
          <Globe className="h-3 w-3" /> Ao vivo
        </span>
        <span className="text-xs text-muted-foreground">
          é assim que o cliente vê
        </span>
      </div>

      {/* Moldura de celular: deixa claro que isto é a página do cliente,
          não um card do painel. */}
      <div className="mx-auto w-[360px] max-w-full shrink-0">
        <div className="overflow-hidden rounded-[2.4rem] border-8 border-neutral-950 bg-neutral-950 shadow-2xl ring-1 ring-neutral-300 dark:border-neutral-700 dark:ring-neutral-600">
          <div
            className="relative"
            style={{
              ...appearanceCssVars(previewColors),
              background: "var(--background)",
            }}
          >
            {/* Barra do navegador com o endereço público */}
            <div
              className="flex items-center gap-2 px-4 pb-2 pt-3"
              style={{ background: "var(--header-color)" }}
            >
              <span
                className="mx-auto flex min-w-0 items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium text-[var(--muted-foreground)]"
                style={{ background: "var(--hover-color)" }}
              >
                <Lock className="h-3 w-3 shrink-0" />
                <span className="truncate">agendai.app/p/{publicSlug}</span>
              </span>
            </div>

            {/* Hero de identidade, sólido na cor da marca */}
            <div className="bg-primary px-5 pb-5 pt-4 text-primary-foreground">
              <div className="flex items-center gap-3">
                <div className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-primary-foreground text-xl font-black text-primary shadow-lg">
                  {initial}
                </div>
                <div className="min-w-0">
                  <p className="break-words text-base font-black leading-tight [overflow-wrap:anywhere]">
                    {name}
                  </p>
                  <p className="mt-1 flex flex-wrap items-center gap-x-1 gap-y-0.5 text-xs font-medium opacity-90">
                    <Star className="h-3.5 w-3.5 fill-current" /> 4,9 · Aberto
                    agora
                  </p>
                  <p className="mt-0.5 flex items-start gap-1 text-xs leading-snug opacity-80">
                    <MapPin className="h-3.5 w-3.5 shrink-0" /> Agende online em
                    1 minuto
                  </p>
                </div>
              </div>
              <p className="mt-4 text-xl font-black leading-tight">
                Agende seu horário
              </p>
              <p className="mt-1 text-sm opacity-90">
                Escolha o serviço, o dia e confirme.
              </p>
              <span className="mt-3 inline-flex min-h-[44px] w-fit max-w-full items-center gap-1.5 whitespace-nowrap rounded-full bg-primary-foreground px-5 text-sm font-black text-primary shadow-md">
                <CalendarCheck className="h-4 w-4" /> Agendar agora
              </span>
              <div className="mt-4 grid grid-cols-3 gap-1.5 text-center text-[11px] font-bold">
                <span className="whitespace-nowrap rounded-full bg-primary-foreground px-1 py-1.5 text-primary">
                  1 Serviço
                </span>
                <span className="whitespace-nowrap rounded-full bg-primary-foreground/25 px-1 py-1.5">
                  2 Horário
                </span>
                <span className="whitespace-nowrap rounded-full bg-primary-foreground/25 px-1 py-1.5">
                  3 Confirmar
                </span>
              </div>
            </div>

            <div
              className="space-y-4 px-4 py-4 pb-5"
              style={{ color: "var(--foreground)" }}
            >
              {/* Entradas rápidas */}
              <div className="grid grid-cols-3 gap-2 text-center text-xs font-bold">
                {["Serviços", "Planos", "Equipe"].map((item, i) => (
                  <span
                    key={item}
                    className={
                      i === 0
                        ? "whitespace-nowrap rounded-2xl bg-primary px-1 py-2.5 text-primary-foreground"
                        : "whitespace-nowrap rounded-2xl px-1 py-2.5"
                    }
                    style={
                      i === 0 ? undefined : { background: "var(--hover-color)" }
                    }
                  >
                    {item}
                  </span>
                ))}
              </div>

              {/* Serviços com preço */}
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <p className="text-sm font-black">Serviços</p>
                  <span className="ui-link inline-flex items-center text-xs font-bold">
                    Ver todos <ChevronRight className="h-3.5 w-3.5" />
                  </span>
                </div>
                <div className="space-y-2">
                  {services.map((service) => (
                    <div
                      key={service.name}
                      className={`flex items-center gap-3 rounded-2xl border p-3 ${
                        service.selected
                          ? "border-primary ring-2 ring-primary/30"
                          : ""
                      }`}
                      style={{
                        background: "var(--card)",
                        borderColor: service.selected
                          ? undefined
                          : "var(--border)",
                      }}
                    >
                      <span
                        className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-xs font-black"
                        style={{
                          background: "var(--secondary)",
                          color: "var(--foreground)",
                        }}
                      >
                        {service.name.charAt(0)}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block break-words text-sm font-bold leading-snug">
                          {service.name}
                        </span>
                        <span className="mt-0.5 flex items-center gap-1 whitespace-nowrap text-xs text-[var(--muted-foreground)]">
                          <Clock className="h-3 w-3" /> {service.detail}
                        </span>
                      </span>
                      <span className="shrink-0 rounded-full bg-primary px-2.5 py-1 text-xs font-black tabular-nums text-primary-foreground">
                        {service.price}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Horários */}
              <div>
                <p className="mb-2 text-sm font-black">Hoje</p>
                <div className="flex flex-wrap gap-1.5">
                  {["09:00", "10:30", "14:00", "16:30"].map((time, i) => (
                    <span
                      key={time}
                      className={
                        i === 1
                          ? "rounded-full bg-primary px-3 py-2 text-xs font-black text-primary-foreground"
                          : "rounded-full px-3 py-2 text-xs font-bold"
                      }
                      style={
                        i === 1
                          ? undefined
                          : { background: "var(--hover-color)" }
                      }
                    >
                      {time}
                    </span>
                  ))}
                </div>
              </div>

              <div className="ui-notice">
                <CheckCircle2 className="ui-accent-text mt-0.5 h-5 w-5 shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-semibold">
                    Confirmação automática
                  </p>
                  <p className="mt-0.5 text-xs leading-relaxed text-[var(--muted-foreground)]">
                    Você recebe o código do agendamento na hora.
                  </p>
                </div>
              </div>
            </div>

            {/* CTA fixo do rodapé, como na página real */}
            <div
              className="flex items-center gap-3 border-t px-4 py-3"
              style={{
                background: "var(--card)",
                borderColor: "var(--border)",
                color: "var(--foreground)",
              }}
            >
              <span className="min-w-0 flex-1">
                <span className="block break-words text-xs font-bold leading-snug">
                  Corte degradê · 10:30
                </span>
                <span className="text-sm font-black">R$ 45</span>
              </span>
              <span className="inline-flex min-h-[48px] shrink-0 items-center rounded-2xl bg-primary px-4 text-sm font-black text-primary-foreground shadow-md">
                Confirmar
              </span>
            </div>
          </div>
        </div>

        <p className="mt-4 px-2 text-center text-xs text-muted-foreground">
          Prévia da sua página pública em /p/{publicSlug}. A cor aparece no
          hero, preços, seleções e botões.
        </p>
      </div>
    </div>
  );
}

export function AppearanceSettings({
  proId,
  initialTheme,
  businessName,
  slug,
}: {
  proId?: string;
  initialTheme?: ProfessionalTheme | null;
  businessName?: string;
  slug?: string;
}) {
  const [mode, setMode] = useState<"light" | "dark">("light");
  const [light, setLight] = useState<Appearance>(LIGHT_PRESET);
  const [dark, setDark] = useState<Appearance>(DARK_PRESET);
  const saveTimer = useRef<number | null>(null);

  const colors = mode === "light" ? light : dark;

  // Monta os dois temas (claro/escuro). As cores salvas no banco têm prioridade
  // sobre o localStorage, garantindo que o painel mostre o que o público vê.
  useEffect(() => {
    const current = document.documentElement.classList.contains("dark")
      ? "dark"
      : "light";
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
    PRESET_KEYS.every(
      (k) =>
        colors[k] === (mode === "dark" ? (p.darkColor ?? p.color) : p.color),
    ),
  );

  return (
    <UICard className="w-full min-w-0 p-4 sm:p-6">
      <UICardHeader
        icon={Palette}
        title="Aparência — Cor da Marca"
        action={
          <UIButton
            variant="ghost"
            onClick={reset}
            icon={RotateCcw}
            className="!min-h-[44px] !px-3 text-xs"
          >
            Restaurar
          </UIButton>
        }
      />

      <p className="text-sm text-muted-foreground -mt-2 mb-5">
        Escolha a cor da sua marca. Ela é aplicada na hora na sua página pública
        de agendamento, nos temas claro e escuro. O painel continua Preto &
        Branco.
      </p>

      <div className="mb-6 flex w-fit max-w-full items-center gap-0.5 rounded-full border border-border bg-card p-1 shadow-[var(--shadow-card)] sm:gap-1">
        {(["light", "dark"] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setMode(m)}
            data-selected={mode === m || undefined}
            aria-pressed={mode === m}
            className="min-h-[44px] shrink-0 rounded-full px-4 text-sm font-semibold text-muted-foreground transition-colors duration-150 hover:text-foreground data-[selected]:bg-medal data-[selected]:text-medal-foreground data-[selected]:hover:text-medal-foreground"
          >
            {m === "light" ? "Tema claro" : "Tema escuro"}
          </button>
        ))}
      </div>

      <div className="grid min-w-0 gap-8 xl:grid-cols-[392px_minmax(0,1fr)] xl:items-start">
        <div className="min-w-0 xl:sticky xl:top-6">
          <AppearancePreview
            colors={colors}
            mode={mode}
            businessName={businessName}
            slug={slug}
          />
        </div>

        <div>
          <div className="flex items-baseline gap-2 mb-3">
            <span className="text-sm font-semibold">Cores predefinidas</span>
            <span className="text-xs text-muted-foreground">
              escolha uma e ela é aplicada na hora
            </span>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {COLOR_PRESETS.map((p) => {
              const selected = activePreset?.name === p.name;
              return (
                <button
                  key={p.name}
                  type="button"
                  onClick={() => applyPreset(p)}
                  data-selected={selected || undefined}
                  className="flex min-h-[56px] min-w-0 items-center gap-3 rounded-2xl border border-border p-2.5 transition-colors duration-150 hover:bg-[var(--hover-color)] data-[selected]:border-accent data-[selected]:ring-2 data-[selected]:ring-accent/30"
                >
                  <span
                    className="h-9 w-9 shrink-0 rounded-lg border border-border grid place-items-center"
                    style={{
                      background: p.darkColor
                        ? `linear-gradient(135deg, ${p.color} 50%, ${p.darkColor} 50%)`
                        : p.color,
                    }}
                  >
                    {selected && (
                      <Check
                        className="h-4 w-4"
                        style={{ color: foregroundFor(p.color) }}
                      />
                    )}
                  </span>
                  <span className="min-w-0 flex-1 break-words text-sm font-medium leading-snug">
                    {p.name}
                  </span>
                  {selected && (
                    <Check className="ml-auto h-4 w-4 ui-accent-text" />
                  )}
                </button>
              );
            })}
          </div>
          <p className="text-xs text-muted-foreground mt-4">
            A cor escolhida é salva no servidor e vale para todos os visitantes
            da sua página de agendamento.
          </p>
        </div>
      </div>
    </UICard>
  );
}
