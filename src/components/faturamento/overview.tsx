import { Medal, type LucideIcon } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { formatBRL } from "@/lib/booking";
import { MEDALS } from "@/components/faturamento/medals";
import { cn } from "@/lib/utils";

/**
 * Indicador fixo da Visão Geral do Faturamento (hoje / semana / mês /
 * histórico): card neutro arredondado na linguagem do Painel, ícone
 * pequeno num accent só e selo do período em pill. O único card
 * colorido da tela é o Resultado líquido; aqui nada de gradiente.
 */
export function OverviewBlock({
  icon: Icon,
  label,
  badge,
  value,
  hint,
  loading = false,
}: {
  icon: LucideIcon;
  label: string;
  badge: string;
  value: string;
  hint?: string;
  loading?: boolean;
}) {
  return (
    <div className="stat-card min-w-0 overflow-hidden rounded-3xl p-4 sm:p-5">
      <div className="flex items-start justify-between gap-2">
        <span
          aria-hidden
          className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-accent/10 text-accent"
        >
          <Icon className="h-[18px] w-[18px]" strokeWidth={2} />
        </span>
        <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
          {badge}
        </span>
      </div>
      <p className="mt-3 truncate text-xs font-medium text-muted-foreground sm:text-[13px]">
        {label}
      </p>
      {loading ? (
        <div
          className="skeleton mt-2 h-7 w-24 rounded-lg sm:h-8"
          role="status"
          aria-label="Carregando"
        />
      ) : (
        <p className="mt-1 truncate text-base font-bold leading-tight tracking-tight text-foreground tabular-nums min-[420px]:text-xl sm:text-2xl">
          {value}
        </p>
      )}
      {hint && (
        <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-muted-foreground sm:text-xs">
          {hint}
        </p>
      )}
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
        "block w-full min-w-0 rounded-3xl bg-medal px-5 py-4 text-left text-medal-foreground shadow-[var(--shadow-card)] transition-transform duration-150 hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background sm:w-80",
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
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-medal-foreground/15"
        >
          <Medal className="h-5 w-5" />
        </span>
      </div>
      <div className="mt-3 flex items-center gap-2.5">
        <div
          className="h-2 flex-1 overflow-hidden rounded-full bg-medal-foreground/25"
          role="progressbar"
          aria-valuenow={Math.round(progress)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Progresso para a próxima medalha"
        >
          <div
            className="h-full rounded-full bg-medal-foreground transition-[width] duration-500"
            style={{ width: `${progress}%` }}
          />
        </div>
        <span className="shrink-0 rounded-full bg-medal-foreground/15 px-2 py-0.5 text-[11px] font-bold tabular-nums">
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
        "flex h-11 w-full min-w-0 max-w-52 shrink items-center justify-center gap-2 rounded-full bg-medal px-2.5 text-medal-foreground shadow-[var(--shadow-card)] transition-opacity duration-150 hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
        className,
      )}
    >
      <span
        aria-hidden
        className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-medal-foreground/15"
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
 * atendimentos concluídos. Bloco completo e neutro (a vitrine colorida
 * é a pill/card do Painel e da topbar); a cor do nível aparece só no
 * ícone de cada medalha.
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
      className="stat-card min-w-0 rounded-3xl p-4 sm:p-5"
    >
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-accent/10 text-accent"
        >
          <Medal className="h-[18px] w-[18px]" strokeWidth={2} />
        </span>
        <div className="min-w-0">
          <h2
            id="revenue-medals-title"
            className="text-base font-semibold tracking-tight text-foreground"
          >
            Medalhas de faturamento
          </h2>
          <p className="text-xs leading-snug text-muted-foreground">
            Conquistas pelo valor acumulado em atendimentos concluídos.
          </p>
        </div>
      </div>

      {/* Card do total: sempre renderizado (inclusive carregando), para o
          valor nunca sumir em nenhuma resolução. */}
      <div className="mt-4 rounded-2xl bg-muted/40 p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-muted-foreground">Faturamento acumulado</p>
            <p className="mt-1 truncate text-xl font-bold tracking-tight text-foreground tabular-nums min-[420px]:text-2xl">
              {formatBRL(total)}
            </p>
          </div>
          <div className="min-w-0 sm:text-right">
            <p className="text-[11px] font-medium text-muted-foreground">
              {next ? "Próxima meta" : "Conquistas"}
            </p>
            <p
              className={cn(
                "mt-1 truncate text-base font-bold tracking-tight tabular-nums min-[420px]:text-lg",
                next ? "text-accent" : "text-success",
              )}
            >
              {next ? formatBRL(next.cents) : "Todas atingidas"}
            </p>
          </div>
        </div>
        <div className="mt-3 flex items-center gap-2.5">
          <div
            className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-valuenow={Math.round(progress)}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Progresso para a próxima medalha"
          >
            <div
              className="h-full rounded-full bg-accent transition-[width] duration-500"
              style={{ width: `${progress}%` }}
            />
          </div>
          <span className="shrink-0 rounded-full bg-accent/10 px-2 py-0.5 text-[11px] font-bold tabular-nums text-accent">
            {Math.round(progress)}%
          </span>
        </div>
        {next && (
          <p className="mt-2 text-xs text-muted-foreground">
            Faltam{" "}
            <span className="font-semibold text-foreground">{formatBRL(next.cents - total)}</span>{" "}
            para a medalha {next.label}.
          </p>
        )}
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
                  "min-w-0 rounded-2xl border p-4",
                  achieved
                    ? "border-success/40 bg-success/5"
                    : isNext
                      ? "border-accent/40 bg-accent/5"
                      : "border-border bg-card",
                )}
              >
                <div className="flex items-center gap-3">
                  <span
                    aria-hidden
                    className="grid h-11 w-11 shrink-0 place-items-center rounded-full border bg-card"
                    style={{ color: tier.color, borderColor: tier.ring }}
                  >
                    <Medal className="h-6 w-6" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold text-foreground tabular-nums">
                      {formatBRL(medal.cents)}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">{medal.label}</p>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-t border-border/60 pt-3">
                  <span
                    className={cn(
                      "shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold",
                      achieved
                        ? "bg-success/10 text-success"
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
