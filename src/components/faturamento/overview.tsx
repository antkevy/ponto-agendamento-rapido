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

/** "10 mil" (sem o R$), para as etiquetas pequenas da cadeia de medalhas. */
function formatGoalShort(cents: number): string {
  return formatGoal(cents).replace(/^R\$ /, "");
}

/**
 * Medalha + acumulado + meta atual + cadeia de metas, num bloco pequeno
 * para o canto superior direito do painel (estilo TTime). Clique leva para
 * a aba Faturamento com os detalhes das conquistas.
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
        className={cn("skeleton h-[78px] w-full rounded-2xl sm:w-72", className)}
        role="status"
        aria-label="Carregando medalhas"
      />
    );
  }

  const label = next
    ? `Faturamento acumulado ${formatBRL(total)}. Faltam ${formatBRL(next.cents - total)} para ${next.label}.`
    : `Faturamento acumulado ${formatBRL(total)}. Todas as medalhas atingidas.`;

  return (
    <Link
      to="/app/faturamento"
      aria-label={label}
      className={cn(
        "block w-full min-w-0 rounded-2xl border border-border bg-card p-3 text-left transition-colors hover:border-accent/40 sm:w-72",
        className,
      )}
    >
      <div className="flex items-center gap-2.5">
        <span
          aria-hidden
          className="grid h-9 w-9 shrink-0 place-items-center rounded-full border"
          style={{
            color: tier.color,
            borderColor: tier.ring,
            background: `radial-gradient(circle at 32% 28%, ${tier.glow}, transparent 72%)`,
          }}
        >
          <Medal className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <p className="truncate text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
              Faturamento acumulado
            </p>
            {next && (
              <span className="shrink-0 text-[10px] font-black text-accent">
                faltam {formatBRL(next.cents - total)}
              </span>
            )}
          </div>
          <p className="truncate text-sm font-black tabular-nums text-foreground">
            {formatBRL(total)}
            {next && (
              <span className="font-semibold text-muted-foreground">
                {" "}
                / {formatGoal(next.cents)}
              </span>
            )}
          </p>
          <div
            className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted"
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
      </div>

      {/* Cadeia: bronze e, do lado, a meta para subir — e assim por diante. */}
      <ul className="mt-2 flex flex-wrap items-center gap-1">
        {MEDALS.map((medal) => {
          const achieved = total >= medal.cents;
          const isNext = next?.cents === medal.cents;
          const t = TIERS[medal.key];
          return (
            <li
              key={medal.key}
              className={cn(
                "flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-black tabular-nums",
                achieved
                  ? "border-transparent bg-muted"
                  : isNext
                    ? "border-accent/50 bg-accent/10 text-accent"
                    : "border-border text-muted-foreground",
              )}
            >
              <Medal
                className="h-3 w-3"
                style={{ color: achieved ? t.color : undefined }}
                aria-hidden
              />
              {achieved ? medal.label : formatGoalShort(medal.cents)}
            </li>
          );
        })}
      </ul>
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
