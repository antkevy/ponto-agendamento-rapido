import { privatePageMetadata } from "@/lib/page-metadata";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import {
  CalendarCheck,
  Download,
  Scissors,
  ShoppingBag,
  TrendingDown,
  TrendingUp,
  UserPlus,
  Users,
} from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { EmptyState } from "@/components/empty-state";
import { OnboardingCard } from "@/components/onboarding-card";
import { Button } from "@/components/ui/button";
import { useMyProfessional } from "@/hooks/use-my-professional";
import { supabase } from "@/integrations/supabase/client";
import { db } from "@/lib/db-tables";
import { formatBRL, zonedDateKey, zonedDayBounds, zonedTodayKey } from "@/lib/booking";
import { optimizedImageUrl } from "@/lib/image";
import { displayServiceName } from "@/lib/display-name";

export const Route = createFileRoute("/app/relatorio")({
  head: () =>
    privatePageMetadata(
      "Relatório — Zodyn",
      "Veja como sua loja está indo: recebido, agendamentos, clientes e rankings na Zodyn.",
    ),
  component: Page,
});

type ApptRow = {
  client_name: string;
  client_phone: string;
  employee_id: string | null;
  service_snapshot_name: string;
  service_snapshot_price_cents: number;
  status: string;
  starts_at: string;
};

type PeriodKey = "7d" | "30d" | "90d";

const PERIODS: { key: PeriodKey; label: string; days: number }[] = [
  { key: "7d", label: "7 dias", days: 7 },
  { key: "30d", label: "30 dias", days: 30 },
  { key: "90d", label: "3 meses", days: 90 },
];

/** Percentual pt-BR com sinal: +199,7% (vírgula, sem espaço antes do %). */
const formatPercentSigned = (pct: number) =>
  new Intl.NumberFormat("pt-BR", {
    style: "percent",
    signDisplay: "exceptZero",
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(pct / 100);

/** Soma dias a uma chave civil "AAAA-MM-DD" sem depender do fuso local. */
function addDaysKey(key: string, days: number): string {
  const [year, month, day] = key.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

type ClientSummary = { name: string; phone: string; visits: number; total: number };
type ServiceSummary = { name: string; qtd: number; receita: number };
type EmployeeSummary = {
  id: string;
  name: string;
  photo: string | null;
  servicos: number;
  receita: number;
  especialidade: string;
};

function Page() {
  const { data: pro, isLoading } = useMyProfessional();
  const timeZone = pro?.timezone ?? null;
  const [period, setPeriod] = useState<PeriodKey>("30d");
  const days = PERIODS.find((item) => item.key === period)?.days ?? 30;

  const todayKey = useMemo(() => zonedTodayKey(timeZone), [timeZone]);
  const startKey = addDaysKey(todayKey, -(days - 1));
  const bounds = useMemo(() => {
    const [sy, sm, sd] = startKey.split("-").map(Number);
    const [ty, tm, td] = todayKey.split("-").map(Number);
    return {
      start: zonedDayBounds(sy, sm, sd, timeZone).start,
      // Até o fim de hoje: agendamentos de hoje ainda entram.
      end: zonedDayBounds(ty, tm, td + 1, timeZone).start,
    };
  }, [startKey, todayKey, timeZone]);
  const periodStart = bounds.start;
  const periodEnd = bounds.end;
  // Período anterior equivalente: mesma quantidade de dias, logo antes.
  const prevBounds = useMemo(() => {
    const duration = periodEnd.getTime() - periodStart.getTime();
    return { start: new Date(periodStart.getTime() - duration), end: periodStart };
  }, [periodStart, periodEnd]);

  const {
    data: raw,
    isError,
    isPending,
    refetch,
  } = useQuery({
    queryKey: ["relatorio", pro?.id, period, periodStart.toISOString(), timeZone],
    enabled: !!pro?.id,
    queryFn: async () => {
      const proId = pro!.id;

      // PostgREST limita a 1000 linhas por padrão: paginar para não truncar o período.
      const apptsData: ApptRow[] = [];
      const PAGE = 1000;
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase
          .from(db.agendamentos)
          .select(
            "client_name, client_phone, employee_id, service_snapshot_name, service_snapshot_price_cents, status, starts_at",
          )
          .eq("professional_id", proId)
          .gte("starts_at", periodStart.toISOString())
          .lt("starts_at", periodEnd.toISOString())
          .range(from, from + PAGE - 1);
        if (error) throw error;
        const page = (data ?? []) as ApptRow[];
        apptsData.push(...page);
        if (page.length < PAGE) break;
      }

      const [employeesR, servicesR] = await Promise.all([
        supabase
          .from(db.funcionarios)
          .select("id, name, photo_url")
          .eq("professional_id", proId)
          .eq("is_active", true),
        supabase.from(db.servicos).select("id, name").eq("professional_id", proId),
      ]);
      for (const r of [employeesR, servicesR]) {
        if (r.error) throw r.error;
      }

      // servicos_funcionario não tem professional_id: filtra pelos funcionários
      // deste negócio em vez de trazer vínculos de todos os tenants.
      const employeeIds = (employeesR.data ?? []).map((e) => e.id);
      let empServicesData: { employee_id: string; service_id: string }[] = [];
      if (employeeIds.length > 0) {
        const { data, error } = await supabase
          .from(db.servicosFuncionario)
          .select("employee_id, service_id")
          .in("employee_id", employeeIds);
        if (error) throw error;
        empServicesData = (data ?? []) as { employee_id: string; service_id: string }[];
      }

      // Anterior equivalente (só preço/status) para o selo de variação e
      // clientes novos reais (clientes.created_at no período). Falha em
      // qualquer um some com o selo/linha, sem derrubar o relatório.
      let prevRecebido: number | null = null;
      try {
        let total = 0;
        for (let from = 0; ; from += PAGE) {
          const { data, error } = await supabase
            .from(db.agendamentos)
            .select("service_snapshot_price_cents, status")
            .eq("professional_id", proId)
            .gte("starts_at", prevBounds.start.toISOString())
            .lt("starts_at", prevBounds.end.toISOString())
            .range(from, from + PAGE - 1);
          if (error) throw error;
          const page = (data ?? []) as {
            service_snapshot_price_cents: number;
            status: string;
          }[];
          total += page
            .filter((a) => a.status !== "cancelled")
            .reduce((sum, a) => sum + a.service_snapshot_price_cents, 0);
          if (page.length < PAGE) break;
        }
        prevRecebido = total;
      } catch {
        prevRecebido = null;
      }
      let newClients: number | null = null;
      const newClientsR = await supabase
        .from(db.clientes)
        .select("id", { count: "exact", head: true })
        .eq("professional_id", proId)
        .gte("created_at", periodStart.toISOString())
        .lt("created_at", periodEnd.toISOString());
      if (!newClientsR.error) newClients = newClientsR.count ?? 0;

      return {
        appts: apptsData,
        employees: employeesR.data ?? [],
        empServices: empServicesData,
        services: servicesR.data ?? [],
        prevRecebido,
        newClients,
      };
    },
  });

  const clients = useMemo<ClientSummary[]>(() => {
    if (!raw) return [];
    const map = new Map<string, ClientSummary>();
    const active = raw.appts.filter((a) => a.status !== "cancelled");
    for (const a of active) {
      const key = `${a.client_name}|${a.client_phone}`;
      const existing = map.get(key);
      if (existing) {
        existing.visits += 1;
        existing.total += a.service_snapshot_price_cents;
      } else {
        map.set(key, {
          name: a.client_name,
          phone: a.client_phone,
          visits: 1,
          total: a.service_snapshot_price_cents,
        });
      }
    }
    return [...map.values()].sort((a, b) => b.total - a.total).slice(0, 10);
  }, [raw]);

  const services = useMemo<ServiceSummary[]>(() => {
    if (!raw) return [];
    const map = new Map<string, ServiceSummary>();
    const active = raw.appts.filter((a) => a.status !== "cancelled");
    for (const a of active) {
      // Agrupa pela grafia exibida: snapshot antigo "Sombrancelha" e
      // cadastro novo "Sobrancelha" são o mesmo serviço no ranking.
      const serviceName = displayServiceName(a.service_snapshot_name);
      const existing = map.get(serviceName);
      if (existing) {
        existing.qtd += 1;
        existing.receita += a.service_snapshot_price_cents;
      } else {
        map.set(serviceName, {
          name: serviceName,
          qtd: 1,
          receita: a.service_snapshot_price_cents,
        });
      }
    }
    return [...map.values()].sort((a, b) => b.receita - a.receita);
  }, [raw]);

  const employees = useMemo<EmployeeSummary[]>(() => {
    if (!raw) return [];
    // Mesma métrica das tabelas de clientes e serviços: não-cancelados.
    const attributed = raw.appts.filter((a) => a.status !== "cancelled" && a.employee_id);
    const empMap = new Map<
      string,
      { servicos: number; receita: number; servicoCount: Map<string, number> }
    >();
    for (const a of attributed) {
      const eid = a.employee_id!;
      if (!empMap.has(eid)) empMap.set(eid, { servicos: 0, receita: 0, servicoCount: new Map() });
      const e = empMap.get(eid)!;
      e.servicos += 1;
      e.receita += a.service_snapshot_price_cents;
      const serviceName = displayServiceName(a.service_snapshot_name);
      e.servicoCount.set(serviceName, (e.servicoCount.get(serviceName) ?? 0) + 1);
    }

    const serviceNames = new Map(raw.services.map((s) => [s.id, s.name]));
    const empSpecMap = new Map<string, string>();
    for (const es of raw.empServices) {
      if (!empSpecMap.has(es.employee_id)) {
        const sName = serviceNames.get(es.service_id);
        if (sName) empSpecMap.set(es.employee_id, displayServiceName(sName));
      }
    }

    return raw.employees
      .map((emp) => {
        const data = empMap.get(emp.id);
        const servicos = data?.servicos ?? 0;
        const receita = data?.receita ?? 0;
        let especialidade = empSpecMap.get(emp.id) ?? "-";
        if (data && data.servicoCount.size > 0) {
          const top = [...data.servicoCount.entries()].sort((a, b) => b[1] - a[1])[0][0];
          especialidade = top;
        }
        return {
          id: emp.id,
          name: emp.name,
          photo: emp.photo_url,
          servicos,
          receita,
          especialidade,
        };
      })
      .sort((a, b) => b.receita - a.receita);
  }, [raw]);

  // Topo do conceito: recebido + gráfico + linhas, tudo da mesma base
  // dos rankings (agendamentos não cancelados do período). O fechamento
  // com comissão continua só em Dinheiro, sem repetir card aqui.
  const summary = useMemo(() => {
    const active = (raw?.appts ?? []).filter((a) => a.status !== "cancelled");
    const recebido = active.reduce((sum, a) => sum + a.service_snapshot_price_cents, 0);
    const clientes = new Set(active.map((a) => `${a.client_name}|${a.client_phone}`)).size;
    const topService = [...services].sort((a, b) => b.qtd - a.qtd || b.receita - a.receita)[0];
    const prevRecebido = raw?.prevRecebido ?? null;
    return {
      recebido,
      agendamentos: active.length,
      clientes,
      newClients: raw?.newClients ?? null,
      ticket: active.length ? Math.round(recebido / active.length) : 0,
      topService: topService ?? null,
      // Sem base anterior (> 0) não há % honesto: selo some.
      variationPct:
        prevRecebido !== null && prevRecebido > 0
          ? ((recebido - prevRecebido) / prevRecebido) * 100
          : null,
    };
  }, [raw, services]);

  // Barras do recebido: 7 dias dia a dia; 30 dias somados por dia da
  // semana (Seg a Dom, como na referência — domingo entra para a soma
  // das barras bater com o total); 3 meses semana a semana.
  const buckets = useMemo(() => {
    const active = (raw?.appts ?? []).filter((a) => a.status !== "cancelled");
    const byKey = new Map<string, number>();
    for (const a of active) {
      const key = zonedDateKey(new Date(a.starts_at), timeZone);
      byKey.set(key, (byKey.get(key) ?? 0) + a.service_snapshot_price_cents);
    }
    const list: { key: string; label: string; value: number }[] = [];
    if (days === 30) {
      const weekdayLabels = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
      const byWeekday = new Map<number, number>();
      for (const [key, value] of byKey) {
        const [y, m, d] = key.split("-").map(Number);
        const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
        byWeekday.set(weekday, (byWeekday.get(weekday) ?? 0) + value);
      }
      for (const weekday of [1, 2, 3, 4, 5, 6, 0]) {
        list.push({
          key: `weekday-${weekday}`,
          label: weekdayLabels[weekday],
          value: byWeekday.get(weekday) ?? 0,
        });
      }
    } else if (days <= 31) {
      for (let i = 0; i < days; i += 1) {
        const key = addDaysKey(startKey, i);
        const [y, m, d] = key.split("-").map(Number);
        const label =
          days <= 7
            ? new Date(Date.UTC(y, m - 1, d))
                .toLocaleDateString("pt-BR", { timeZone: "UTC", weekday: "short" })
                .replace(".", "")
            : String(d).padStart(2, "0");
        list.push({ key, label, value: byKey.get(key) ?? 0 });
      }
    } else {
      for (let i = 0; i < days; i += 7) {
        const chunkStart = addDaysKey(startKey, i);
        let value = 0;
        for (let j = 0; j < 7 && i + j < days; j += 1) {
          value += byKey.get(addDaysKey(startKey, i + j)) ?? 0;
        }
        const [, m, d] = chunkStart.split("-").map(Number);
        list.push({
          key: chunkStart,
          label: `${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}`,
          value,
        });
      }
    }
    return list;
  }, [raw, days, startKey, timeZone]);

  function downloadReportCsv() {
    const escape = (value: string) => `"${value.replace(/"/g, '""')}"`;
    const money = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");
    const periodLabel = PERIODS.find((item) => item.key === period)?.label ?? period;
    const lines = [
      "Seção;Item;Detalhe;Valor",
      ...[
        ["Resumo", "Período", periodLabel, ""],
        ["Resumo", "Recebido (R$)", "", money(summary.recebido)],
        [
          "Resumo",
          "Variação vs período anterior (%)",
          "",
          summary.variationPct === null ? "" : summary.variationPct.toFixed(1).replace(".", ","),
        ],
        ["Resumo", "Agendamentos", "", String(summary.agendamentos)],
        ["Resumo", "Clientes", "", String(summary.clientes)],
        [
          "Resumo",
          "Clientes novos",
          "",
          summary.newClients === null ? "" : String(summary.newClients),
        ],
        ["Resumo", "Ticket médio (R$)", "", money(summary.ticket)],
        [
          "Resumo",
          "Serviço mais pedido",
          summary.topService ? `${summary.topService.name} · ${summary.topService.qtd}x` : "",
          "",
        ],
        ...clients.map((c) => ["Top clientes", c.name, `${c.visits} visitas`, money(c.total)]),
        ...services.map((svc) => [
          "Serviços mais vendidos",
          svc.name,
          `${svc.qtd} vendidos`,
          money(svc.receita),
        ]),
        ...employees.map((e) => [
          "Equipe",
          e.name,
          `${e.especialidade} · ${e.servicos} atendimentos`,
          money(e.receita),
        ]),
      ].map((row) => row.map(escape).join(";")),
    ];
    const blob = new Blob([`\uFEFF${lines.join("\r\n")}`], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `relatorio-${period}-${todayKey}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  const maxClient = clients[0]?.total ?? 0;
  const maxService = services[0]?.receita ?? 0;
  const maxEmployee = employees[0]?.receita ?? 0;

  return (
    <AppShell title="Relatório" description="Como sua loja está indo">
      {isLoading ? (
        <div role="status" aria-label="Carregando relatório" className="space-y-3 sm:space-y-4">
          <div className="skeleton h-[52px] w-full !rounded-full sm:w-96" aria-hidden />
          <div className="skeleton h-64 !rounded-[18px]" aria-hidden />
          <div className="skeleton h-48 !rounded-[18px]" aria-hidden />
        </div>
      ) : !pro ? (
        <OnboardingCard />
      ) : (
        <div className="min-w-0 space-y-3 pb-[calc(6.5rem+env(safe-area-inset-bottom))] lg:pb-0 sm:space-y-4">
          {/* Segmented em ordem lógica: 7 dias / 30 dias / 3 meses,
              selecionado em vinho. */}
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <div
              className="flex min-w-0 flex-1 items-center gap-1 rounded-2xl bg-muted p-1 sm:w-fit sm:flex-none"
              role="tablist"
              aria-label="Período do relatório"
            >
              {PERIODS.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  role="tab"
                  aria-selected={period === item.key}
                  data-selected={period === item.key}
                  onClick={() => setPeriod(item.key)}
                  className="min-h-[44px] min-w-0 flex-1 whitespace-nowrap rounded-xl px-2 text-[13px] min-[380px]:px-3 min-[380px]:text-sm font-semibold text-muted-foreground transition-colors duration-150 hover:text-foreground sm:flex-none sm:px-5 data-[selected=true]:bg-medal data-[selected=true]:text-medal-foreground data-[selected=true]:hover:text-medal-foreground"
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          {isError ? (
            <EmptyState
              variant="error"
              icon={TrendingUp}
              title="Não foi possível carregar o relatório"
              description="Verifique sua conexão e tente novamente."
              action={
                <Button
                  variant="outline"
                  className="min-h-11 rounded-full px-5"
                  onClick={() => void refetch()}
                >
                  Tentar novamente
                </Button>
              }
            />
          ) : isPending ? (
            <div role="status" aria-label="Carregando relatório" className="space-y-3 sm:space-y-4">
              <div className="skeleton h-64 !rounded-[18px]" aria-hidden />
              <div className="skeleton h-48 !rounded-[18px]" aria-hidden />
              <div className="grid min-w-0 gap-3 lg:grid-cols-2">
                <div className="skeleton h-72 !rounded-[18px]" aria-hidden />
                <div className="skeleton h-72 !rounded-[18px]" aria-hidden />
              </div>
            </div>
          ) : (
            <>
              <ReceivedChart
                recebido={summary.recebido}
                periodLabel={PERIODS.find((item) => item.key === period)?.label ?? ""}
                buckets={buckets}
                variationPct={summary.variationPct}
              />

              <section
                aria-label="Resumo do período"
                className="stat-card min-w-0 rounded-3xl p-4 sm:p-5"
              >
                <ul className="divide-y divide-border/60">
                  <SummaryLine
                    icon={CalendarCheck}
                    label="Agendamentos"
                    value={String(summary.agendamentos)}
                  />
                  <SummaryLine
                    icon={UserPlus}
                    label="Clientes novos"
                    value={summary.newClients === null ? "—" : String(summary.newClients)}
                  />
                  <SummaryLine
                    icon={Scissors}
                    label="Serviço mais pedido:"
                    value={summary.topService ? summary.topService.name : "—"}
                  />
                </ul>
              </section>

              <button
                type="button"
                onClick={downloadReportCsv}
                className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full border border-medal/60 px-5 font-semibold text-medal transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:w-auto lg:px-8"
              >
                <Download className="h-4 w-4 shrink-0" /> Baixar relatório
              </button>

              <div className="grid min-w-0 gap-3 lg:grid-cols-2">
                <Section icon={Users} title="Top clientes" subtitle="Quem mais gastou no período">
                  {clients.length === 0 ? (
                    <EmptyState
                      icon={Users}
                      title="Nenhum cliente no período"
                      description="Os agendamentos do período entram aqui."
                      className="py-6"
                    />
                  ) : (
                    <ol className="space-y-1">
                      {clients.map((c, i) => (
                        <RankRow
                          key={`${c.name}|${c.phone}`}
                          rank={i + 1}
                          name={c.name}
                          detail={`${Math.round(c.visits)} visitas`}
                          value={formatBRL(Math.round(c.total))}
                          ratio={maxClient > 0 ? c.total / maxClient : 0}
                        />
                      ))}
                    </ol>
                  )}
                </Section>

                <Section
                  icon={ShoppingBag}
                  title="Serviços mais vendidos"
                  subtitle="Do que mais rendeu para o que menos rendeu"
                >
                  {services.length === 0 ? (
                    <EmptyState
                      icon={ShoppingBag}
                      title="Nenhum serviço vendido no período"
                      description="Os serviços vendidos no período entram aqui."
                      className="py-6"
                    />
                  ) : (
                    <ol className="space-y-1">
                      {services.map((svc, i) => (
                        <RankRow
                          key={svc.name}
                          rank={i + 1}
                          name={svc.name}
                          detail={`${svc.qtd} vendidos`}
                          value={formatBRL(Math.round(svc.receita))}
                          ratio={maxService > 0 ? svc.receita / maxService : 0}
                        />
                      ))}
                    </ol>
                  )}
                </Section>
              </div>

              <Section
                icon={TrendingUp}
                title="Equipe"
                subtitle="Quem mais atendeu em valor. A comissão fica em Dinheiro."
              >
                {employees.length === 0 ? (
                  <EmptyState
                    icon={TrendingUp}
                    title="Nenhum funcionário ativo"
                    description="Cadastre a equipe para ver o resultado de cada um."
                    className="py-6"
                  />
                ) : (
                  <ol className="space-y-1">
                    {employees.map((e, i) => (
                      <RankRow
                        key={e.id}
                        rank={i + 1}
                        name={e.name}
                        detail={`${e.especialidade} · ${e.servicos} atendimentos`}
                        value={formatBRL(Math.round(e.receita))}
                        ratio={maxEmployee > 0 ? e.receita / maxEmployee : 0}
                        photo={e.photo}
                      />
                    ))}
                  </ol>
                )}
              </Section>
            </>
          )}
        </div>
      )}
    </AppShell>
  );
}

/**
 * Linha de ranking: posição, inicial/foto, nome e detalhe truncados,
 * valor em pill tabular e barra pílula proporcional ao líder. O 1º
 * lugar ganha a barra em vinho cheio; os demais, vinho suave. A barra
 * divide a largura da linha, sem largura mínima que estoure o mobile.
 */
function RankRow({
  rank,
  name,
  detail,
  value,
  ratio,
  photo,
}: {
  rank: number;
  name: string;
  detail: string;
  value: string;
  ratio: number;
  photo?: string | null;
}) {
  return (
    <li className="min-w-0 rounded-2xl px-2 py-2 transition-colors duration-150 hover:bg-muted/60">
      <div className="flex min-w-0 items-center gap-3">
        <span className="w-5 shrink-0 text-center text-xs font-semibold tabular-nums text-muted-foreground">
          {rank}
        </span>
        {photo ? (
          <img
            src={optimizedImageUrl(photo, 64) ?? photo}
            alt=""
            width={40}
            height={40}
            loading="lazy"
            decoding="async"
            className="h-10 w-10 shrink-0 rounded-full border border-border object-cover"
          />
        ) : (
          <span
            aria-hidden
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-accent/10 text-xs font-bold text-accent"
          >
            {name.trim().charAt(0).toUpperCase() || "?"}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 break-words text-sm font-semibold" title={name}>
            {name}
          </p>
          <p className="break-words text-xs leading-snug tabular-nums text-muted-foreground">
            {detail}
          </p>
        </div>
        <span className="shrink-0 whitespace-nowrap rounded-full bg-secondary px-2.5 py-1 text-xs font-bold tabular-nums text-secondary-foreground">
          {value}
        </span>
      </div>
      <div aria-hidden className="ml-8 mt-2 h-2 overflow-hidden rounded-full bg-muted">
        <div
          className={`h-full rounded-full transition-[width] duration-500 ${
            rank === 1 ? "bg-accent" : "bg-accent/40"
          }`}
          style={{ width: `${Math.max(0, Math.min(100, ratio * 100))}%` }}
        />
      </div>
    </li>
  );
}

function Section({
  icon: Icon,
  title,
  subtitle,
  children,
}: {
  icon: typeof TrendingUp;
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  return (
    <section className="stat-card min-w-0 rounded-3xl p-4 sm:p-5">
      <div className="flex min-w-0 items-start gap-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-accent/10 text-accent">
          <Icon className="h-[18px] w-[18px]" strokeWidth={2} />
        </span>
        <div className="min-w-0">
          <h2 className="break-words text-base font-bold tracking-tight sm:text-lg">{title}</h2>
          <p className="text-xs text-muted-foreground sm:text-sm">{subtitle}</p>
        </div>
      </div>
      <div className="mt-4 min-w-0">{children}</div>
    </section>
  );
}

/**
 * Recebido do período com gráfico de barras vinho (conceito). As barras
 * dividem a largura do card (sem largura mínima), então 30 dias cabem
 * em 320px sem scroll lateral; tocar numa barra mostra o valor dela.
 */
function ReceivedChart({
  recebido,
  periodLabel,
  buckets,
  variationPct,
}: {
  recebido: number;
  periodLabel: string;
  buckets: { key: string; label: string; value: number }[];
  variationPct: number | null;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const max = Math.max(1, ...buckets.map((b) => b.value));
  const active = buckets.find((b) => b.key === selected);
  const step = Math.max(1, Math.ceil(buckets.length / 7));
  return (
    <section aria-label="Recebido no período" className="stat-card min-w-0 rounded-3xl p-4 sm:p-5">
      <p className="text-sm text-muted-foreground">Recebido</p>
      <div className="mt-0.5 flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <p className="min-w-0 text-[32px] font-bold leading-tight tracking-tight tabular-nums [overflow-wrap:anywhere] sm:text-4xl">
          {formatBRL(recebido)}
        </p>
        {variationPct !== null && (
          <span
            title="Variação vs período anterior equivalente"
            className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-sm font-semibold tabular-nums ${
              variationPct >= 0
                ? "bg-success/15 text-success"
                : "bg-destructive/10 text-destructive"
            }`}
          >
            {variationPct >= 0 ? (
              <TrendingUp className="h-4 w-4" />
            ) : (
              <TrendingDown className="h-4 w-4" />
            )}
            {formatPercentSigned(variationPct)}
          </span>
        )}
      </div>
      <p className="mt-0.5 text-sm text-muted-foreground">{`recebido nos últimos ${periodLabel}`}</p>
      {buckets.every((b) => b.value === 0) ? (
        <p className="mt-5 text-sm text-muted-foreground">
          Nada recebido neste período ainda. Quando houver atendimentos, o gráfico aparece aqui.
        </p>
      ) : (
        <>
          <div className="mt-5 flex h-32 w-full min-w-0 items-end gap-1 sm:h-40 sm:gap-1.5">
            {buckets.map((bucket) => {
              const isSelected = selected === bucket.key;
              const height = bucket.value === 0 ? 3 : Math.max((bucket.value / max) * 100, 8);
              return (
                <button
                  key={bucket.key}
                  type="button"
                  onClick={() => setSelected(isSelected ? null : bucket.key)}
                  aria-label={`${bucket.label}: ${formatBRL(bucket.value)}`}
                  aria-pressed={isSelected}
                  className="flex h-full min-h-[24px] min-w-0 flex-1 items-end"
                >
                  <span
                    aria-hidden
                    className={`mx-auto w-full max-w-10 rounded-t-lg transition-colors ${
                      bucket.value === 0 ? "bg-muted-foreground/15" : "bg-medal"
                    }`}
                    style={{ height: `${height}%` }}
                  />
                </button>
              );
            })}
          </div>
          <div className="mt-2 flex w-full min-w-0 gap-1 sm:gap-1.5" aria-hidden>
            {buckets.map((bucket, index) => (
              <span
                key={bucket.key}
                className={`min-w-0 flex-1 whitespace-nowrap text-[10px] font-semibold capitalize tabular-nums leading-none sm:text-[11px] ${
                  index === 0
                    ? "text-left"
                    : index === buckets.length - 1
                      ? "text-right"
                      : "text-center"
                } ${selected === bucket.key ? "text-medal" : "text-muted-foreground"}`}
              >
                {index % step === 0 || index === buckets.length - 1 ? bucket.label : ""}
              </span>
            ))}
          </div>
          {active && (
            <p className="mt-3 text-xs capitalize text-muted-foreground">
              {active.label}:{" "}
              <span className="font-bold tabular-nums text-medal">{formatBRL(active.value)}</span>
            </p>
          )}
        </>
      )}
    </section>
  );
}

/** Linha simples do resumo: ícone rosa, nome e valor à direita. */
function SummaryLine({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof Users;
  label: string;
  value: string;
}) {
  return (
    <li className="flex min-w-0 items-center gap-3 py-3 first:pt-0 last:pb-0">
      <span
        aria-hidden
        className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-secondary text-medal"
      >
        <Icon className="h-5 w-5" strokeWidth={2} />
      </span>
      <span className="min-w-0 flex-1 break-words text-[15px] text-foreground">{label}</span>
      <span
        className="min-w-0 max-w-[55%] shrink text-right text-sm font-bold tabular-nums [overflow-wrap:anywhere]"
        title={value}
      >
        {value}
      </span>
    </li>
  );
}
