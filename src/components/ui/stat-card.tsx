import { ArrowDownRight, ArrowUpRight, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { NumberTicker } from "@/components/effects";

type StatTone = "brand" | "accent" | "success" | "warning" | "destructive";

const TONE_VAR: Record<StatTone, string> = {
  brand: "var(--brand)",
  accent: "var(--accent)",
  success: "var(--success)",
  warning: "var(--warning)",
  destructive: "var(--destructive)",
};

/**
 * StatCard da dashboard (upgrade visual fase 1).
 * Anatomia: label muted, número tabular, hint/comparação, delta em pill.
 * Superfície única do sistema (.stat-card), sem vidro/gradiente e sem
 * círculo colorido por card — a cor (tone) aparece só no ícone pequeno.
 * (Histórico: já foi adaptado do aether-card do Uiverse, MIT/Creatlydev;
 * a superfície atual é reimplementação nos tokens do projeto.)
 */
export function StatCard({
  icon: Icon,
  label,
  value,
  hint,
  tone = "accent",
  trend,
  ticker = false,
  formatTicker,
  className,
}: {
  icon: LucideIcon;
  label: string;
  value: string | number;
  hint?: string;
  tone?: StatTone;
  trend?: number | null;
  ticker?: boolean;
  formatTicker?: (n: number) => string;
  className?: string;
}) {
  const color = TONE_VAR[tone];
  const trendUp = (trend ?? 0) >= 0;
  const tickerValue = ticker && typeof value === "number" ? value : null;
  return (
    <div className={cn("stat-card min-w-0 overflow-hidden p-4 sm:p-5", className)}>
      <div className="flex items-start justify-between gap-2 sm:gap-3">
        <div className="min-w-0 flex-1">
          <span className="block truncate text-xs font-medium text-muted-foreground sm:text-[13px]">
            {label}
          </span>
          <p className="mt-1 truncate text-lg font-bold leading-tight tracking-tight text-foreground min-[420px]:text-xl sm:mt-1.5 sm:text-2xl lg:text-[28px]">
            {tickerValue === null ? (
              <span className="whitespace-nowrap tabular-nums">{value}</span>
            ) : (
              <NumberTicker
                value={tickerValue}
                format={formatTicker}
                className="whitespace-nowrap tabular-nums"
              />
            )}
          </p>
          {hint && (
            <p className="mt-0.5 truncate text-[11px] text-muted-foreground sm:mt-1 sm:text-xs">
              {hint}
            </p>
          )}
        </div>
        <span
          className="grid h-8 w-8 shrink-0 place-items-center rounded-lg sm:h-9 sm:w-9"
          style={{
            backgroundColor: `color-mix(in oklab, ${color} 10%, transparent)`,
            color,
          }}
        >
          <Icon className="h-[18px] w-[18px]" strokeWidth={2} />
        </span>
      </div>
      {typeof trend === "number" && trend !== 0 && (
        <span
          className="mt-2 inline-flex items-center gap-1.5 text-xs sm:mt-3"
          title="vs mês anterior"
        >
          <span
            className={cn(
              "inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 font-semibold tabular-nums",
              trendUp ? "bg-success/10 text-success" : "bg-destructive/10 text-destructive",
            )}
          >
            {trendUp ? (
              <ArrowUpRight className="h-3.5 w-3.5" />
            ) : (
              <ArrowDownRight className="h-3.5 w-3.5" />
            )}
            {Math.abs(trend).toFixed(1)}%
          </span>
          <span className="hidden text-muted-foreground min-[420px]:inline">vs mês anterior</span>
        </span>
      )}
    </div>
  );
}
