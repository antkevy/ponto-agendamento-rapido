import { privatePageMetadata } from "@/lib/page-metadata";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { AppShell } from "@/components/app-shell";
import { useMyProfessional } from "@/hooks/use-my-professional";
import { supabase } from "@/integrations/supabase/client";
import { db } from "@/lib/db-tables";
import {
  formatBRL,
  zonedDateKey,
  zonedDayBounds,
  zonedMonthBounds,
  zonedTodayKey,
} from "@/lib/booking";
import {
  Calendar,
  DollarSign,
  CheckCircle2,
  TrendingUp,
  ChevronLeft,
  ChevronRight,
  Percent,
  RefreshCw,
} from "lucide-react";
import { OnboardingCard } from "@/components/onboarding-card";
import { StatCard } from "@/components/ui/stat-card";
import { RevenueMedalsPill } from "@/components/faturamento/overview";
import { useFaturamentoOverview } from "@/hooks/use-faturamento-overview";

const COLORS = ["#0284C7", "#16A34A", "#DC2626", "#F59E0B", "#8B5CF6", "#EC4899", "#14B8A6"];

export const Route = createFileRoute("/app/")({
  head: () =>
    privatePageMetadata(
      "Painel — Agendaí",
      "Acompanhe a agenda, os atendimentos e os indicadores do seu estabelecimento no Agendaí.",
    ),
  component: Dashboard,
});

function Dashboard() {
  const { data: pro, isLoading } = useMyProfessional();
  const timeZone = pro?.timezone ?? null;
  const [monthOffset, setMonthOffset] = useState(0);

  // Metas de faturamento acumulado (mesma query da aba Faturamento).
  // defer: busca só quando o navegador fica ocioso, sem atrapalhar o 1º paint.
  const overviewQuery = useFaturamentoOverview(pro?.id, timeZone, { defer: true });

  // Datas civis sempre no fuso do profissional, nunca no do navegador.
  const todayKey = useMemo(() => zonedTodayKey(timeZone), [timeZone]);
  const currentMonth = useMemo(() => {
    const [year, month] = todayKey.split("-").map(Number);
    const total = year * 12 + (month - 1) + monthOffset;
    return { year: Math.floor(total / 12), month: (total % 12) + 1 };
  }, [todayKey, monthOffset]);

  const { start: monthStart, end: monthEnd } = useMemo(
    () => zonedMonthBounds(currentMonth.year, currentMonth.month, timeZone),
    [currentMonth, timeZone],
  );
  const { start: prevMonthStart, end: prevMonthEnd } = useMemo(
    () => zonedMonthBounds(currentMonth.year, currentMonth.month - 1, timeZone),
    [currentMonth, timeZone],
  );
  const { start: dayStart, end: dayEnd } = useMemo(() => {
    const [year, month, day] = todayKey.split("-").map(Number);
    return zonedDayBounds(year, month, day, timeZone);
  }, [todayKey, timeZone]);

  const {
    data: stats,
    refetch,
    isFetching,
    isError,
  } = useQuery({
    queryKey: ["dashboard-stats", pro?.id, monthOffset, timeZone],
    enabled: !!pro?.id,
    placeholderData: (prev) => prev,
    staleTime: 60_000,
    queryFn: async () => {
      const proId = pro!.id;

      const [currentR, previousR, todayR, upcomingR] = await Promise.all([
        supabase
          .from(db.agendamentos)
          .select("id, starts_at, service_snapshot_name, service_snapshot_price_cents, status")
          .eq("professional_id", proId)
          .gte("starts_at", monthStart.toISOString())
          .lt("starts_at", monthEnd.toISOString()),
        supabase
          .from(db.agendamentos)
          .select("id, starts_at, service_snapshot_name, service_snapshot_price_cents, status")
          .eq("professional_id", proId)
          .gte("starts_at", prevMonthStart.toISOString())
          .lt("starts_at", prevMonthEnd.toISOString()),
        supabase
          .from(db.agendamentos)
          .select("id, starts_at, client_name, service_snapshot_name, status")
          .eq("professional_id", proId)
          .gte("starts_at", dayStart.toISOString())
          .lt("starts_at", dayEnd.toISOString())
          .order("starts_at"),
        supabase
          .from(db.agendamentos)
          .select("id, starts_at, client_name, service_snapshot_name, status")
          .eq("professional_id", proId)
          .eq("status", "confirmed")
          .gte("starts_at", monthStart.toISOString())
          .lt("starts_at", monthEnd.toISOString())
          .order("starts_at")
          .limit(5),
      ]);

      // Um erro de rede/RLS não pode ser exibido como "zero agendamentos".
      for (const r of [currentR, previousR, todayR, upcomingR]) {
        if (r.error) throw r.error;
      }
      const allCurrent = currentR.data ?? [];
      const allPrevious = previousR.data ?? [];

      const confirmed = allCurrent.filter((a) => a.status === "confirmed");
      const completed = allCurrent.filter((a) => a.status === "completed");
      const cancelled = allCurrent.filter((a) => a.status === "cancelled");

      // Métrica única: receita esperada = todos os não-cancelados, nos dois meses.
      const activeCurrent = allCurrent.filter((a) => a.status !== "cancelled");
      const activePrevious = allPrevious.filter((a) => a.status !== "cancelled");
      const revenueCompleted = completed.reduce((s, a) => s + a.service_snapshot_price_cents, 0);
      const revenueConfirmed = confirmed.reduce((s, a) => s + a.service_snapshot_price_cents, 0);
      const totalRevenue = activeCurrent.reduce((s, a) => s + a.service_snapshot_price_cents, 0);
      const prevRevenue = activePrevious.reduce((s, a) => s + a.service_snapshot_price_cents, 0);
      const monthCountValue = activeCurrent.length;
      const prevCount = activePrevious.length;

      const dailyRevenue: Record<string, number> = {};
      activeCurrent.forEach((a) => {
        const day = zonedDateKey(new Date(a.starts_at), timeZone);
        dailyRevenue[day] = (dailyRevenue[day] ?? 0) + a.service_snapshot_price_cents;
      });

      const daysInMonth = new Date(currentMonth.year, currentMonth.month, 0).getDate();
      const pad = (n: number) => String(n).padStart(2, "0");
      const dailyData = Array.from({ length: daysInMonth }, (_, i) => {
        const key = `${currentMonth.year}-${pad(currentMonth.month)}-${pad(i + 1)}`;
        return { day: i + 1, receita: dailyRevenue[key] ?? 0 };
      });

      const serviceRevenue: Record<string, { receita: number; count: number }> = {};
      allCurrent
        .filter((a) => a.status !== "cancelled")
        .forEach((a) => {
          const name = a.service_snapshot_name;
          if (!serviceRevenue[name]) serviceRevenue[name] = { receita: 0, count: 0 };
          serviceRevenue[name].receita += a.service_snapshot_price_cents;
          serviceRevenue[name].count += 1;
        });
      const serviceData = Object.entries(serviceRevenue)
        .map(([name, v]) => ({ name, receita: v.receita, count: v.count }))
        .sort((a, b) => b.receita - a.receita);

      const statusData = [
        { name: "Agendados", value: confirmed.length, color: "var(--color-accent, #0284C7)" },
        { name: "Concluídos", value: completed.length, color: "var(--color-success, #16A34A)" },
        { name: "Cancelados", value: cancelled.length, color: "var(--color-destructive, #DC2626)" },
      ].filter((s) => s.value > 0);

      const avgTicket = monthCountValue > 0 ? Math.round(totalRevenue / monthCountValue) : 0;

      return {
        today: todayR.data ?? [],
        upcoming: upcomingR.data ?? [],
        revenueCompleted,
        revenueConfirmed,
        totalRevenue,
        monthCount: monthCountValue,
        cancelledCount: cancelled.length,
        prevRevenue,
        prevCount,
        dailyData,
        serviceData,
        statusData,
        avgTicket,
      };
    },
  });

  const monthLabel = new Date(currentMonth.year, currentMonth.month - 1, 1).toLocaleDateString(
    "pt-BR",
    { month: "long", year: "numeric" },
  );

  const pct = (current: number, previous: number) => {
    if (!previous) return null;
    return ((current - previous) / previous) * 100;
  };

  return (
    <AppShell title="Painel">
      {isLoading ? (
        <div className="skeleton h-32" role="status" aria-label="Carregando painel" />
      ) : !pro ? (
        <OnboardingCard />
      ) : (
        <>
          {/* Header: período + medalhas + atualizar */}
          <header className="mb-6 border-b border-border pb-4">
            <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setMonthOffset((p) => p - 1)}
                  className="p-2 min-h-[44px] min-w-[44px] grid place-items-center rounded-lg hover:bg-muted/50 border border-border transition-colors"
                  aria-label="Mês anterior"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <span className="font-bold capitalize text-lg">{monthLabel}</span>
                <button
                  onClick={() => setMonthOffset((p) => p + 1)}
                  className="p-2 min-h-[44px] min-w-[44px] grid place-items-center rounded-lg hover:bg-muted/50 border border-border transition-colors"
                  aria-label="Próximo mês"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
                {monthOffset !== 0 && (
                  <button
                    onClick={() => setMonthOffset(0)}
                    className="min-h-[44px] px-2 text-xs text-accent hover:underline"
                  >
                    Voltar ao mês atual
                  </button>
                )}
              </div>
              {/* Canto superior direito: medalhas compactas + atualizar */}
              <div className="flex items-center gap-2 sm:w-auto">
                {!overviewQuery.isError && (
                  <RevenueMedalsPill
                    totalCents={overviewQuery.data?.total}
                    loading={!overviewQuery.data && !overviewQuery.isError}
                    className="min-w-0"
                  />
                )}
                <button
                  onClick={() => void refetch()}
                  disabled={isFetching}
                  aria-busy={isFetching || undefined}
                  title="Atualizar dados"
                  className={`p-2 min-h-[44px] min-w-[44px] shrink-0 grid place-items-center rounded-lg border transition-colors ${
                    isFetching
                      ? "border-accent/40 bg-accent/10 text-accent disabled:opacity-100"
                      : "border-border text-muted-foreground hover:bg-muted disabled:opacity-60"
                  }`}
                >
                  <RefreshCw
                    className={`h-4 w-4 origin-center transition-colors ${
                      isFetching ? "animate-spin text-accent" : "text-muted-foreground"
                    }`}
                  />
                </button>
              </div>
            </div>
          </header>

          {isError && (
            <div role="alert" className="stat-card p-4 mb-4 text-sm text-destructive">
              Não foi possível carregar os dados do painel. Tente novamente.
            </div>
          )}

          {/* Stats cards line */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 mb-6">
            {!stats || isError ? (
              Array.from({ length: 4 }).map((_, i) => (
                <div
                  key={i}
                  className="stat-card p-4"
                  role="status"
                  aria-label="Carregando indicadores"
                >
                  <div className="skeleton h-4 w-20" />
                  <div className="skeleton h-9 w-28 mt-3" />
                  <div className="skeleton h-3 w-24 mt-3" />
                </div>
              ))
            ) : (
              <>
                <StatCard
                  icon={Calendar}
                  label="Hoje"
                  value={stats.today.length}
                  hint="agendamentos"
                  tone="accent"
                  ticker
                />
                <StatCard
                  icon={CheckCircle2}
                  label="Atendimentos"
                  value={stats.monthCount}
                  hint="no mês"
                  tone="brand"
                  trend={pct(stats.monthCount, stats.prevCount)}
                  ticker
                />
                <StatCard
                  icon={DollarSign}
                  label="Receita"
                  value={stats.totalRevenue}
                  hint="agendado + concluído"
                  tone="success"
                  trend={pct(stats.totalRevenue, stats.prevRevenue)}
                  ticker
                  formatTicker={(n) => formatBRL(Math.round(n))}
                />
                <StatCard
                  icon={TrendingUp}
                  label="Ticket médio"
                  value={stats.avgTicket}
                  hint="por concluído"
                  tone="warning"
                  ticker
                  formatTicker={(n) => formatBRL(Math.round(n))}
                />
              </>
            )}
          </div>

          {/* Charts section */}
          {!isError && stats && (
            <div className="grid gap-6 mb-6">
              <div className="grid gap-4 md:grid-cols-2">
                <div>
                  <h2 className="text-lg font-bold tracking-tight text-foreground mb-4">
                    Receita diária
                  </h2>
                  {stats.dailyData.every((d) => d.receita === 0) ? (
                    <p className="text-sm text-muted-foreground py-4 text-center">
                      Nenhum dado no período.
                    </p>
                  ) : (
                    <DailyRevenueChart data={stats.dailyData} />
                  )}
                </div>

                <div>
                  <h2 className="text-lg font-bold tracking-tight text-foreground mb-4">
                    Receita por serviço
                  </h2>
                  {stats.serviceData.length === 0 ? (
                    <p className="text-sm text-muted-foreground py-4 text-center">
                      Nenhum dado no período.
                    </p>
                  ) : (
                    <ServiceBars data={stats.serviceData} />
                  )}
                </div>
              </div>

              <div className="mt-6 md:mt-0 grid gap-4 md:grid-cols-2">
                <div>
                  <h2 className="text-lg font-bold tracking-tight text-foreground mb-4">
                    Status dos agendamentos
                  </h2>
                  {stats.statusData.length === 0 ? (
                    <p className="text-sm text-muted-foreground py-4 text-center">
                      Nenhum dado no período.
                    </p>
                  ) : (
                    <StatusBars data={stats.statusData} />
                  )}
                </div>

                {!isError && stats && (stats.prevRevenue > 0 || stats.prevCount > 0) && (
                  <div>
                    <h2 className="text-lg font-bold tracking-tight text-foreground mb-4">
                      Comparação com mês anterior
                    </h2>
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <p className="text-xs text-muted-foreground">Receita</p>
                        <p className="text-xl font-black">{formatBRL(stats.totalRevenue)}</p>
                        <ComparisonBadge
                          current={stats.totalRevenue}
                          previous={stats.prevRevenue}
                        />
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">Atendimentos</p>
                        <p className="text-xl font-black">{stats.monthCount}</p>
                        <ComparisonBadge
                          current={stats.monthCount}
                          previous={stats.prevCount}
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Agendamentos section */}
          <section className="mt-6 grid gap-4 md:grid-cols-2">
            <h2 className="text-xl font-black tracking-tight text-foreground mb-4">
              Agendamentos de hoje
            </h2>
            {(stats?.today.length ?? 0) === 0 ? (
              <p className="text-muted-foreground text-sm">Nenhum agendamento hoje.</p>
            ) : (
              <ul className="divide-y divide-border">
                {stats!.today.map((a) => (
                  <li key={a.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-medium truncate">{a.client_name}</p>
                      <p className="text-sm text-muted-foreground truncate">
                        {a.service_snapshot_name}
                      </p>
                    </div>
                    <span className="text-sm font-mono shrink-0">
                      {new Date(a.starts_at).toLocaleTimeString("pt-BR", {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="mt-6 card-elevated p-5">
            <h2 className="text-xl font-black tracking-tight text-foreground mb-4">
              Próximos agendamentos
            </h2>
            {(stats?.upcoming.length ?? 0) === 0 ? (
              <p className="text-muted-foreground text-sm">
                Nada agendado ainda.{" "}
                <Link
                  to="/app/agendamentos"
                  className="inline-flex min-h-[44px] items-center text-accent hover:underline"
                >
                  Ver todos
                </Link>
              </p>
            ) : (
              <ul className="divide-y divide-border">
                {stats!.upcoming.map((a) => (
                  <li key={a.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-medium truncate">{a.client_name}</p>
                      <p className="text-sm text-muted-foreground truncate">
                        {a.service_snapshot_name}
                      </p>
                    </div>
                    <span className="text-sm shrink-0">
                      {new Date(a.starts_at).toLocaleString("pt-BR", {
                        day: "2-digit",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </AppShell>
  );
}

function ComparisonBadge({ current, previous }: { current: number; previous: number }) {
  if (previous === 0) return null;
  const pct = ((current - previous) / previous) * 100;
  const isUp = pct >= 0;
  return (
    <span
      className={`inline-flex items-center gap-0.5 text-xs font-semibold mt-1 ${isUp ? "text-success" : "text-destructive"}`}
    >
      {isUp ? "+" : ""}
      {pct.toFixed(1)}%
      <Percent className="h-3 w-3" />
    </span>
  );
}

function DailyRevenueChart({ data }: { data: { day: number; receita: number }[] }) {
  const max = Math.max(...data.map((d) => d.receita), 0);
  const [selected, setSelected] = useState<number | null>(null);
  const step = Math.max(1, Math.ceil(data.length / (data.length > 28 ? 5 : 8)));
  return (
    <div className="overflow-x-auto scrollbar-slim">
      {/* O padding superior reserva espaço para o balão: sem ele, o
          `overflow-x-auto` abaixo recorta o tooltip que fica acima da barra. */}
      <div className="flex items-end gap-px min-w-max h-40 sm:h-48 pt-8">
        {data.map((d, i) => {
          const isZero = d.receita === 0;
          const height = isZero ? 3 : Math.max((d.receita / max) * 100, 8);
          const isPeak = !isZero && d.receita === max;
          const isSelected = selected === d.day;
          return (
            <button
              key={d.day}
              type="button"
              onClick={() => setSelected(isSelected ? null : d.day)}
              aria-label={`Dia ${d.day} — ${formatBRL(d.receita)}`}
              className="group relative flex-1 min-w-[24px] min-h-[24px] h-full flex items-end"
            >
              <div
                className={`w-full rounded-t-[3px] transition-colors ${
                  isPeak
                    ? "bg-accent"
                    : isZero
                      ? "bg-muted-foreground/15"
                      : "bg-accent/45 group-hover:bg-accent/80 group-active:bg-accent/80"
                }`}
                style={{ height: `${height}%` }}
                title={`Dia ${d.day} — ${formatBRL(d.receita)}`}
              />
              <div
                className={`pointer-events-none absolute -top-1 -translate-y-full whitespace-nowrap rounded-md border border-border bg-background px-2 py-1 text-[11px] font-semibold z-10 shadow-lg transition-opacity ${
                  i === 0
                    ? "left-0"
                    : i === data.length - 1
                      ? "left-auto right-0"
                      : "left-1/2 -translate-x-1/2"
                } ${
                  isSelected
                    ? "opacity-100"
                    : "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 group-active:opacity-100"
                }`}
              >
                {formatBRL(d.receita)}
              </div>
            </button>
          );
        })}
      </div>
      <div className="flex gap-px mt-2 min-w-max" aria-hidden>
        {data.map((d) => {
          const show = (d.day - 1) % step === 0 || d.day === data.length;
          const isSelected = selected === d.day;
          return (
            <span
              key={d.day}
              className={`flex-1 min-w-[24px] text-center text-[10px] sm:text-[11px] font-semibold tabular-nums leading-none truncate transition-colors ${
                isSelected ? "text-accent" : "text-muted-foreground"
              }`}
            >
              {show ? d.day : ""}
            </span>
          );
        })}
      </div>
    </div>
  );
}

function ServiceBars({ data }: { data: { name: string; receita: number; count: number }[] }) {
  const total = data.reduce((s, d) => s + d.receita, 0) || 1;
  return (
    <div className="space-y-3.5">
      {data.map((s, i) => {
        const pct = (s.receita / total) * 100;
        return (
          <div key={s.name} className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-sm">
              <span className="truncate">{s.name}</span>
              <span className="font-semibold shrink-0 tabular-nums">{formatBRL(s.receita)}</span>
            </div>
            <div className="flex items-center gap-2">
              <div className="h-2 flex-1 rounded-full overflow-hidden">
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${pct}%`,
                    background: `linear-gradient(to right, color-mix(in oklab, var(--accent) 80%, transparent), color-mix(in oklab, var(--brand) 80%, transparent))`,
                  }}
                />
              </div>
              <span className="text-xs text-muted-foreground w-9 text-right tabular-nums shrink-0">
                {pct.toFixed(0)}%
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function StatusBars({ data }: { data: { name: string; value: number; color: string }[] }) {
  const total = data.reduce((s, d) => s + d.value, 0) || 1;
  return (
    <div className="space-y-3.5">
      {data.map((s) => {
        const pct = (s.value / total) * 100;
        return (
          <div key={s.name} className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-sm">
              <span className="inline-flex items-center gap-2 truncate">
                <span
                  className="h-2.5 w-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: s.color }}
                />
                {s.name}
              </span>
              <span className="font-semibold shrink-0 tabular-nums">{s.value}</span>
            </div>
            <div className="h-2 rounded-full overflow-hidden">
              <div
                className="h-full rounded-full"
                style={{
                  width: `${pct}%`,
                  background: `linear-gradient(to right, ${s.color}, color-mix(in oklab, ${s.color} 90%, transparent))`,
                }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}
