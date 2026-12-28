import { privatePageMetadata } from "@/lib/page-metadata";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { AppShell } from "@/components/app-shell";
import { useMyProfessional } from "@/hooks/use-my-professional";
import { supabase } from "@/integrations/supabase/client";
import { db } from "@/lib/db-tables";
import {
  formatBRL,
  formatLongDate,
  formatTime,
  hourInTimeZone,
  zonedDateKey,
  zonedDayBounds,
  zonedMonthBounds,
  zonedTodayKey,
} from "@/lib/booking";
import {
  Calendar,
  CalendarClock,
  Banknote,
  TrendingUp,
  Users,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Inbox,
  AlertTriangle,
  Plus,
  ExternalLink,
  MoreHorizontal,
} from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { OnboardingCard } from "@/components/onboarding-card";
import { useAuth } from "@/hooks/use-auth";
import { fetchIsPlatformAdmin } from "@/lib/platform-admin-api";
import { useIsMobile } from "@/hooks/use-mobile";
import { ParaResolver } from "@/components/loja-simples";

export const Route = createFileRoute("/app/")({
  head: () =>
    privatePageMetadata(
      "Início — Zodyn",
      "Acompanhe a agenda, os atendimentos e os indicadores do seu estabelecimento na Zodyn.",
    ),
  component: Dashboard,
});

function Dashboard() {
  const { data: pro, isLoading } = useMyProfessional();
  const { user } = useAuth();
  const router = useRouter();
  // Admin da plataforma sem negócio: em vez do card de onboarding, /admin.
  // Mesma queryKey do AppShell (cache compartilhado, 5 min). Erro na
  // checagem = false = comportamento atual.
  const { data: isPlatformAdmin, isPending: adminCheckPending } = useQuery({
    queryKey: ["is-platform-admin", user?.id],
    queryFn: fetchIsPlatformAdmin,
    enabled: !!user && !isLoading && !pro,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
  useEffect(() => {
    if (!isLoading && !pro && isPlatformAdmin) {
      router.navigate({ to: "/admin" });
    }
  }, [isLoading, pro, isPlatformAdmin, router]);
  const timeZone = pro?.timezone ?? null;
  const [monthOffset, setMonthOffset] = useState(0);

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
  const { start: yesterdayStart, end: yesterdayEnd } = useMemo(() => {
    const [year, month, day] = todayKey.split("-").map(Number);
    const prev = new Date(Date.UTC(year, month - 1, day - 1));
    return zonedDayBounds(
      prev.getUTCFullYear(),
      prev.getUTCMonth() + 1,
      prev.getUTCDate(),
      timeZone,
    );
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

      const [currentR, previousR, todayR, upcomingR, yesterdayR, newClientsR, prevNewClientsR] =
        await Promise.all([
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
              "id, starts_at, ends_at, client_name, service_snapshot_name, service_snapshot_price_cents, status",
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
            .select("id, status")
            .eq("professional_id", proId)
            .gte("starts_at", yesterdayStart.toISOString())
            .lt("starts_at", yesterdayEnd.toISOString()),
          supabase
            .from(db.clientes)
            .select("id, created_at")
            .eq("professional_id", proId)
            .gte("created_at", monthStart.toISOString())
            .lt("created_at", monthEnd.toISOString()),
          supabase
            .from(db.clientes)
            .select("id, created_at")
            .eq("professional_id", proId)
            .gte("created_at", prevMonthStart.toISOString())
            .lt("created_at", prevMonthEnd.toISOString()),
        ]);

      // Um erro de rede/RLS não pode ser exibido como "zero agendamentos".
      for (const r of [currentR, previousR, todayR, upcomingR, yesterdayR]) {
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
      const prevDailyRevenue: Record<string, number> = {};
      activePrevious.forEach((a) => {
        const day = zonedDateKey(new Date(a.starts_at), timeZone).slice(8);
        prevDailyRevenue[day] = (prevDailyRevenue[day] ?? 0) + a.service_snapshot_price_cents;
      });
      const dailyData = Array.from({ length: daysInMonth }, (_, i) => {
        const key = `${currentMonth.year}-${pad(currentMonth.month)}-${pad(i + 1)}`;
        return {
          day: i + 1,
          receita: dailyRevenue[key] ?? 0,
          anterior: prevDailyRevenue[pad(i + 1)] ?? 0,
        };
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
      // Hoje sem cancelados: KPI, contagens e previsto do dia usam só os
      // agendamentos ativos (a lista continua mostrando o cancelado).
      const todayActive = (todayR.data ?? []).filter((a) => a.status !== "cancelled");
      const todayExpected = todayActive.reduce((sum, a) => sum + a.service_snapshot_price_cents, 0);
      // Horários de pico do mês: agendamentos ativos por hora no fuso da loja.
      const byHour = new Map<number, number>();
      for (const a of activeCurrent) {
        const h = hourInTimeZone(new Date(a.starts_at), timeZone);
        byHour.set(h, (byHour.get(h) ?? 0) + 1);
      }
      const peakHours =
        byHour.size === 0
          ? []
          : Array.from(
              { length: Math.max(...byHour.keys()) - Math.min(...byHour.keys()) + 1 },
              (_, i) => {
                const hour = Math.min(...byHour.keys()) + i;
                return { hour, count: byHour.get(hour) ?? 0 };
              },
            );
      const prevCompletedRevenue = allPrevious
        .filter((a) => a.status === "completed")
        .reduce((sum, a) => sum + a.service_snapshot_price_cents, 0);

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
        yesterdayCount: (yesterdayR.data ?? []).filter((a) => a.status !== "cancelled").length,
        newClients: newClientsR.error ? null : (newClientsR.data?.length ?? 0),
        prevNewClients: prevNewClientsR.error ? null : (prevNewClientsR.data?.length ?? 0),
        todayActiveCount: todayActive.length,
        todayExpected,
        peakHours,
        prevCompletedRevenue,
      };
    },
  });

  // pt-BR curto: "Dez. de 2026" (não "dezembro de 2026" quebrando o
  // seletor). Só a primeira letra maiúscula — `capitalize` no CSS
  // gerava "Dez. De 2026".
  const monthLabelRaw = new Date(currentMonth.year, currentMonth.month - 1, 1).toLocaleDateString(
    "pt-BR",
    { month: "short", year: "numeric" },
  );
  const monthLabel = monthLabelRaw.charAt(0).toUpperCase() + monthLabelRaw.slice(1);
  const formatPct = (value: number, digits = 1) =>
    `${value.toLocaleString("pt-BR", {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    })}%`;

  const pct = (current: number, previous: number) => {
    if (!previous) return null;
    return ((current - previous) / previous) * 100;
  };

  const todayDay = monthOffset === 0 ? Number(todayKey.split("-")[2]) : null;
  // Referência: "terça-feira, 21 de maio" — sem ano.
  const todayLabel = (() => {
    try {
      // Mês curto pt-BR já termina em ponto ("26 de dez."); sem tirar,
      // a frase do subtítulo fechava com ponto duplo ("dez..").
      return new Intl.DateTimeFormat("pt-BR", {
        weekday: "long",
        day: "numeric",
        month: "short",
        ...(timeZone ? { timeZone } : {}),
      })
        .format(new Date())
        .replace(/\.$/, "");
    } catch {
      return formatLongDate(new Date(), timeZone).replace(/\.$/, "");
    }
  })();
  const hour = hourInTimeZone(new Date(), timeZone);
  const greeting = hour < 12 ? "Bom dia" : hour < 18 ? "Boa tarde" : "Boa noite";
  const businessName = pro?.business_name?.trim();
  const isMobile = useIsMobile();
  const [monthOpen, setMonthOpen] = useState<boolean | null>(null);
  const prevMonthName = new Date(currentMonth.year, currentMonth.month - 2, 1).toLocaleDateString(
    "pt-BR",
    { month: "short" },
  );

  const kpiCards = (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:gap-5" aria-label="Resumo">
      {[
        {
          icon: Calendar,
          label: "Agendamentos hoje",
          value: stats ? String(stats.todayActiveCount) : "—",
          delta:
            stats && stats.todayActiveCount !== stats.yesterdayCount
              ? stats.todayActiveCount > stats.yesterdayCount
                ? `+${stats.todayActiveCount - stats.yesterdayCount} a mais que ontem`
                : `${stats.yesterdayCount - stats.todayActiveCount} a menos que ontem`
              : "Mesmo número de ontem",
          deltaPill: true,
          tone: "bg-medal/10 text-medal",
        },
        {
          icon: Banknote,
          label: "Recebido no mês",
          value: stats ? formatBRL(stats.revenueCompleted) : "—",
          delta:
            stats && pct(stats.revenueCompleted, stats.prevCompletedRevenue) !== null
              ? `${pct(stats.revenueCompleted, stats.prevCompletedRevenue)! >= 0 ? "↑ +" : "↓ −"}${formatPct(Math.abs(pct(stats.revenueCompleted, stats.prevCompletedRevenue)!))} em relação a ${prevMonthName}`
              : "Atendimentos concluídos no mês",
          deltaPill: false,
          tone: "bg-success/15 text-success",
        },
        {
          icon: Users,
          label: "Novos clientes",
          value: stats?.newClients === null || !stats ? "—" : String(stats.newClients),
          delta:
            stats && stats.newClients !== null && stats.prevNewClients !== null
              ? stats.newClients === stats.prevNewClients
                ? `Mesmo número de ${prevMonthName}`
                : `${stats.newClients > stats.prevNewClients ? "↑" : "↓"} ${Math.abs(stats.newClients - stats.prevNewClients)} em relação a ${prevMonthName}`
              : "Clientes novos este mês",
          deltaPill: false,
          tone: "bg-medal/10 text-medal",
        },
      ].map((k, kpiIndex) => (
        <section
          key={k.label}
          className={`panel-card min-w-0 p-4 lg:p-6 ${kpiIndex === 2 ? "col-span-2 sm:col-span-1" : ""}`}
          aria-label={k.label}
        >
          <span
            aria-hidden
            className={`grid h-10 w-10 place-items-center rounded-full lg:h-12 lg:w-12 ${k.tone}`}
          >
            <k.icon className="h-5 w-5 lg:h-[22px] lg:w-[22px]" strokeWidth={2} />
          </span>
          <p className="mt-3 text-sm text-muted-foreground lg:mt-4 lg:text-[15px]">{k.label}</p>
          <div
            className={
              k.deltaPill
                ? "mt-1 flex flex-wrap items-end justify-between gap-x-3 gap-y-2 lg:gap-x-4"
                : "mt-1"
            }
          >
            <p className="text-[26px] font-bold leading-none tracking-tight tabular-nums lg:text-[34px]">
              {k.value}
            </p>
            <p
              className={`${k.deltaPill ? "inline-flex" : "mt-1.5 flex"} items-center gap-1 text-[13px] font-medium ${
                k.deltaPill ? "rounded-lg px-2 py-1 text-xs font-semibold lg:text-[13px]" : ""
              } ${
                k.delta.includes("a menos") || k.delta.startsWith("↓")
                  ? k.deltaPill
                    ? "bg-destructive/10 text-destructive"
                    : "text-destructive"
                  : k.delta.startsWith("+") || k.delta.startsWith("↑")
                    ? k.deltaPill
                      ? "bg-success/10 text-success"
                      : "text-success"
                    : k.deltaPill
                      ? "bg-muted text-muted-foreground"
                      : "text-muted-foreground"
              }`}
            >
              {(k.delta.startsWith("+") || k.delta.startsWith("↑")) && (
                <TrendingUp className="h-3.5 w-3.5" />
              )}{" "}
              {k.delta}
            </p>
          </div>
        </section>
      ))}
    </div>
  );

  return (
    <AppShell
      title={businessName ? `${isMobile ? "Olá" : greeting}, ${businessName}` : "Início"}
      description={
        isMobile ? "Veja o resumo do seu dia." : `Aqui está o resumo do seu dia, ${todayLabel}.`
      }
      descriptionAside={
        pro ? (
          pro.slug ? (
            <a
              href={`/p/${pro.slug}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-success/10 px-3 text-[13px] font-semibold text-success transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:hidden"
            >
              <span aria-hidden className="h-2 w-2 rounded-full bg-success" />
              Sua página está no ar
            </a>
          ) : (
            <Link
              to="/app/configuracoes"
              search={{ tab: "loja" } as never}
              className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-warning/10 px-3 text-[13px] font-semibold text-warning focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:hidden"
            >
              Configure sua página
            </Link>
          )
        ) : undefined
      }
      actions={
        pro ? (
          <span className="hidden items-center gap-3 lg:inline-flex">
            {pro.slug && (
              <a
                href={`/p/${pro.slug}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[44px] items-center gap-2 panel-btn border border-border bg-card px-5 text-[15px] font-semibold text-medal transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ExternalLink className="h-4 w-4" /> Ver minha página
              </a>
            )}
            <Link
              to="/app/agendamentos"
              search={{ novo: true }}
              className="inline-flex min-h-[44px] items-center gap-2 panel-btn bg-medal px-5 text-[15px] font-semibold text-medal-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Plus className="h-4 w-4" /> Novo agendamento
            </Link>
          </span>
        ) : undefined
      }
    >
      {isLoading || (!pro && adminCheckPending) ? (
        <div className="space-y-3 lg:space-y-4" role="status" aria-label="Carregando painel">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 lg:gap-5">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="stat-card min-w-0 rounded-3xl p-4 sm:p-5">
                <div className="skeleton h-4 w-16 sm:w-20" />
                <div className="skeleton mt-2 h-7 w-20 sm:mt-3 sm:h-9 sm:w-28" />
                <div className="skeleton mt-2 h-3 w-20 sm:mt-3 sm:w-24" />
              </div>
            ))}
          </div>
          <div className="grid gap-3 lg:grid-cols-3 lg:gap-4">
            <div className="stat-card min-w-0 rounded-3xl p-4 sm:p-5 lg:col-span-2">
              <div className="skeleton h-5 w-36" />
              <div className="skeleton mt-3 h-32 w-full sm:mt-4 sm:h-40" />
            </div>
            <div className="stat-card min-w-0 rounded-3xl p-4 sm:p-5">
              <div className="skeleton h-5 w-40 sm:w-44" />
              <div className="skeleton mt-4 h-12 w-full" />
              <div className="skeleton mt-3 h-12 w-full" />
              <div className="skeleton mt-3 h-12 w-full" />
            </div>
          </div>
        </div>
      ) : !pro ? (
        <OnboardingCard />
      ) : (
        <>
          {/* Início simples: página no ar, hoje, novo agendamento e
              o que falta resolver — antes dos números e gráficos. */}
          <div className="mb-5 hidden lg:block">{kpiCards}</div>
          {/* Novo acessível no topo (sticky sob o header), não só no fim. */}
          <div className="sticky top-[76px] z-30 mb-4 lg:hidden">
            <Link
              to="/app/agendamentos"
              search={{ novo: true }}
              className="panel-btn flex min-h-[56px] w-full items-center justify-center gap-2.5 bg-medal px-6 text-[17px] font-semibold text-medal-foreground shadow-[var(--shadow-card)] transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Plus className="h-5 w-5" /> Novo agendamento
            </Link>
          </div>
          <div className="mb-4 grid items-start gap-3.5 lg:mb-6 lg:grid-cols-3 lg:gap-5">
            <div className="min-w-0 lg:col-span-2">
              <section className="panel-card min-w-0 p-5 lg:p-6" aria-label="Agendamentos de hoje">
                <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 lg:gap-x-6">
                  <div className="min-w-0">
                    <h2 className="text-[24px] font-bold tracking-tight text-foreground lg:text-[20px]">
                      <span className="lg:hidden">Hoje</span>
                      <span className="hidden lg:inline">Agendamentos de hoje</span>
                    </h2>
                    <p className="mt-0.5 text-sm text-muted-foreground">
                      <span className="lg:hidden">{todayLabel}</span>
                      <span className="hidden normal-case lg:inline">
                        {stats
                          ? `${stats.todayActiveCount} ${stats.todayActiveCount === 1 ? "horário" : "horários"} • ${stats.today.filter((a) => a.status === "confirmed").length} confirmados • ${formatBRL(stats.todayExpected)} previstos`
                          : todayLabel}
                      </span>
                    </p>
                  </div>
                  {stats && (
                    <>
                      <span
                        className={`rounded-lg px-3 py-1.5 text-[13px] font-semibold lg:hidden ${
                          stats.todayActiveCount === 0
                            ? "bg-muted text-muted-foreground"
                            : "bg-medal/10 text-medal"
                        }`}
                      >
                        {stats.todayActiveCount}{" "}
                        {stats.todayActiveCount === 1 ? "agendamento" : "agendamentos"}
                      </span>
                      <Link
                        to="/app/agendamentos"
                        className="hidden min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap text-[15px] font-semibold text-medal hover:underline lg:inline-flex"
                      >
                        Ver agenda completa <span aria-hidden>→</span>
                      </Link>
                    </>
                  )}
                </div>
                {!stats ? (
                  <div className="mt-4 space-y-2" role="status" aria-label="Carregando hoje">
                    <div className="skeleton h-14 !rounded-2xl" />
                    <div className="skeleton h-14 !rounded-2xl" />
                  </div>
                ) : stats.today.length === 0 ? (
                  <EmptyState
                    icon={Calendar}
                    title="Nenhum agendamento hoje"
                    description="A agenda de hoje está livre."
                    className="border-border bg-muted/30 py-5 sm:py-8 [&>span]:bg-card [&>span]:text-muted-foreground"
                  />
                ) : (
                  <ul className="mt-3 divide-y divide-border">
                    {stats.today.map((a, idx) => {
                      const duration = a.ends_at
                        ? Math.max(
                            0,
                            Math.round(
                              (new Date(a.ends_at).getTime() - new Date(a.starts_at).getTime()) /
                                60000,
                            ),
                          )
                        : null;
                      // Mobile: avatar rosa claro. Desktop: sólido colorido.
                      const avatarTones = [
                        "lg:bg-medal lg:text-medal-foreground",
                        "lg:bg-warning/30 lg:text-foreground",
                        "lg:bg-muted lg:text-foreground",
                        "lg:bg-success/25 lg:text-foreground",
                        "lg:bg-secondary lg:text-medal",
                      ];
                      const status =
                        a.status === "confirmed"
                          ? { label: "Confirmado", cls: "bg-success/12 text-success" }
                          : a.status === "completed"
                            ? { label: "Concluído", cls: "bg-success/12 text-success" }
                            : a.status === "cancelled"
                              ? { label: "Cancelado", cls: "bg-destructive/10 text-destructive" }
                              : {
                                  label: "Aguardando confirmação",
                                  cls: "bg-warning/20 text-warning",
                                };
                      return (
                        <li key={a.id}>
                          <Link
                            to="/app/agendamentos"
                            className={`flex min-h-[76px] min-w-0 items-center gap-3.5 rounded-xl px-0 py-3 transition-colors duration-150 hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:gap-4 lg:px-3 ${
                              idx === 0 ? "lg:border-l-4 lg:border-l-medal lg:bg-medal/[0.06]" : ""
                            }`}
                          >
                            <span className="w-[52px] shrink-0 lg:w-[62px]">
                              <span className="block text-[17px] font-bold tabular-nums text-medal lg:text-[15px] lg:font-semibold lg:text-foreground">
                                {formatTime(new Date(a.starts_at), timeZone)}
                              </span>
                              {duration !== null && (
                                <span className="block text-[13px] leading-tight text-muted-foreground lg:hidden">
                                  {duration >= 60
                                    ? `${Math.floor(duration / 60)}h${duration % 60 ? String(duration % 60).padStart(2, "0") : ""}`
                                    : `${duration} min`}
                                </span>
                              )}
                            </span>
                            <span
                              aria-hidden
                              className={`grid h-11 w-11 shrink-0 place-items-center rounded-full bg-medal/10 text-sm font-bold text-medal lg:h-12 lg:w-12 ${avatarTones[idx % avatarTones.length]}`}
                            >
                              {a.client_name
                                .trim()
                                .split(/\s+/)
                                .slice(0, 2)
                                .map((w) => w.charAt(0))
                                .join("")
                                .toUpperCase() || "?"}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[16px] font-semibold">
                                {a.client_name}
                              </span>
                              <span className="block truncate text-sm text-muted-foreground">
                                {a.service_snapshot_name}
                                {duration !== null && (
                                  <span className="hidden lg:inline">
                                    {" "}
                                    •{" "}
                                    {duration >= 60
                                      ? `${Math.floor(duration / 60)}h${duration % 60 ? String(duration % 60).padStart(2, "0") : ""}`
                                      : `${duration} min`}
                                  </span>
                                )}
                              </span>
                            </span>
                            <span className="hidden shrink-0 items-center gap-3 lg:flex">
                              <span className="text-[15px] font-semibold tabular-nums lg:text-[16px]">
                                {formatBRL(a.service_snapshot_price_cents)}
                              </span>
                              <span
                                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold lg:px-3 lg:py-1.5 lg:text-[13px] ${status.cls}`}
                              >
                                <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-current" />
                                {status.label}
                              </span>
                              <MoreHorizontal
                                aria-hidden
                                className="h-5 w-5 shrink-0 text-muted-foreground"
                              />
                            </span>
                            <ChevronRight
                              aria-hidden
                              className="h-5 w-5 shrink-0 text-muted-foreground lg:hidden"
                            />
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                )}
                <Link
                  to="/app/agendamentos"
                  className="mt-2 flex min-h-[52px] items-center justify-center gap-1.5 border-t border-border text-[16px] font-semibold text-medal transition-colors hover:bg-medal/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:hidden"
                >
                  Ver agenda completa <span aria-hidden>→</span>
                </Link>
              </section>
            </div>
            <ParaResolver />
          </div>

          {/* Paridade: os KPIs (hoje vs ontem, recebido no mês,
              novos clientes) só apareciam no desktop. No mobile
              entram depois de Hoje/Para resolver, sem empurrar o
              Novo agendamento para baixo da dobra. */}
          <div className="mb-4 lg:hidden">{kpiCards}</div>

          <details
            className="group/month"
            open={monthOpen ?? !isMobile}
            onToggle={(event) => setMonthOpen(event.currentTarget.open)}
          >
            <summary className="panel-btn mb-4 flex min-h-[52px] cursor-pointer list-none items-center justify-between border border-border bg-card px-5 font-semibold shadow-[var(--shadow-card)] [&::-webkit-details-marker]:hidden">
              Números do mês
              <ChevronRight className="h-5 w-5 transition-transform group-open/month:rotate-90" />
            </summary>
            {/* Seletor de mês em pílula + atualizar */}
            <div className="mb-3 flex items-center justify-between gap-2 lg:mb-5 lg:gap-3">
              <div className="flex min-w-0 flex-1 items-center gap-0.5 rounded-full border border-border bg-card p-1 shadow-[var(--shadow-card)] sm:flex-none sm:gap-1">
                <button
                  onClick={() => setMonthOffset((p) => p - 1)}
                  className="grid min-h-[40px] min-w-[40px] place-items-center rounded-full transition-colors duration-150 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  aria-label="Mês anterior"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <span className="min-w-0 flex-1 truncate text-center text-sm font-semibold normal-case sm:min-w-36 sm:flex-none sm:text-base">
                  {monthLabel}
                </span>
                <button
                  onClick={() => setMonthOffset((p) => p + 1)}
                  className="grid min-h-[40px] min-w-[40px] place-items-center rounded-full transition-colors duration-150 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  aria-label="Próximo mês"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
                {monthOffset !== 0 && (
                  <button
                    onClick={() => setMonthOffset(0)}
                    className="min-h-[40px] rounded-full px-3 text-xs font-semibold text-accent transition-colors duration-150 hover:bg-accent/10"
                  >
                    Mês atual
                  </button>
                )}
              </div>
              <button
                onClick={() => void refetch()}
                disabled={isFetching}
                aria-busy={isFetching || undefined}
                title="Atualizar dados"
                className={`grid min-h-[44px] min-w-[44px] shrink-0 place-items-center panel-btn border bg-card shadow-[var(--shadow-card)] transition-colors duration-150 ${
                  isFetching
                    ? "border-border text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50"
                    : "border-border text-muted-foreground hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
                }`}
              >
                <RefreshCw className={`h-4 w-4 ${isFetching ? "animate-spin" : ""}`} />
              </button>
            </div>

            {isError && (
              <EmptyState
                variant="error"
                icon={AlertTriangle}
                title="Não foi possível carregar o painel"
                description="Os dados não vieram do servidor. Isso não significa agenda vazia."
                className="mb-3 rounded-3xl lg:mb-4"
                action={
                  <button
                    onClick={() => void refetch()}
                    className="min-h-[44px] panel-btn bg-primary px-4 text-sm font-semibold text-primary-foreground transition-opacity duration-150 hover:opacity-90"
                  >
                    Tentar novamente
                  </button>
                }
              />
            )}

            {!isError && stats && (
              <>
                {/* Mini-KPIs do mês: valores já calculados acima, sem nova consulta. */}
                <div
                  className="mb-3 grid grid-cols-3 gap-2.5 lg:mb-4 lg:gap-4"
                  aria-label="Mini indicadores do mês"
                >
                  {[
                    {
                      label: "Ticket médio",
                      value: formatBRL(stats.avgTicket),
                      sub: `${stats.monthCount} ${stats.monthCount === 1 ? "atendimento" : "atendimentos"}`,
                    },
                    {
                      label: "Cancelamentos",
                      value: String(stats.cancelledCount),
                      sub:
                        stats.monthCount + stats.cancelledCount > 0
                          ? `${formatPct((stats.cancelledCount / (stats.monthCount + stats.cancelledCount)) * 100, 0)} do total`
                          : "nenhum no mês",
                    },
                    {
                      label: "A receber",
                      value: formatBRL(stats.revenueConfirmed),
                      sub: "confirmados no mês",
                    },
                  ].map((mini) => (
                    <section
                      key={mini.label}
                      className="stat-card min-w-0 rounded-3xl p-3.5 sm:p-5"
                      aria-label={mini.label}
                    >
                      <p className="truncate text-[11px] font-medium text-muted-foreground sm:text-sm">
                        {mini.label}
                      </p>
                      <p className="mt-1 truncate text-[17px] font-bold tabular-nums sm:text-2xl">
                        {mini.value}
                      </p>
                      <p className="mt-0.5 truncate text-[11px] text-muted-foreground sm:text-xs">
                        {mini.sub}
                      </p>
                    </section>
                  ))}
                </div>
                {/* Bento: gráfico largo + próximos agendamentos em lista */}
                <div className="mb-3 grid gap-3 lg:mb-4 lg:grid-cols-3 lg:gap-4">
                  <section
                    className="stat-card min-w-0 rounded-3xl p-4 sm:p-5 lg:col-span-2"
                    aria-label="Receita diária"
                  >
                    <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2 sm:mb-4">
                      <div className="min-w-0">
                        <h2 className="text-base font-semibold tracking-tight text-foreground">
                          Receita diária
                        </h2>
                        <p className="text-xs text-muted-foreground">
                          Área: este mês · linha tracejada: mês anterior
                        </p>
                      </div>
                      <p className="shrink-0 whitespace-nowrap text-sm font-bold tabular-nums">
                        {formatBRL(stats.totalRevenue)}
                      </p>
                    </div>
                    {stats.dailyData.every((d) => d.receita === 0) ? (
                      <EmptyState
                        icon={Inbox}
                        title="Nenhuma receita no período"
                        description="Quando houver agendamentos neste mês, a receita diária aparece aqui."
                        className="border-0 py-5 sm:py-8"
                      />
                    ) : (
                      <DailyRevenueChart data={stats.dailyData} todayDay={todayDay} />
                    )}
                  </section>

                  <section
                    className="stat-card min-w-0 rounded-3xl p-4 sm:p-5"
                    aria-label="Próximos agendamentos"
                  >
                    <div className="mb-3 flex items-center justify-between gap-3">
                      <h2 className="min-w-0 text-base font-semibold tracking-tight text-foreground">
                        Próximos agendamentos
                      </h2>
                      <Link
                        to="/app/agendamentos"
                        className="inline-flex min-h-[40px] shrink-0 items-center whitespace-nowrap rounded-full px-2 text-xs font-semibold text-accent transition-colors duration-150 hover:bg-accent/10"
                      >
                        Ver todos
                      </Link>
                    </div>
                    {stats.upcoming.length === 0 ? (
                      <EmptyState
                        icon={CalendarClock}
                        title="Nada agendado ainda"
                        description="Os próximos atendimentos confirmados aparecem aqui."
                        className="border-0 py-5 sm:py-8"
                      />
                    ) : (
                      <ul className="space-y-1">
                        {stats.upcoming.map((a) => (
                          <li
                            key={a.id}
                            className="flex items-center gap-3 rounded-2xl px-2 py-2.5 transition-colors duration-150 hover:bg-muted/60"
                          >
                            <span
                              aria-hidden
                              className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-accent/10 text-sm font-bold text-accent"
                            >
                              {a.client_name.trim().charAt(0).toUpperCase() || "?"}
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-medium">{a.client_name}</p>
                              <p className="truncate text-xs text-muted-foreground">
                                {a.service_snapshot_name}
                              </p>
                            </div>
                            <span className="ml-1 shrink-0 whitespace-nowrap rounded-full bg-muted px-2.5 py-1 text-[11px] font-semibold tabular-nums text-muted-foreground">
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
                </div>

                {/* Bento: hoje, serviços e status/comparação */}
                <div className="grid gap-3 lg:grid-cols-2 lg:gap-4">
                  <section
                    className="stat-card min-w-0 rounded-3xl p-4 sm:p-5"
                    aria-label="Receita por serviço"
                  >
                    <h2 className="mb-3 text-base font-semibold tracking-tight text-foreground sm:mb-4">
                      Receita por serviço
                    </h2>
                    {stats.serviceData.length === 0 ? (
                      <EmptyState
                        icon={Inbox}
                        title="Nenhum dado no período"
                        description="A receita por serviço aparece com os primeiros agendamentos do mês."
                        className="border-0 py-5 sm:py-8"
                      />
                    ) : (
                      <ServiceBars data={stats.serviceData} />
                    )}
                  </section>

                  <section
                    className="stat-card min-w-0 rounded-3xl p-4 sm:p-5"
                    aria-label="Status dos agendamentos"
                  >
                    <h2 className="mb-3 text-base font-semibold tracking-tight text-foreground sm:mb-4">
                      Status dos agendamentos
                    </h2>
                    {stats.statusData.length === 0 ? (
                      <EmptyState
                        icon={Inbox}
                        title="Nenhum dado no período"
                        description="Agendados, concluídos e cancelados aparecem aqui."
                        className="border-0 py-5 sm:py-8"
                      />
                    ) : (
                      <StatusBars data={stats.statusData} />
                    )}
                    {(stats.prevRevenue > 0 || stats.prevCount > 0) && (
                      <div className="mt-5 border-t border-border pt-4">
                        <p className="mb-3 text-xs font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                          Vs mês anterior
                        </p>
                        <div className="grid grid-cols-2 gap-4">
                          <div className="min-w-0">
                            <p className="text-xs text-muted-foreground">Receita</p>
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              <p className="truncate text-lg font-bold tabular-nums">
                                {formatBRL(stats.totalRevenue)}
                              </p>
                              <ComparisonBadge
                                current={stats.totalRevenue}
                                previous={stats.prevRevenue}
                              />
                            </div>
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs text-muted-foreground">Atendimentos</p>
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              <p className="truncate text-lg font-bold tabular-nums">
                                {stats.monthCount}
                              </p>
                              <ComparisonBadge
                                current={stats.monthCount}
                                previous={stats.prevCount}
                              />
                            </div>
                          </div>
                        </div>
                      </div>
                    )}
                  </section>
                </div>

                <section
                  className="stat-card mt-3 min-w-0 rounded-3xl p-4 sm:p-5 lg:mt-4"
                  aria-label="Horários de pico"
                >
                  <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2 sm:mb-4">
                    <div className="min-w-0">
                      <h2 className="text-base font-semibold tracking-tight text-foreground">
                        Horários de pico
                      </h2>
                      <p className="text-xs text-muted-foreground">
                        Agendamentos do mês por hora de início
                      </p>
                    </div>
                    {stats.peakHours.some((h) => h.count > 0) && (
                      <p className="text-sm font-bold tabular-nums">
                        Pico às{" "}
                        {
                          stats.peakHours.reduce((best, h) => (h.count > best.count ? h : best))
                            .hour
                        }
                        h
                      </p>
                    )}
                  </div>
                  {!stats.peakHours.some((h) => h.count > 0) ? (
                    <EmptyState
                      icon={CalendarClock}
                      title="Sem horários de pico ainda"
                      description="Nenhum agendamento neste mês — os horários mais procurados aparecem aqui quando houver atendimentos."
                      className="border-border bg-muted/30 py-5 sm:py-8 [&>span]:bg-card [&>span]:text-muted-foreground"
                    />
                  ) : (
                    <PeakHoursChart data={stats.peakHours} />
                  )}
                </section>
              </>
            )}
          </details>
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
      className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-1.5 py-0.5 text-xs font-semibold tabular-nums ${isUp ? "bg-success/10 text-success" : "bg-destructive/10 text-destructive"}`}
    >
      {isUp ? "+" : "−"}
      {Math.abs(pct).toLocaleString("pt-BR", {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
      })}
      %
    </span>
  );
}

function DailyRevenueChart({
  data,
  todayDay,
}: {
  data: { day: number; receita: number; anterior?: number }[];
  todayDay: number | null;
}) {
  const max = Math.max(...data.map((d) => Math.max(d.receita, d.anterior ?? 0)), 1);
  const [selected, setSelected] = useState<number | null>(null);
  const step = Math.max(1, Math.ceil(data.length / 6));
  const x = (i: number) => (data.length > 1 ? (i / (data.length - 1)) * 100 : 50);
  const y = (v: number) => 38 - (v / max) * 34;
  const line = data.map((d, i) => `${i === 0 ? "M" : "L"}${x(i)},${y(d.receita)}`).join(" ");
  const prevLine = data
    .map((d, i) => `${i === 0 ? "M" : "L"}${x(i)},${y(d.anterior ?? 0)}`)
    .join(" ");
  const active = data.find((d) => d.day === selected);
  return (
    <div className="w-full min-w-0">
      <div className="mb-1 flex h-6 items-center justify-between text-xs text-muted-foreground">
        <span>{active ? `Dia ${active.day}` : "Toque num ponto"}</span>
        {active && (
          <span className="font-bold tabular-nums text-foreground">
            {formatBRL(active.receita)}{" "}
            <span className="font-normal text-muted-foreground">
              · anterior {formatBRL(active.anterior ?? 0)}
            </span>
          </span>
        )}
      </div>
      <div className="relative h-36 w-full sm:h-48 lg:h-44">
        <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="h-full w-full" aria-hidden>
          <defs>
            <linearGradient id="revFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.35" />
              <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.02" />
            </linearGradient>
          </defs>
          {[8, 18, 28, 38].map((gy) => (
            <line
              key={gy}
              x1="0"
              x2="100"
              y1={gy}
              y2={gy}
              stroke="currentColor"
              strokeOpacity="0.08"
              strokeWidth="0.3"
              className="text-foreground"
            />
          ))}
          <path d={`${line} L100,40 L0,40 Z`} fill="url(#revFill)" />
          <path
            d={prevLine}
            fill="none"
            stroke="currentColor"
            strokeOpacity="0.35"
            strokeWidth="0.7"
            strokeDasharray="2 1.5"
            vectorEffect="non-scaling-stroke"
            className="text-muted-foreground"
          />
          <path
            d={line}
            fill="none"
            stroke="var(--accent)"
            strokeWidth="2"
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
          {todayDay !== null && todayDay <= data.length && (
            <line
              x1={x(todayDay - 1)}
              x2={x(todayDay - 1)}
              y1="2"
              y2="38"
              stroke="var(--accent)"
              strokeOpacity="0.35"
              strokeWidth="0.5"
              strokeDasharray="1.5 1.5"
            />
          )}
        </svg>
        <div className="absolute inset-0 flex">
          {data.map((d) => (
            <button
              key={d.day}
              type="button"
              aria-label={`Dia ${d.day} — ${formatBRL(d.receita)}`}
              aria-pressed={selected === d.day}
              onClick={() => setSelected(selected === d.day ? null : d.day)}
              className="relative h-full min-w-0 flex-1"
            >
              {selected === d.day && (
                <span
                  aria-hidden
                  className="absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-background bg-accent shadow"
                  style={{ left: "50%", top: `${(y(d.receita) / 40) * 100}%` }}
                />
              )}
            </button>
          ))}
        </div>
      </div>
      <div className="mt-2 flex w-full" aria-hidden>
        {data.map((d) => (
          <span
            key={d.day}
            className={`min-w-0 flex-1 text-center text-[10px] font-semibold tabular-nums ${selected === d.day ? "text-accent" : "text-muted-foreground"}`}
          >
            {(d.day - 1) % step === 0 || d.day === data.length ? d.day : ""}
          </span>
        ))}
      </div>
    </div>
  );
}

function PeakHoursChart({ data }: { data: { hour: number; count: number }[] }) {
  const max = Math.max(...data.map((d) => d.count), 1);
  const [selected, setSelected] = useState<number | null>(null);
  const active = data.find((d) => d.hour === selected);
  return (
    // Desktop: largura proporcional às horas (72px/hora, centrada) —
    // com poucas horas o gráfico não vira uma barra enorme num card
    // vazio de 1920px. Mobile segue largura total.
    <div
      className="w-full min-w-0 lg:mx-auto lg:max-w-[var(--peak-chart-max)]"
      style={{ "--peak-chart-max": `${Math.max(data.length, 1) * 72}px` } as CSSProperties}
    >
      <div className="flex h-28 w-full min-w-0 items-end gap-1 border-b border-border sm:h-36 lg:h-32 lg:gap-2">
        {data.map((d) => {
          const isPeak = d.count === max && d.count > 0;
          const isSelected = selected === d.hour;
          return (
            <button
              key={d.hour}
              type="button"
              onClick={() => setSelected(isSelected ? null : d.hour)}
              aria-label={`${d.hour}h — ${d.count} ${d.count === 1 ? "agendamento" : "agendamentos"}`}
              aria-pressed={isSelected}
              className="relative flex h-full min-h-[24px] min-w-0 flex-1 items-end"
            >
              {/* Trilho vazio neutro atrás da barra (só desktop): a
                  altura que falta lê como vazio, não como erro. */}
              <span
                aria-hidden
                className="absolute bottom-0 left-1/2 hidden h-full w-full max-w-10 -translate-x-1/2 rounded-t-md bg-muted/60 lg:block"
              />
              <span
                aria-hidden
                title={`${d.hour}h — ${d.count}`}
                className={`relative mx-auto w-full max-w-8 rounded-t-md transition-colors lg:max-w-10 ${
                  d.count === 0
                    ? "bg-muted-foreground/25"
                    : isPeak || isSelected
                      ? "bg-accent"
                      : "bg-accent/50"
                }`}
                style={{
                  height: `${d.count === 0 ? 3 : Math.max((d.count / max) * 100, 8)}%`,
                  minHeight: d.count === 0 ? 4 : undefined,
                }}
              />
            </button>
          );
        })}
      </div>
      <div className="mt-2 flex w-full min-w-0 gap-1 lg:gap-2" aria-hidden>
        {data.map((d, i) => (
          <span
            key={d.hour}
            className={`min-w-0 flex-1 text-center text-[10px] font-semibold tabular-nums leading-none sm:text-[11px] ${
              selected === d.hour ? "text-accent" : "text-muted-foreground"
            }`}
          >
            {data.length <= 12 || i % 2 === 0 || i === data.length - 1 ? `${d.hour}h` : ""}
          </span>
        ))}
      </div>
      {active && (
        <p className="mt-3 text-xs text-muted-foreground">
          {active.hour}h:{" "}
          <span className="font-bold tabular-nums text-accent">
            {active.count} {active.count === 1 ? "agendamento" : "agendamentos"}
          </span>
        </p>
      )}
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
              <span className="min-w-0 flex-1 truncate">{s.name}</span>
              <span className="font-semibold shrink-0 tabular-nums">{formatBRL(s.receita)}</span>
            </div>
            <div className="flex items-center gap-2">
              <div className="h-2.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-accent"
                  style={{ width: `${pct}%`, opacity: Math.max(0.35, 1 - i * 0.15) }}
                />
              </div>
              <span className="w-12 shrink-0 whitespace-nowrap text-right text-xs tabular-nums text-muted-foreground">
                {pct.toLocaleString("pt-BR", { maximumFractionDigits: 0 })}%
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
              <span className="inline-flex min-w-0 flex-1 items-center gap-2 truncate">
                <span
                  className="h-2.5 w-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: s.color }}
                />
                {s.name}
              </span>
              <span className="font-semibold shrink-0 tabular-nums">{s.value}</span>
            </div>
            <div className="h-2.5 overflow-hidden rounded-full bg-muted">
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
