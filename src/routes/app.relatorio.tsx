import { privatePageMetadata } from "@/lib/page-metadata";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, TrendingUp, ShoppingBag, Users } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { EmptyState } from "@/components/empty-state";
import { OnboardingCard } from "@/components/onboarding-card";
import { Button } from "@/components/ui/button";
import { useMyProfessional } from "@/hooks/use-my-professional";
import { supabase } from "@/integrations/supabase/client";
import { db } from "@/lib/db-tables";
import { formatBRL, zonedDateKey, zonedMonthBounds, zonedTodayKey } from "@/lib/booking";
import { optimizedImageUrl } from "@/lib/image";

export const Route = createFileRoute("/app/relatorio")({
  head: () =>
    privatePageMetadata(
      "Relatório — Agendaí",
      "Consulte os indicadores de atendimentos, clientes e equipe do seu estabelecimento no Agendaí.",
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
  const [offset, setOffset] = useState(0);

  const todayKey = useMemo(() => zonedTodayKey(timeZone), [timeZone]);
  const monthBounds = useMemo(() => {
    const [year, month] = todayKey.split("-").map(Number);
    const total = year * 12 + (month - 1) + offset;
    return zonedMonthBounds(Math.floor(total / 12), (total % 12) + 1, timeZone);
  }, [todayKey, offset, timeZone]);
  const monthStart = monthBounds.start;
  const monthEnd = monthBounds.end;
  const [labelYear, labelMonth] = zonedDateKey(monthStart, timeZone).split("-").map(Number);
  const monthLabel = new Date(labelYear, labelMonth - 1, 1).toLocaleDateString("pt-BR", {
    month: "long",
    year: "numeric",
  });

  const {
    data: raw,
    isError,
    isPending,
    refetch,
  } = useQuery({
    queryKey: ["relatorio", pro?.id, offset, timeZone],
    enabled: !!pro?.id,
    queryFn: async () => {
      const proId = pro!.id;

      // PostgREST limita a 1000 linhas por padrão: paginar para não truncar o mês.
      const apptsData: ApptRow[] = [];
      const PAGE = 1000;
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase
          .from(db.agendamentos)
          .select(
            "client_name, client_phone, employee_id, service_snapshot_name, service_snapshot_price_cents, status, starts_at",
          )
          .eq("professional_id", proId)
          .gte("starts_at", monthStart.toISOString())
          .lt("starts_at", monthEnd.toISOString())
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

      return {
        appts: apptsData,
        employees: employeesR.data ?? [],
        empServices: empServicesData,
        services: servicesR.data ?? [],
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
      const existing = map.get(a.service_snapshot_name);
      if (existing) {
        existing.qtd += 1;
        existing.receita += a.service_snapshot_price_cents;
      } else {
        map.set(a.service_snapshot_name, {
          name: a.service_snapshot_name,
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
      e.servicoCount.set(
        a.service_snapshot_name,
        (e.servicoCount.get(a.service_snapshot_name) ?? 0) + 1,
      );
    }

    const serviceNames = new Map(raw.services.map((s) => [s.id, s.name]));
    const empSpecMap = new Map<string, string>();
    for (const es of raw.empServices) {
      if (!empSpecMap.has(es.employee_id)) {
        const sName = serviceNames.get(es.service_id);
        if (sName) empSpecMap.set(es.employee_id, sName);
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

  const maxClient = clients[0]?.total ?? 0;
  const maxService = services[0]?.receita ?? 0;
  const maxEmployee = employees[0]?.receita ?? 0;

  return (
    <AppShell
      title="Relatório"
      description="Rankings do mês: clientes, serviços e equipe. O fechamento do dinheiro fica no Faturamento."
    >
      {isLoading ? (
        <div role="status" aria-label="Carregando relatório" className="space-y-3 sm:space-y-4">
          <div className="skeleton h-[52px] w-full !rounded-full sm:w-96" aria-hidden />
          <div className="grid min-w-0 gap-3 lg:grid-cols-2">
            <div className="skeleton h-72 !rounded-3xl" aria-hidden />
            <div className="skeleton h-72 !rounded-3xl" aria-hidden />
          </div>
          <div className="skeleton h-72 !rounded-3xl" aria-hidden />
        </div>
      ) : !pro ? (
        <OnboardingCard />
      ) : (
        <div className="min-w-0 space-y-3 sm:space-y-4">
          {/* Seletor de mês em pílula, igual ao Painel */}
          <div className="flex min-w-0 items-center gap-0.5 rounded-full border border-border bg-card p-1 shadow-[var(--shadow-card)] sm:w-fit sm:gap-1">
            <button
              type="button"
              onClick={() => setOffset((p) => p - 1)}
              aria-label="Mês anterior"
              className="grid min-h-[40px] min-w-[40px] shrink-0 place-items-center rounded-full transition-colors duration-150 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="min-w-0 flex-1 truncate text-center text-sm font-semibold capitalize sm:min-w-36 sm:flex-none sm:text-base">
              {monthLabel}
            </span>
            <button
              type="button"
              onClick={() => setOffset((p) => p + 1)}
              aria-label="Próximo mês"
              className="grid min-h-[40px] min-w-[40px] shrink-0 place-items-center rounded-full transition-colors duration-150 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
            {offset !== 0 && (
              <button
                type="button"
                onClick={() => setOffset(0)}
                className="min-h-[40px] shrink-0 rounded-full px-3 text-xs font-semibold text-accent transition-colors duration-150 hover:bg-accent/10"
              >
                Mês atual
              </button>
            )}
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
            <div role="status" aria-label="Carregando rankings" className="space-y-3 sm:space-y-4">
              <div className="grid min-w-0 gap-3 lg:grid-cols-2">
                <div className="skeleton h-72 !rounded-3xl" aria-hidden />
                <div className="skeleton h-72 !rounded-3xl" aria-hidden />
              </div>
              <div className="skeleton h-72 !rounded-3xl" aria-hidden />
            </div>
          ) : (
            <>
              <div className="grid min-w-0 gap-3 lg:grid-cols-2">
                <Section
                  icon={Users}
                  title="Top clientes"
                  subtitle="Quem mais gerou receita no mês"
                >
                  {clients.length === 0 ? (
                    <EmptyState
                      icon={Users}
                      title="Nenhum cliente no período"
                      description="Agendamentos não cancelados do mês entram neste ranking."
                      className="py-6"
                    />
                  ) : (
                    <ol className="space-y-1">
                      {clients.map((c, i) => (
                        <RankRow
                          key={`${c.name}|${c.phone}`}
                          rank={i + 1}
                          name={c.name}
                          detail={`${Math.round(c.visits)}x visitas`}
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
                  subtitle="Ranking por receita; quantidade ao lado do nome"
                >
                  {services.length === 0 ? (
                    <EmptyState
                      icon={ShoppingBag}
                      title="Nenhum serviço vendido no período"
                      description="Serviços de agendamentos não cancelados do mês entram neste ranking."
                      className="py-6"
                    />
                  ) : (
                    <ol className="space-y-1">
                      {services.map((svc, i) => (
                        <RankRow
                          key={svc.name}
                          rank={i + 1}
                          name={svc.name}
                          detail={`${svc.qtd}x vendidos`}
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
                title="Desempenho da equipe"
                subtitle="Ranking por receita de agendamentos não cancelados. Comissão a pagar fica no Faturamento."
              >
                {employees.length === 0 ? (
                  <EmptyState
                    icon={TrendingUp}
                    title="Nenhum funcionário ativo"
                    description="Cadastre a equipe para comparar o desempenho de cada um."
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
 * lugar ganha a barra em petróleo; os demais, accent suave. A barra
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
          <p className="truncate text-sm font-semibold" title={name}>
            {name}
          </p>
          <p className="truncate text-xs tabular-nums text-muted-foreground">{detail}</p>
        </div>
        <span className="shrink-0 rounded-full bg-muted px-2.5 py-1 text-xs font-semibold tabular-nums">
          {value}
        </span>
      </div>
      <div aria-hidden className="ml-8 mt-2 h-2 overflow-hidden rounded-full bg-muted">
        <div
          className={`h-full rounded-full transition-[width] duration-500 ${
            rank === 1 ? "bg-medal" : "bg-accent/50"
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
          <h2 className="truncate text-base font-bold tracking-tight sm:text-lg">{title}</h2>
          <p className="text-xs text-muted-foreground sm:text-sm">{subtitle}</p>
        </div>
      </div>
      <div className="mt-4 min-w-0">{children}</div>
    </section>
  );
}
