import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { CalendarClock, CreditCard, Repeat, Search, Users } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { useMyProfessional } from "@/hooks/use-my-professional";
import { supabase } from "@/integrations/supabase/client";
import { formatBRL } from "@/lib/booking";
import { isMissingSchemaError, untypedFrom } from "@/lib/untyped-db";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/app/assinantes")({
  head: () => ({ meta: [{ title: "Assinantes — Agendaí" }] }),
  component: Page,
});

type Sub = {
  id: string;
  client_id: string;
  plan_id: string;
  status: string;
  usage_allowed: boolean;
  current_period_start: string | null;
  current_period_end: string | null;
  cancel_at: string | null;
  canceled_at: string | null;
  created_at: string;
};
type Period = {
  id: string;
  subscription_id: string;
  period_start: string;
  period_end: string;
  allowances: Record<string, number>;
};
type Usage = { subscription_id: string; period_id: string; servico_id: string; quantity: number };
type Payment = {
  id: string;
  subscription_id: string | null;
  amount_cents: number;
  status: string;
  created_at: string;
};

const STATUS: Record<string, { label: string; tone: string }> = {
  active: { label: "Ativa", tone: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" },
  trialing: { label: "Teste", tone: "bg-sky-500/15 text-sky-600 dark:text-sky-400" },
  past_due: { label: "Inadimplente", tone: "bg-amber-500/15 text-amber-600 dark:text-amber-400" },
  unpaid: { label: "Não paga", tone: "bg-destructive/15 text-destructive" },
  canceled: { label: "Cancelada", tone: "bg-muted text-muted-foreground" },
  incomplete: { label: "Aguardando pagamento", tone: "bg-muted text-muted-foreground" },
  incomplete_expired: { label: "Expirada", tone: "bg-muted text-muted-foreground" },
};
const PAY_STATUS: Record<string, string> = {
  pending: "Pendente",
  confirmed: "Pago",
  overdue: "Atrasado",
  refunded: "Reembolsado",
  cancelled: "Cancelado",
};
const FILTERS = [
  { id: "all", label: "Todas" },
  { id: "active", label: "Ativas" },
  { id: "past_due", label: "Inadimplentes" },
  { id: "canceled", label: "Canceladas" },
] as const;

const fmtDate = (v: string | null) => (v ? new Date(v).toLocaleDateString("pt-BR") : "—");

function Page() {
  const { data: pro } = useMyProfessional();
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["id"]>("all");
  const [q, setQ] = useState("");

  const { data, isLoading } = useQuery({
    queryKey: ["assinantes", pro?.id],
    enabled: !!pro?.id,
    queryFn: async () => {
      const subsRes = await untypedFrom<Sub[]>("customer_subscriptions")
        .select(
          "id,client_id,plan_id,status,usage_allowed,current_period_start,current_period_end,cancel_at,canceled_at,created_at",
        )
        .eq("professional_id", pro!.id)
        .order("created_at", { ascending: false })
        .limit(500);
      if (subsRes.error) {
        if (isMissingSchemaError(subsRes.error)) return { missing: true as const };
        throw new Error(subsRes.error.message);
      }
      const subs = subsRes.data ?? [];
      const ids = subs.map((s) => s.id);
      const clientIds = [...new Set(subs.map((s) => s.client_id))];
      const planIds = [...new Set(subs.map((s) => s.plan_id))];
      const [clients, plans, services, periods, usage, payments] = await Promise.all([
        clientIds.length
          ? supabase.from("clientes").select("id,name,phone").in("id", clientIds)
          : Promise.resolve({ data: [] as { id: string; name: string; phone: string }[] }),
        planIds.length
          ? supabase.from("planos").select("id,name,price_cents").in("id", planIds)
          : Promise.resolve({ data: [] as { id: string; name: string; price_cents: number }[] }),
        supabase.from("servicos").select("id,name").eq("professional_id", pro!.id),
        ids.length
          ? untypedFrom<Period[]>("subscription_periods")
              .select("id,subscription_id,period_start,period_end,allowances")
              .in("subscription_id", ids)
              .order("period_start", { ascending: false })
          : Promise.resolve({ data: [] as Period[] }),
        ids.length
          ? untypedFrom<Usage[]>("subscription_usage")
              .select("subscription_id,period_id,servico_id,quantity")
              .in("subscription_id", ids)
          : Promise.resolve({ data: [] as Usage[] }),
        untypedFrom<Payment[]>("payment_transactions")
          .select("id,subscription_id,amount_cents,status,created_at")
          .eq("professional_id", pro!.id)
          .eq("subscription_type", "customer")
          .order("created_at", { ascending: false })
          .limit(500),
      ]);
      return {
        missing: false as const,
        subs,
        clients: new Map((clients.data ?? []).map((c) => [c.id, c])),
        plans: new Map((plans.data ?? []).map((p) => [p.id, p])),
        services: new Map((services.data ?? []).map((s) => [s.id, s.name])),
        periods: (periods.data ?? []) as Period[],
        usage: (usage.data ?? []) as Usage[],
        payments: (payments.data ?? []) as Payment[],
      };
    },
  });

  const rows = useMemo(() => {
    if (!data || data.missing) return [];
    const now = Date.now();
    return data.subs
      .map((s) => {
        const period = data.periods.find(
          (p) =>
            p.subscription_id === s.id &&
            new Date(p.period_start).getTime() <= now &&
            new Date(p.period_end).getTime() > now,
        );
        const benefits = period
          ? Object.entries(period.allowances).map(([sid, qty]) => {
              const used = data.usage
                .filter((u) => u.period_id === period.id && u.servico_id === sid)
                .reduce((a, u) => a + u.quantity, 0);
              return {
                name: data.services.get(sid) ?? "Serviço removido",
                qty,
                used,
                left: Math.max(0, qty - used),
              };
            })
          : [];
        return {
          s,
          client: data.clients.get(s.client_id),
          plan: data.plans.get(s.plan_id),
          benefits,
          payments: data.payments.filter((p) => p.subscription_id === s.id).slice(0, 5),
        };
      })
      .filter((r) => {
        if (filter === "active" && !["active", "trialing"].includes(r.s.status)) return false;
        if (filter === "past_due" && !["past_due", "unpaid"].includes(r.s.status)) return false;
        if (filter === "canceled" && !["canceled", "incomplete_expired"].includes(r.s.status))
          return false;
        const term = q.trim().toLowerCase();
        return (
          !term ||
          `${r.client?.name ?? ""} ${r.client?.phone ?? ""} ${r.plan?.name ?? ""}`
            .toLowerCase()
            .includes(term)
        );
      });
  }, [data, filter, q]);

  const stats = useMemo(() => {
    if (!data || data.missing) return null;
    const active = data.subs.filter((s) => ["active", "trialing"].includes(s.status));
    const mrr = active.reduce((a, s) => a + (data.plans.get(s.plan_id)?.price_cents ?? 0), 0);
    const late = data.subs.filter((s) => ["past_due", "unpaid"].includes(s.status)).length;
    const received = data.payments
      .filter((p) => p.status === "confirmed")
      .reduce((a, p) => a + p.amount_cents, 0);
    return { active: active.length, mrr, late, received };
  }, [data]);

  return (
    <AppShell title="Assinantes">
      <div className="space-y-5">
        <div>
          <h1 className="text-2xl sm:text-3xl font-black tracking-tight">Assinantes</h1>
          <p className="text-sm text-muted-foreground">
            Clientes com planos, pagamentos, renovações e saldo de serviços.
          </p>
        </div>

        {isLoading ? (
          <div className="grid gap-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="skeleton h-24 rounded-2xl" />
            ))}
          </div>
        ) : data?.missing ? (
          <div className="card-elevated p-5 text-sm">
            <p className="font-semibold">Assinaturas ainda não estão ativas</p>
            <p className="text-muted-foreground mt-1">
              A estrutura de assinaturas ainda não foi instalada no banco. Assim que for, os
              assinantes aparecem aqui automaticamente.
            </p>
          </div>
        ) : (
          <>
            {stats && (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <Stat icon={Users} label="Ativas" value={String(stats.active)} />
                <Stat icon={Repeat} label="Receita mensal prevista" value={formatBRL(stats.mrr)} />
                <Stat icon={CalendarClock} label="Inadimplentes" value={String(stats.late)} />
                <Stat icon={CreditCard} label="Total recebido" value={formatBRL(stats.received)} />
              </div>
            )}
            <div className="flex flex-col sm:flex-row gap-3">
              <label className="relative flex-1">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Buscar cliente, telefone ou plano"
                  className="w-full min-h-[44px] rounded-xl border border-input bg-background pl-9 pr-3 text-sm"
                />
              </label>
              <div className="flex gap-2 overflow-x-auto">
                {FILTERS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setFilter(f.id)}
                    className={cn(
                      "min-h-[44px] px-4 rounded-full text-sm font-medium border whitespace-nowrap",
                      filter === f.id
                        ? "bg-primary text-primary-foreground border-primary"
                        : "border-border bg-background",
                    )}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {rows.length === 0 ? (
              <div className="card-elevated p-6 text-center text-sm text-muted-foreground">
                Nenhum assinante encontrado.
              </div>
            ) : (
              <div className="grid gap-3 lg:grid-cols-2">
                {rows.map(({ s, client, plan, benefits, payments }) => {
                  const st = STATUS[s.status] ?? { label: s.status, tone: "bg-muted" };
                  return (
                    <article key={s.id} className="card-elevated p-4 space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-bold truncate">{client?.name ?? "Cliente"}</p>
                          <p className="text-xs text-muted-foreground">{client?.phone}</p>
                        </div>
                        <span
                          className={cn(
                            "text-xs font-semibold px-2.5 py-1 rounded-full whitespace-nowrap",
                            st.tone,
                          )}
                        >
                          {st.label}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-2 text-xs">
                        <Info
                          label="Plano"
                          value={`${plan?.name ?? "—"}${plan ? ` · ${formatBRL(plan.price_cents)}` : ""}`}
                        />
                        <Info
                          label={s.cancel_at ? "Encerra em" : "Próxima renovação"}
                          value={fmtDate(s.cancel_at ?? s.current_period_end)}
                        />
                      </div>
                      <div>
                        <p className="text-xs font-semibold mb-1.5">Serviços do ciclo atual</p>
                        {benefits.length === 0 ? (
                          <p className="text-xs text-muted-foreground">
                            Sem ciclo aberto no momento.
                          </p>
                        ) : (
                          <ul className="space-y-1.5">
                            {benefits.map((b) => (
                              <li key={b.name} className="text-xs">
                                <div className="flex justify-between">
                                  <span>{b.name}</span>
                                  <span className="text-muted-foreground">
                                    {b.used}/{b.qty} usados · {b.left} restantes
                                  </span>
                                </div>
                                <div className="h-1.5 rounded-full bg-muted mt-1 overflow-hidden">
                                  <div
                                    className="h-full bg-primary"
                                    style={{ width: `${Math.min(100, (b.used / b.qty) * 100)}%` }}
                                  />
                                </div>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                      {payments.length > 0 && (
                        <details className="text-xs">
                          <summary className="cursor-pointer font-semibold min-h-[32px] flex items-center">
                            Pagamentos ({payments.length})
                          </summary>
                          <ul className="mt-1 divide-y divide-border">
                            {payments.map((p) => (
                              <li key={p.id} className="flex justify-between py-1.5">
                                <span>{fmtDate(p.created_at)}</span>
                                <span>
                                  {formatBRL(p.amount_cents)} · {PAY_STATUS[p.status] ?? p.status}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>
    </AppShell>
  );
}

function Stat({ icon: Icon, label, value }: { icon: typeof Users; label: string; value: string }) {
  return (
    <div className="card-elevated p-4">
      <Icon className="h-4 w-4 text-primary" />
      <p className="text-lg sm:text-xl font-black mt-2">{value}</p>
      <p className="text-xs text-muted-foreground">{label}</p>
    </div>
  );
}
function Info({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-muted/50 p-2">
      <p className="text-muted-foreground">{label}</p>
      <p className="font-semibold truncate">{value}</p>
    </div>
  );
}
