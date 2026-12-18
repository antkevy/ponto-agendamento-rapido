import { Medal, type LucideIcon } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { formatBRL } from "@/lib/booking";
import { MEDALS } from "@/components/faturamento/medals";
import { cn } from "@/lib/utils";

type OverviewTone = "success" | "accent" | "warning" | "primary";

const TONES: Record<OverviewTone, { gradient: string; icon: string; badge: string; hint: string }> =
  {
    success: {
      gradient: "from-success/40 via-success/10 to-transparent",
      icon: "bg-success/10 text-success border-success/20",
      badge: "border-success/20 bg-success/10 text-success",
      hint: "text-success",
    },
    accent: {
      gradient: "from-accent/40 via-accent/10 to-transparent",
      icon: "bg-accent/10 text-accent border-accent/20",
      badge: "border-accent/20 bg-accent/10 text-accent",
      hint: "text-accent",
    },
    warning: {
      gradient: "from-warning/40 via-warning/10 to-transparent",
      icon: "bg-warning/10 text-warning border-warning/20",
      badge: "border-warning/20 bg-warning/10 text-warning",
      hint: "text-warning",
    },
    primary: {
      gradient: "from-primary/40 via-primary/10 to-transparent",
      icon: "bg-primary/10 text-primary border-primary/20",
      badge: "border-primary/20 bg-primary/10 text-primary",
      hint: "text-primary",
    },
  };

/** Bloco de indicador fixo (hoje / semana / mês / histórico) no estilo do TTime. */
export function OverviewBlock({
  icon: Icon,
  label,
  badge,
  value,
  hint,
  tone,
  loading = false,
}: {
  icon: LucideIcon;
  label: string;
  badge: string;
  value: string;
  hint?: string;
  tone: OverviewTone;
  loading?: boolean;
}) {
  const t = TONES[tone];
  return (
    <div className="group relative overflow-hidden rounded-3xl border border-border bg-card p-[1px] transition-all hover:scale-[1.02] hover:shadow-2xl active:scale-[0.98]">
      <div
        aria-hidden
        className={`pointer-events-none absolute inset-0 bg-gradient-to-br ${t.gradient} opacity-0 transition-opacity duration-300 group-hover:opacity-100`}
      />
      <div className="relative h-full rounded-[29px] bg-card p-5 sm:p-6">
        <div className="mb-4 flex items-center justify-between gap-2">
          <span className={cn("grid h-12 w-12 place-items-center rounded-2xl border", t.icon)}>
            <Icon className="h-6 w-6" />
          </span>
          <span
            className={cn(
              "rounded-full border px-2.5 py-0.5 text-[10px] font-black uppercase tracking-widest",
              t.badge,
            )}
          >
            {badge}
          </span>
        </div>
        <p className="text-sm font-medium text-muted-foreground">{label}</p>
        {loading ? (
          <div
            className="skeleton mt-2 h-9 w-32 rounded-lg"
            role="status"
            aria-label="Carregando"
          />
        ) : (
          <p className="mt-1 truncate bg-gradient-to-r from-foreground to-foreground/50 bg-clip-text text-3xl font-black tracking-tight text-transparent tabular-nums">
            {value}
          </p>
        )}
        {hint && (
          <p className={cn("mt-2 flex items-center gap-1.5 text-xs font-semibold", t.hint)}>
            <span className="h-1 w-1 shrink-0 rounded-full bg-current animate-pulse" />
            {hint}
          </p>
        )}
      </div>
    </div>
  );
}

const TIERS: Record<string, { color: string; ring: string; glow: string }> = {
  bronze: { color: "#CD7F32", ring: "rgba(205,127,50,0.35)", glow: "rgba(205,127,50,0.25)" },
  prata: { color: "#94A3B8", ring: "rgba(148,163,184,0.35)", glow: "rgba(148,163,184,0.25)" },
  ouro: { color: "#F59E0B", ring: "rgba(245,158,11,0.35)", glow: "rgba(245,158,11,0.25)" },
  esmeralda: { color: "#10B981", ring: "rgba(16,185,129,0.35)", glow: "rgba(16,185,129,0.25)" },
};

function formatKey(key: string): string {
  const [y, m, d] = key.split("-").map(Number);
  if (!y || !m || !d) return key;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("pt-BR", { timeZone: "UTC" });
}

/** "R$ 10 mil" — jeito curto do TTime de mostrar as metas. */
function formatGoal(cents: number): string {
  const thousands = cents / 100_000; // R$ 10.000 = 10 mil
  return thousands >= 1 ? `R$ ${thousands.toLocaleString("pt-BR")} mil` : formatBRL(cents);
}

/**
 * Meta/medalha do topo do Painel, canto superior direito: é o card de
 * destaque colorido da tela (um por tela, linguagem Halden/Fernly),
 * sólido no primary do projeto, com acumulado vs. próxima meta,
 * percentual e quanto falta. Clique leva para a aba Faturamento.
 */
export function RevenueMedalsPill({
  totalCents,
  loading = false,
  className,
}: {
  totalCents?: number;
  loading?: boolean;
  className?: string;
}) {
  const total = totalCents ?? 0;
  const next = MEDALS.find((m) => total < m.cents);
  const current = [...MEDALS].reverse().find((m) => total >= m.cents);
  const progress = next ? Math.min(100, (total / next.cents) * 100) : 100;
  const tier = TIERS[(current ?? MEDALS[0]).key];

  if (loading && totalCents === undefined) {
    return (
      <div
        className={cn("skeleton h-[104px] w-full rounded-3xl sm:w-80", className)}
        role="status"
        aria-label="Carregando medalhas"
      />
    );
  }

  const label = next
    ? `Faturamento acumulado ${formatBRL(total)}. Faltam ${formatBRL(next.cents - total)} para ${next.label}.`
    : `Faturamento acumulado ${formatBRL(total)}. Todas as medalhas atingidas.`;

  // Card de destaque único da tela (mistura Halden/Fernly): sólido no
  // accent do projeto (primary), texto em primary-foreground nos dois
  // temas. A cor do nível da medalha aparece só no ícone e no ponto.
  return (
    <Link
      to="/app/faturamento"
      aria-label={label}
      className={cn(
        "block w-full min-w-0 rounded-3xl bg-primary px-5 py-4 text-left text-primary-foreground shadow-[var(--shadow-card)] transition-transform duration-150 hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background sm:w-80",
        className,
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 truncate text-[11px] font-semibold uppercase tracking-[0.08em] opacity-75">
            <span
              aria-hidden
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: tier.color }}
            />
            {next ? `Meta ${next.label}` : "Todas as medalhas"}
          </p>
          <p className="mt-1 truncate text-2xl font-bold leading-tight tracking-tight tabular-nums">
            {formatBRL(total)}
            {next && (
              <span className="text-sm font-medium opacity-70"> / {formatGoal(next.cents)}</span>
            )}
          </p>
        </div>
        <span
          aria-hidden
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-primary-foreground/15"
        >
          <Medal className="h-5 w-5" />
        </span>
      </div>
      <div className="mt-3 flex items-center gap-2.5">
        <div
          className="h-2 flex-1 overflow-hidden rounded-full bg-primary-foreground/25"
          role="progressbar"
          aria-valuenow={Math.round(progress)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Progresso para a próxima medalha"
        >
          <div
            className="h-full rounded-full bg-primary-foreground transition-[width] duration-500"
            style={{ width: `${progress}%` }}
          />
        </div>
        <span className="shrink-0 rounded-full bg-primary-foreground/15 px-2 py-0.5 text-[11px] font-bold tabular-nums">
          {Math.round(progress)}%
        </span>
      </div>
      <p className="mt-2 truncate text-xs leading-tight opacity-80">
        {next
          ? `Faltam ${formatBRL(next.cents - total)}${current ? ` · você é ${current.label}` : ""}`
          : "Você atingiu o nível máximo"}
      </p>
    </Link>
  );
}

/**
 * Valor curto para a pill da topbar: "R$ 210", "R$ 9,8 mil", "R$ 1,2 mi".
 */
function formatCompactBRL(cents: number): string {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(cents / 100);
}

/**
 * Meta/medalha compacta da barra superior mobile: pill entre a logo e os
 * ícones de tema/menu, sempre visível nas telas da dashboard, ocupando o
 * espaço central disponível. Duas linhas miúdas: percentual + próxima
 * medalha em cima, valor acumulado de meta embaixo (ex.: "2% · Bronze" /
 * "R$ 210 de R$ 10 mil"). Em telas bem estreitas (~360px) o texto trunca
 * com elegância sem apertar logo nem ícones. Clique leva para
 * Faturamento. No desktop quem aparece é o card de destaque
 * (RevenueMedalsPill) no topo direito do Painel.
 */
export function RevenueMedalTopbarPill({
  totalCents,
  loading = false,
  className,
}: {
  totalCents?: number;
  loading?: boolean;
  className?: string;
}) {
  const total = totalCents ?? 0;
  const next = MEDALS.find((m) => total < m.cents);
  const current = [...MEDALS].reverse().find((m) => total >= m.cents);
  const progress = next ? Math.min(100, (total / next.cents) * 100) : 100;
  const tier = TIERS[(current ?? MEDALS[0]).key];

  if (loading && totalCents === undefined) {
    return (
      <div
        className={cn("skeleton h-11 w-full max-w-44 shrink rounded-full", className)}
        role="status"
        aria-label="Carregando medalhas"
      />
    );
  }

  const label = next
    ? `Meta ${next.label}: ${Math.round(progress)}% de ${formatGoal(next.cents)}. Faltam ${formatBRL(next.cents - total)}.`
    : "Todas as medalhas de faturamento atingidas.";

  return (
    <Link
      to="/app/faturamento"
      aria-label={label}
      title={label}
      className={cn(
        "flex h-11 w-full min-w-0 max-w-52 shrink items-center justify-center gap-2 rounded-full bg-primary px-2.5 text-primary-foreground shadow-[var(--shadow-card)] transition-opacity duration-150 hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
        className,
      )}
    >
      <span
        aria-hidden
        className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-primary-foreground/15"
        style={{ color: tier.color }}
      >
        <Medal className="h-4 w-4" />
      </span>
      <span className="min-w-0 leading-tight">
        <span className="block truncate text-[11px] font-bold tabular-nums">
          {Math.round(progress)}% · {next ? next.label : "Máximo"}
        </span>
        <span className="block truncate text-[10px] font-medium tabular-nums opacity-80">
          {next
            ? `${formatCompactBRL(total)} de ${formatGoal(next.cents)}`
            : `${formatCompactBRL(total)} acumulados`}
        </span>
      </span>
    </Link>
  );
}

/**
 * Medalhas de faturamento: conquistas pelo valor acumulado em
 * atendimentos concluídos (mesmas metas do TTime).
 */
export function RevenueMedals({
  totalCents,
  achievedOn,
  loading = false,
}: {
  totalCents?: number;
  achievedOn?: Record<number, string>;
  loading?: boolean;
}) {
  const total = totalCents ?? 0;
  const next = MEDALS.find((m) => total < m.cents);
  const progress = next ? Math.min(100, (total / next.cents) * 100) : 100;

  return (
    <section
      aria-labelledby="revenue-medals-title"
      className="card-elevated animate-fade-in-up rounded-3xl p-5 sm:p-6"
    >
      <div className="flex items-center gap-3">
        <span className="ui-icon-bubble grid h-10 w-10 place-items-center rounded-xl">
          <Medal className="h-5 w-5" />
        </span>
        <div>
          <h2 id="revenue-medals-title" className="text-lg font-black tracking-tight">
            Medalhas de faturamento
          </h2>
          <p className="text-xs text-muted-foreground">
            Conquistas pelo valor acumulado em atendimentos concluídos.
          </p>
        </div>
      </div>

      {/* Card do total: sempre renderizado (inclusive carregando), para o
          valor nunca sumir em nenhuma resolução. */}
      <div className="mt-5 rounded-2xl border border-border bg-muted/30 p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
              Faturamento acumulado
            </p>
            <p className="mt-1 text-2xl font-black tracking-tight text-foreground tabular-nums">
              {formatBRL(total)}
            </p>
          </div>
          <div className="min-w-0 sm:text-right">
            <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
              {next ? "Próxima meta" : "Conquistas"}
            </p>
            <p
              className={cn(
                "mt-1 text-lg font-black tracking-tight tabular-nums",
                next ? "text-accent" : "text-[var(--success)]",
              )}
            >
              {next ? formatBRL(next.cents) : "Todas atingidas 🎉"}
            </p>
          </div>
        </div>
        <div
          className="mt-3 h-2 overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-valuenow={Math.round(progress)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Progresso para a próxima medalha"
        >
          <div
            className="h-full rounded-full bg-gradient-to-r from-accent to-[var(--success)] transition-[width] duration-700"
            style={{ width: `${progress}%` }}
          />
        </div>
      </div>

      {loading && totalCents === undefined ? (
        <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4" role="status">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="skeleton h-[76px] rounded-2xl" />
          ))}
        </div>
      ) : (
        <ul className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {MEDALS.map((medal) => {
            const achieved = total >= medal.cents;
            const isNext = next?.cents === medal.cents;
            const tier = TIERS[medal.key];
            const date = achievedOn?.[medal.cents];
            return (
              <li
                key={medal.key}
                className={cn(
                  "flex flex-col rounded-2xl border p-4 transition-all",
                  achieved
                    ? "border-[var(--success)]/40 bg-[var(--success)]/5"
                    : isNext
                      ? "border-accent/40 bg-accent/5"
                      : "border-border bg-card opacity-90",
                )}
              >
                {/* Valor sempre na largura total do card (sem espremer no desktop). */}
                <div className="flex items-center gap-3">
                  <span
                    aria-hidden
                    className="grid h-11 w-11 shrink-0 place-items-center rounded-full border"
                    style={{
                      color: tier.color,
                      borderColor: tier.ring,
                      background: `radial-gradient(circle at 32% 28%, ${tier.glow}, transparent 72%)`,
                    }}
                  >
                    <Medal className="h-6 w-6" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-sm font-black text-foreground tabular-nums">
                      {formatBRL(medal.cents)}
                    </p>
                    <p className="text-xs text-muted-foreground">{medal.label}</p>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-t border-border/60 pt-3">
                  <span
                    className={cn(
                      "shrink-0 rounded-full px-2 py-1 text-[10px] font-bold",
                      achieved
                        ? "bg-[var(--success)]/10 text-[var(--success)]"
                        : isNext
                          ? "bg-accent/10 text-accent"
                          : "bg-muted text-muted-foreground",
                    )}
                  >
                    {achieved ? "Conquistada" : isNext ? "Próxima meta" : "A conquistar"}
                  </span>
                  {achieved && date && (
                    <span className="text-[11px] text-muted-foreground">
                      em <span className="font-semibold">{formatKey(date)}</span>
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
