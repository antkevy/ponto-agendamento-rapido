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
 * StatCard adaptado de: https://uiverse.io/Creatlydev/aether-card
 * From Uiverse.io by Creatlydev - https://uiverse.io/Creatlydev/aether-card
 * MIT License, Copyright (c) Creatlydev (Samir Yangua Ruiz)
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
    <div className={cn("stat-card p-5 animate-fade-in-up glassmorphism", className)}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <span className="text-sm font-medium text-muted-foreground">{label}</span>
          <p className="mt-2 text-xl sm:text-3xl font-black tracking-tight leading-tight text-foreground">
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
          {hint && <p className="text-xs text-muted-foreground mt-1">{hint}</p>}
        </div>
        <span
          className="h-11 w-11 shrink-0 grid place-items-center rounded-xl border"
          style={{
            backgroundColor: `color-mix(in oklab, ${color} 12%, transparent)`,
            color,
            borderColor: `color-mix(in oklab, ${color} 26%, transparent)`,
          }}
        >
          <Icon className="h-5 w-5" />
        </span>
      </div>
      {typeof trend === "number" && trend !== 0 && (
        <span
          className={cn(
            "inline-flex items-center gap-0.5 mt-3 text-xs font-semibold",
            trendUp ? "text-success" : "text-destructive",
          )}
        >
          {trendUp ? (
            <ArrowUpRight className="h-3.5 w-3.5" />
          ) : (
            <ArrowDownRight className="h-3.5 w-3.5" />
          )}
          {Math.abs(trend).toFixed(1)}%
          <span className="text-muted-foreground font-normal">vs mês anterior</span>
        </span>
      )}
    </div>
  );
}
