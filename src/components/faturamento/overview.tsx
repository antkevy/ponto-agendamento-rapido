import { useState } from "react";
import { Medal, Target, type LucideIcon } from "lucide-react";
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

const TIERS: Record<
  string,
  { color: string; light: string; dark: string; ring: string; glow: string }
> = {
  bronze: {
    color: "#CD7F32",
    light: "#F2B880",
    dark: "#8C4A12",
    ring: "rgba(205,127,50,0.45)",
    glow: "rgba(205,127,50,0.35)",
  },
  prata: {
    color: "#94A3B8",
    light: "#E2E8F0",
    dark: "#64748B",
    ring: "rgba(148,163,184,0.45)",
    glow: "rgba(148,163,184,0.35)",
  },
  ouro: {
    color: "#F59E0B",
    light: "#FDE68A",
    dark: "#B45309",
    ring: "rgba(245,158,11,0.45)",
    glow: "rgba(245,158,11,0.35)",
  },
  esmeralda: {
    color: "#10B981",
    light: "#6EE7B7",
    dark: "#065F46",
    ring: "rgba(16,185,129,0.45)",
    glow: "rgba(16,185,129,0.35)",
  },
};

/** Medalha detalhada (fita, louros, estrela) na cor do nível. */
export function MedalIcon({ tierKey, className }: { tierKey: string; className?: string }) {
  const t = TIERS[tierKey] ?? TIERS.bronze;
  const id = `medal-${tierKey}`;
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden role="presentation">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={t.light} />
          <stop offset="55%" stopColor={t.color} />
          <stop offset="100%" stopColor={t.dark} />
        </linearGradient>
      </defs>
      <path d="M22 30 L14 52 L24 46 L30 54 L32 34 Z" fill={t.dark} opacity="0.9" />
      <path d="M42 30 L50 52 L40 46 L34 54 L32 34 Z" fill={t.color} opacity="0.9" />
      <circle cx="32" cy="26" r="19" fill={`url(#${id})`} stroke={t.dark} strokeWidth="1.5" />
      <circle
        cx="32"
        cy="26"
        r="14.5"
        fill="none"
        stroke="rgba(255,255,255,0.65)"
        strokeWidth="1.4"
        strokeDasharray="2.5 2.2"
      />
      <path
        d="M32 15.5 L35 22 L42 22.6 L36.8 27 L38.4 34 L32 30.2 L25.6 34 L27.2 27 L22 22.6 L29 22 Z"
        fill="#FFF7E0"
        stroke={t.dark}
        strokeWidth="0.8"
        strokeLinejoin="round"
      />
    </svg>
  );
}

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
 * Meta/medalha compacta, a mesma pill no mobile e no desktop: na barra
 * superior mobile fica entre a logo e os ícones de tema/menu; no desktop
 * fica pequenininha no canto superior direito da linha do título, em
 * todas as telas da dashboard. Duas linhas miúdas: percentual + próxima
 * medalha em cima, valor acumulado de meta embaixo (ex.: "2% · Bronze" /
 * "R$ 210 de R$ 10 mil"). Em telas bem estreitas (~360px) o texto trunca
 * com elegância sem apertar logo nem ícones. Clique leva para
 * Faturamento, onde fica o bloco completo de medalhas.
 */
export function RevenueMedalTopbarPill({
  totalCents,
  loading = false,
  className,
  expandable = false,
  onExpandedChange,
}: {
  totalCents?: number;
  loading?: boolean;
  className?: string;
  /** Mobile: nasce só com a medalha; toque expande, toque de novo encolhe. */
  expandable?: boolean;
  /** Avisa o pai (topbar reposiciona a pill recolhida ao lado do tema). */
  onExpandedChange?: (expanded: boolean) => void;
}) {
  const [expanded, setExpandedState] = useState(false);
  const setExpanded = (updater: (v: boolean) => boolean) => {
    setExpandedState((v) => {
      const next = updater(v);
      onExpandedChange?.(next);
      return next;
    });
  };
  const collapsed = expandable && !expanded;
  const total = totalCents ?? 0;
  const next = MEDALS.find((m) => total < m.cents);
  const current = [...MEDALS].reverse().find((m) => total >= m.cents);
  const progress = next ? Math.min(100, (total / next.cents) * 100) : 100;

  if (loading && totalCents === undefined) {
    return (
      <div
        className={cn(
          "skeleton h-11 shrink rounded-full",
          expandable ? "w-11" : "w-full max-w-44",
          className,
        )}
        role="status"
        aria-label="Carregando medalhas"
      />
    );
  }

  const label = next
    ? `Meta ${next.label}: ${Math.round(progress)}% de ${formatGoal(next.cents)}. Faltam ${formatBRL(next.cents - total)}.`
    : "Todas as medalhas de faturamento atingidas.";

  const pillClass = cn(
    "flex h-11 min-w-0 shrink items-center gap-2 rounded-full border border-[#F2B880]/50 text-white shadow-[0_4px_18px_rgba(136,19,55,0.45)] transition-[width,max-width,padding,opacity] duration-300 hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background [background:linear-gradient(120deg,#5C0A24,#881337_55%,#B3123F)]",
    collapsed ? "w-11 max-w-11 justify-center px-0" : "w-full max-w-56 px-2",
    className,
  );
  const content = (
    <>
      <span
        aria-hidden
        className="grid h-8 w-8 shrink-0 place-items-center rounded-[10px] border border-[#F2B880]/60 bg-black/25"
      >
        <MedalIcon tierKey={(next ?? current ?? MEDALS[0]).key} className="h-6 w-6" />
      </span>
      {!collapsed && (
        <span className="min-w-0 flex-1 leading-tight">
          <span className="block truncate text-[11px] font-bold tabular-nums">
            <span className="text-[#FBBF24]">{Math.round(progress)}%</span>
            {" · "}
            {next ? next.label : "Máximo"}
          </span>
          <span className="mt-0.5 flex max-w-full items-center gap-1 truncate rounded-full bg-white/15 px-1.5 py-px text-[9.5px] font-medium tabular-nums text-white/90">
            <Target className="h-2.5 w-2.5 shrink-0" aria-hidden />
            <span className="truncate">
              {next
                ? `${formatCompactBRL(total)} de ${formatGoal(next.cents)}`
                : `${formatCompactBRL(total)} acumulados`}
            </span>
          </span>
        </span>
      )}
    </>
  );
  if (expandable) {
    return (
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        aria-label={collapsed ? `${label} Toque para expandir.` : `${label} Toque para encolher.`}
        title={label}
        className={pillClass}
      >
        {content}
      </button>
    );
  }
  return (
    <Link to="/app/faturamento" aria-label={label} title={label} className={pillClass}>
      {content}
    </Link>
  );
}

/**
 * Medalhas de faturamento: conquistas pelo valor acumulado em
 * atendimentos concluídos. Bloco completo e neutro (a vitrine colorida
 * é a pill compacta do topo); a cor do nível aparece só no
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
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4" role="status">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="skeleton h-[76px] rounded-2xl" />
          ))}
        </div>
      ) : (
        <ul className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {MEDALS.map((medal) => {
            const achieved = total >= medal.cents;
            const isNext = next?.cents === medal.cents;
            const tier = TIERS[medal.key];
            const date = achievedOn?.[medal.cents];
            return (
              <li
                key={medal.key}
                className={cn(
                  "min-w-0 rounded-2xl border p-3 sm:p-4",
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
                    className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl border"
                    style={{
                      borderColor: tier.ring,
                      background: `radial-gradient(circle at 35% 30%, ${tier.glow}, transparent 70%)`,
                      boxShadow: achieved || isNext ? `0 6px 18px ${tier.glow}` : undefined,
                    }}
                  >
                    <MedalIcon tierKey={medal.key} className="h-11 w-11" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-base font-bold text-foreground tabular-nums sm:text-sm">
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
