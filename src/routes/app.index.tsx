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
  ArrowDownRight,
  ArrowUpRight,
  Briefcase,
  Calendar,
  ChevronLeft,
  ChevronRight,
  DollarSign,
  ExternalLink,
  Percent,
  RefreshCw,
  Settings,
  TrendingUp,
  Wallet,
} from "lucide-react";
import { OnboardingCard } from "@/components/onboarding-card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

const COLORS = ["#0284C7", "#16A34A", "#DC2626", "#F59E0B", "#8B5CF6", "#EC4899", "#14B8A6"];

const STATUS_LABEL: Record<string, string> = {
  confirmed: "Agendado",
  completed: "Concluído",
  cancelled: "Cancelado",
};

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
  const [chartRange, setChartRange] = useState<"7" | "30">("7");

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
    queryFn: async () => {
      const proId = pro!.id;
      const rangeStart = new Date(dayStart.getTime() - 29 * 86_400_000);

      const [currentR, previousR, todayR, upcomingR, rangeR] = await Promise.all([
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
          .select(
            "id, starts_at, client_name, service_snapshot_name, service_snapshot_price_cents, status",
          )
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
        supabase
          .from(db.agendamentos)
          .select("id, starts_at, service_snapshot_price_cents, status")
          .eq("professional_id", proId)
          .gte("starts_at", rangeStart.toISOString())
          .lt("starts_at", dayEnd.toISOString())
          .order("starts_at"),
      ]);

      // Um erro de rede/RLS não pode ser exibido como "zero agendamentos".
      for (const r of [currentR, previousR, todayR, upcomingR, rangeR]) {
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

      const todayRows = todayR.data ?? [];
      const todayRevenue = todayRows
        .filter((a) => a.status !== "cancelled")
        .reduce((s, a) => s + a.service_snapshot_price_cents, 0);

      // Série dos últimos 30 dias (fuso do profissional) para o gráfico.
      const revenueByDay: Record<string, number> = {};
      (rangeR.data ?? [])
        .filter((a) => a.status !== "cancelled")
        .forEach((a) => {
          const key = zonedDateKey(new Date(a.starts_at), timeZone);
          revenueByDay[key] = (revenueByDay[key] ?? 0) + a.service_snapshot_price_cents;
        });
      const last30 = Array.from({ length: 30 }, (_, i) => {
        const date = new Date(dayStart.getTime() - (29 - i) * 86_400_000);
        const key = zonedDateKey(date, timeZone);
        return {
          key,
          label: `${key.slice(8, 10)}/${key.slice(5, 7)}`,
          receita: revenueByDay[key] ?? 0,
        };
      });
      const last7Revenue = last30.slice(-7).reduce((sum, d) => sum + d.receita, 0);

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
      const daysInMonth = new Date(currentMonth.year, currentMonth.month, 0).getDate();
      const daysElapsed = monthOffset === 0 ? Number(todayKey.slice(8, 10)) : daysInMonth;
      const projection =
        daysElapsed > 0 ? Math.round((totalRevenue / daysElapsed) * daysInMonth) : 0;

      return {
        today: todayRows,
        upcoming: upcomingR.data ?? [],
        revenueCompleted,
        revenueConfirmed,
        totalRevenue,
        prevRevenue,
        prevCount,
        monthCount: monthCountValue,
        cancelledCount: cancelled.length,
        todayRevenue,
        last7Revenue,
        last30,
        serviceData,
        statusData,
        avgTicket,
        projection,
      };
    },
  });

  const chartData = useMemo(() => {
    if (!stats) return [];
    return chartRange === "7" ? stats.last30.slice(-7) : stats.last30;
  }, [stats, chartRange]);

  const monthLabel = new Date(currentMonth.year, currentMonth.month - 1, 1).toLocaleDateString(
    "pt-BR",
    { month: "long", year: "numeric" },
  );
  const todayLabel = new Date().toLocaleDateString("pt-BR", {
    weekday: "long",
    day: "2-digit",
    month: "long",
  });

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
          <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
            <div className="min-w-0">
              <h1 className="text-2xl font-black tracking-tight text-foreground sm:text-3xl">
                Vamos lotar sua agenda hoje!
              </h1>
              <p className="mt-1 text-sm capitalize text-muted-foreground">{todayLabel}</p>
            </div>
            <button
              onClick={() => void refetch()}
              disabled={isFetching}
              aria-busy={isFetching || undefined}
              className={cn(
                "inline-flex min-h-[40px] items-center gap-2 rounded-xl border px-4 text-sm font-semibold transition-colors",
                isFetching
                  ? "border-accent/40 bg-accent/10 text-accent"
                  : "border-border bg-card text-muted-foreground hover:bg-muted",
              )}
            >
              <RefreshCw className={cn("h-4 w-4", isFetching && "animate-spin")} />
              {isFetching ? "Atualizando..." : "Atualizar painel"}
            </button>
          </div>

          <div className="mb-5 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Link
              to="/app/servicos"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-border bg-card px-3 text-sm font-semibold transition-colors hover:border-primary/40 hover:text-primary"
            >
              <Briefcase className="h-4 w-4 shrink-0" /> Meus serviços
            </Link>
            <Link
              to="/app/agendamentos"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-border bg-card px-3 text-sm font-semibold transition-colors hover:border-primary/40 hover:text-primary"
            >
              <Calendar className="h-4 w-4 shrink-0" /> Minha agenda
            </Link>
            <a
              href={`/p/${pro.slug}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-border bg-card px-3 text-sm font-semibold transition-colors hover:border-primary/40 hover:text-primary"
            >
              <ExternalLink className="h-4 w-4 shrink-0" /> Minha página
            </a>
            <Link
              to="/app/configuracoes"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-border bg-card px-3 text-sm font-semibold transition-colors hover:border-primary/40 hover:text-primary"
            >
              <Settings className="h-4 w-4 shrink-0" /> Configurar página
            </Link>
          </div>

          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                onClick={() => setMonthOffset((p) => p - 1)}
                className="grid min-h-[44px] min-w-[44px] place-items-center rounded-lg border border-border hover:bg-muted"
                aria-label="Mês anterior"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="text-lg font-bold capitalize">{monthLabel}</span>
              <button
                onClick={() => setMonthOffset((p) => p + 1)}
                className="grid min-h-[44px] min-w-[44px] place-items-center rounded-lg border border-border hover:bg-muted"
                aria-label="Próximo mês"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
              {monthOffset !== 0 && (
                <button
                  onClick={() => setMonthOffset(0)}
                  className="ml-2 min-h-[44px] px-2 text-xs text-accent hover:underline"
                >
                  Voltar ao mês atual
                </button>
              )}
            </div>
          </div>

          {isError && (
            <div role="alert" className="card-elevated mb-4 p-4 text-sm text-destructive">
              Não foi possível carregar os dados do painel. Tente novamente.
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            {!stats || isError ? (
              Array.from({ length: 4 }).map((_, i) => (
                <div
                  key={i}
                  className="card-elevated p-5"
                  role="status"
                  aria-label="Carregando indicadores"
                >
                  <div className="skeleton h-4 w-20" />
                  <div className="skeleton mt-3 h-9 w-28" />
                  <div className="skeleton mt-3 h-3 w-24" />
                </div>
              ))
            ) : (
              <>
                <StatBlock
                  icon={Calendar}
                  label="Atendimentos hoje"
                  value={String(stats.today.length)}
                  hint="agendados para hoje"
                />
                <StatBlock
                  icon={Wallet}
                  label="Recebido hoje"
                  value={formatBRL(stats.todayRevenue)}
                  hint="previsto nos atendimentos de hoje"
                />
                <StatBlock
                  icon={TrendingUp}
                  label="Acumulado 7 dias"
                  value={formatBRL(stats.last7Revenue)}
                  hint="últimos 7 dias"
                />
                <StatBlock
                  icon={DollarSign}
                  label="Total do mês"
                  value={formatBRL(stats.totalRevenue)}
                  hint="agendado + concluído"
                  trend={pct(stats.totalRevenue, stats.prevRevenue)}
                />
              </>
            )}
          </div>

          {!isError && stats && (
            <div className="card-elevated mt-5 p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="text-base font-black tracking-tight text-foreground sm:text-lg">
                    Acompanhe a evolução do seu faturamento
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Últimos {chartRange === "7" ? "7" : "30"} dias
                  </p>
                </div>
                <Tabs value={chartRange} onValueChange={(v) => setChartRange(v as "7" | "30")}>
                  <TabsList className="h-9">
                    <TabsTrigger value="7" className="text-xs">
                      7 dias
                    </TabsTrigger>
                    <TabsTrigger value="30" className="text-xs">
                      30 dias
                    </TabsTrigger>
                  </TabsList>
                </Tabs>
              </div>
              {chartData.every((d) => d.receita === 0) ? (
                <div className="py-10 text-center">
                  <p className="text-sm font-semibold text-muted-foreground">
                    Nenhum faturamento registrado
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Complete alguns agendamentos para ver a evolução.
                  </p>
                </div>
              ) : (
                <div className="mt-4 h-56 w-full">
                  <EarningsChart data={chartData} />
                </div>
              )}
              <div className="mt-4 grid grid-cols-2 gap-3 border-t border-border pt-3">
                <div>
                  <p className="text-xs text-muted-foreground">Projeção do mês</p>
                  <p className="text-lg font-black tabular-nums">{formatBRL(stats.projection)}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Ticket médio</p>
                  <p className="text-lg font-black tabular-nums">{formatBRL(stats.avgTicket)}</p>
                </div>
              </div>
            </div>
          )}

          {!isError && (
            <Tabs defaultValue="hoje" className="mt-5">
              <TabsList className="w-full justify-start overflow-x-auto">
                <TabsTrigger value="hoje">Hoje</TabsTrigger>
                <TabsTrigger value="proximos">Próximos</TabsTrigger>
                <TabsTrigger value="servicos">Serviços</TabsTrigger>
                <TabsTrigger value="status">Status</TabsTrigger>
              </TabsList>

              <TabsContent value="hoje" className="mt-3">
                <div className="card-elevated p-4 sm:p-5">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <h2 className="text-base font-black tracking-tight sm:text-lg">
                      Agendamentos de hoje
                    </h2>
                    <Link
                      to="/app/agendamentos"
                      className="text-xs font-semibold text-accent hover:underline"
                    >
                      Abrir minha agenda
                    </Link>
                  </div>
                  {(stats?.today.length ?? 0) === 0 ? (
                    <p className="py-6 text-center text-sm text-muted-foreground">
                      Nenhum agendamento hoje.
                    </p>
                  ) : (
                    <ul className="divide-y divide-border">
                      {stats!.today.map((a) => (
                        <li key={a.id} className="flex items-center justify-between gap-3 py-3">
                          <div className="min-w-0">
                            <p className="truncate font-medium">{a.client_name}</p>
                            <p className="truncate text-sm text-muted-foreground">
                              {a.service_snapshot_name}
                            </p>
                          </div>
                          <div className="shrink-0 text-right">
                            <p className="font-mono text-sm">
                              {new Date(a.starts_at).toLocaleTimeString("pt-BR", {
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </p>
                            <span className="text-[11px] font-semibold text-muted-foreground">
                              {STATUS_LABEL[a.status] ?? a.status}
                            </span>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </TabsContent>

              <TabsContent value="proximos" className="mt-3">
                <div className="card-elevated p-4 sm:p-5">
                  <h2 className="mb-2 text-base font-black tracking-tight sm:text-lg">
                    Próximos agendamentos
                  </h2>
                  {(stats?.upcoming.length ?? 0) === 0 ? (
                    <p className="py-6 text-center text-sm text-muted-foreground">
                      Nada agendado ainda.
                    </p>
                  ) : (
                    <ul className="divide-y divide-border">
                      {stats!.upcoming.map((a) => (
                        <li key={a.id} className="flex items-center justify-between gap-3 py-3">
                          <div className="min-w-0">
                            <p className="truncate font-medium">{a.client_name}</p>
                            <p className="truncate text-sm text-muted-foreground">
                              {a.service_snapshot_name}
                            </p>
                          </div>
                          <span className="shrink-0 text-sm">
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
                </div>
              </TabsContent>

              <TabsContent value="servicos" className="mt-3">
                <div className="card-elevated p-4 sm:p-5">
                  <h2 className="mb-4 text-base font-black tracking-tight sm:text-lg">
                    Receita por serviço
                  </h2>
                  {stats?.serviceData.length ? (
                    <ServiceBars data={stats.serviceData} />
                  ) : (
                    <p className="py-6 text-center text-sm text-muted-foreground">
                      Nenhum dado no período.
                    </p>
                  )}
                </div>
              </TabsContent>

              <TabsContent value="status" className="mt-3">
                <div className="card-elevated p-4 sm:p-5">
                  <h2 className="mb-4 text-base font-black tracking-tight sm:text-lg">
                    Status dos agendamentos
                  </h2>
                  {stats?.statusData.length ? (
                    <StatusBars data={stats.statusData} />
                  ) : (
                    <p className="py-6 text-center text-sm text-muted-foreground">
                      Nenhum dado no período.
                    </p>
                  )}
                </div>
              </TabsContent>
            </Tabs>
          )}

          {!isError && stats && (stats.prevRevenue > 0 || stats.prevCount > 0) && (
            <div className="card-elevated mt-5 p-4 sm:p-5">
              <h2 className="mb-4 text-base font-black tracking-tight sm:text-lg">
                Comparação com mês anterior
              </h2>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <p className="text-xs text-muted-foreground">Receita</p>
                  <p className="mt-1 text-xl font-black">{formatBRL(stats.totalRevenue)}</p>
                  <ComparisonBadge current={stats.totalRevenue} previous={stats.prevRevenue} />
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Atendimentos</p>
                  <p className="mt-1 text-xl font-black">{stats.monthCount}</p>
                  <ComparisonBadge current={stats.monthCount} previous={stats.prevCount} />
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </AppShell>
  );
}

function StatBlock({
  icon: Icon,
  label,
  value,
  hint,
  trend,
}: {
  icon: typeof Calendar;
  label: string;
  value: string;
  hint?: string;
  trend?: number | null;
}) {
  return (
    <div className="card-elevated p-4 sm:p-5">
      <div className="flex items-start justify-between gap-2">
        <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground sm:text-xs">
          {label}
        </p>
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-primary/20 bg-primary/10 text-primary">
          <Icon className="h-4 w-4" />
        </span>
      </div>
      <p className="mt-2 truncate text-xl font-black tracking-tight tabular-nums sm:text-2xl">
        {value}
      </p>
      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
        {hint && <p className="text-[11px] text-muted-foreground sm:text-xs">{hint}</p>}
        {trend != null && <TrendBadge value={trend} />}
      </div>
    </div>
  );
}

function TrendBadge({ value }: { value: number }) {
  const isUp = value >= 0;
  const Icon = isUp ? ArrowUpRight : ArrowDownRight;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 text-[11px] font-bold sm:text-xs",
        isUp ? "text-[var(--success)]" : "text-destructive",
      )}
    >
      <Icon className="h-3 w-3" />
      {Math.abs(value).toFixed(1)}%
    </span>
  );
}

function ComparisonBadge({ current, previous }: { current: number; previous: number }) {
  if (previous === 0) return null;
  const pct = ((current - previous) / previous) * 100;
  const isUp = pct >= 0;
  return (
    <span
      className={cn(
        "mt-1 inline-flex items-center gap-0.5 text-xs font-semibold",
        isUp ? "text-[var(--success)]" : "text-destructive",
      )}
    >
      {isUp ? "+" : ""}
      {pct.toFixed(1)}%
      <Percent className="h-3 w-3" />
    </span>
  );
}

function EarningsChart({ data }: { data: { label: string; receita: number }[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={data}>
        <defs>
          <linearGradient id="earningsGradient" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="var(--accent)" stopOpacity={0.3} />
            <stop offset="95%" stopColor="var(--accent)" stopOpacity={0} />
          </linearGradient>
        </defs>
        <XAxis
          dataKey="label"
          axisLine={false}
          tickLine={false}
          tick={{ fill: "var(--muted-foreground)", fontSize: 12, fontWeight: 600 }}
          dy={10}
          minTickGap={16}
        />
        <YAxis
          axisLine={false}
          tickLine={false}
          tick={{ fill: "var(--muted-foreground)", fontSize: 12, fontWeight: 600 }}
          tickFormatter={(value: number) => `R$ ${value}`}
          width={70}
        />
        <Tooltip
          contentStyle={{
            backgroundColor: "#0A0A0A",
            border: "1px solid rgba(255,255,255,0.1)",
            borderRadius: "16px",
            boxShadow: "0 10px 30px rgba(0,0,0,0.5)",
            backdropFilter: "blur(10px)",
          }}
          itemStyle={{ color: "#fff", fontWeight: 900 }}
          labelStyle={{ color: "#6B7280", fontWeight: 600, marginBottom: "4px" }}
          formatter={(value) => [formatBRL(Number(value)), "Faturamento"]}
          labelFormatter={(label) => `Dia: ${String(label)}`}
        />
        <Line
          type="monotone"
          dataKey="receita"
          stroke="var(--accent)"
          strokeWidth={3}
          dot={{ fill: "var(--accent)", strokeWidth: 2, r: 3, stroke: "var(--background)" }}
          activeDot={{ r: 5, strokeWidth: 0 }}
        />
      </LineChart>
    </ResponsiveContainer>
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
              <span className="shrink-0 font-semibold tabular-nums">{formatBRL(s.receita)}</span>
            </div>
            <div className="flex items-center gap-2">
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full"
                  style={{ width: `${pct}%`, backgroundColor: COLORS[i % COLORS.length] }}
                />
              </div>
              <span className="w-9 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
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
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: s.color }}
                />
                {s.name}
              </span>
              <span className="shrink-0 font-semibold tabular-nums">{s.value}</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full"
                style={{ width: `${pct}%`, backgroundColor: s.color }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}
