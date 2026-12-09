import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { CreditCard, ExternalLink, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { openCustomerPortal, requestPlanChange } from "@/lib/stripe-api";
import { formatBRL } from "@/lib/booking";

type SubscriptionRow = {
  id: string;
  professional_id: string;
  professional_business_name: string;
  professional_slug: string;
  plan_name: string;
  plan_price_cents: number;
  plan_periodicity: string;
  status: string;
  current_period_start: string | null;
  current_period_end: string | null;
  cancel_at: string | null;
  client_name: string;
};

const STATUS_LABEL: Record<string, string> = {
  incomplete: "Aguardando pagamento",
  trialing: "Período de teste",
  active: "Ativa",
  past_due: "Pagamento pendente",
  canceled: "Cancelada",
  unpaid: "Não paga",
  incomplete_expired: "Expirada",
};

type BenefitRow = {
  subscription_id: string;
  plan_name: string;
  subscription_status: string;
  period_end: string | null;
  grace_usage_days: number;
  service_id: string;
  service_name: string;
  quantity: number;
  used: number;
  reserved: number;
  remaining: number;
};

/** Assinaturas do cliente final, com link para o portal do Stripe.
 *
 * `professionalId` é o contexto do estabelecimento da página (?pro=slug),
 * resolvido no servidor: sem ele a RPC não consulta nada (sem varredura global
 * por contato+código). O portal também valida contato + código + titularidade.
 */
export function ClientSubscriptions({
  contact,
  code,
  professionalId,
}: {
  contact: string;
  code: string;
  professionalId: string;
}) {
  const { data, isFetching } = useQuery({
    queryKey: ["client-subscriptions", contact, code, professionalId],
    enabled: !!contact && !!professionalId && /^\d{6}$/.test(code),
    queryFn: async () => {
      const { data, error } = await supabase.rpc("lookup_client_subscriptions", {
        _contact: contact,
        _code: code,
        _professional_id: professionalId,
      });
      if (error) throw error;
      return (data ?? []) as SubscriptionRow[];
    },
    retry: 1,
  });

  const portal = useMutation({
    mutationFn: (subscriptionId: string) =>
      openCustomerPortal({ subscription_id: subscriptionId, code, contact }),
    onSuccess: ({ url }) => {
      window.location.href = url;
    },
    onError: (error: Error) => toast.error(error.message),
  });

  // Benefícios do ciclo atual por assinatura (reservado/consumido/disponível).
  const { data: benefits } = useQuery({
    queryKey: ["client-benefits", contact, code, professionalId],
    enabled: !!contact && !!professionalId && /^\d{6}$/.test(code),
    queryFn: async () => {
      const { data, error } = await supabase.rpc("lookup_client_benefits", {
        _professional_id: professionalId,
        _contact: contact,
        _code: code,
      });
      if (error) throw error;
      return (data ?? []) as BenefitRow[];
    },
    retry: 1,
  });

  // Planos disponíveis para troca (leitura pública dos planos ativos).
  const { data: plans } = useQuery({
    queryKey: ["client-plans", professionalId],
    enabled: !!professionalId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("planos")
        .select("id,name,price_cents")
        .eq("professional_id", professionalId)
        .eq("is_active", true)
        .order("price_cents", { ascending: true });
      if (error) throw error;
      return (data ?? []) as { id: string; name: string; price_cents: number }[];
    },
  });
  const [selectedPlan, setSelectedPlan] = useState<Record<string, string>>({});
  const changePlan = useMutation({
    mutationFn: (vars: { subscriptionId: string; planId: string }) =>
      requestPlanChange({
        subscription_id: vars.subscriptionId,
        plan_id: vars.planId,
        code,
        contact,
      }),
    onSuccess: (result) => {
      const when = result.effective_at
        ? new Date(result.effective_at).toLocaleDateString("pt-BR")
        : null;
      toast.success(
        result.already
          ? "A troca de plano já estava agendada."
          : `Troca agendada${when ? ` para ${when}` : " para a próxima renovação"}. Os benefícios atuais seguem até lá.`,
      );
    },
    onError: (error: Error) => toast.error(error.message),
  });

  if (!isFetching && (!data || data.length === 0)) return null;

  return (
    <section className="mt-8 space-y-3">
      <h2 className="text-xl font-bold tracking-tight text-foreground inline-flex items-center gap-2">
        <CreditCard className="h-5 w-5" /> Minhas assinaturas
      </h2>
      {isFetching ? (
        <div className="skeleton h-20" />
      ) : (
        data!.map((sub) => (
          <div
            key={sub.id}
            className="card-elevated p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
          >
            <div className="min-w-0">
              <p className="font-semibold truncate">
                {sub.plan_name} · {sub.professional_business_name}
              </p>
              <p className="text-xs text-muted-foreground">
                {formatBRL(sub.plan_price_cents)} · {STATUS_LABEL[sub.status] ?? sub.status}
                {sub.current_period_end &&
                  ` · renova em ${new Date(sub.current_period_end).toLocaleDateString("pt-BR")}`}
              </p>
              {(() => {
                const rows = (benefits ?? []).filter((b) => b.subscription_id === sub.id);
                if (rows.length === 0) {
                  if (sub.status === "past_due") {
                    return (
                      <p className="mt-1 text-xs text-muted-foreground">
                        Pagamento pendente: os benefícios do ciclo já pago continuam válidos até a
                        regularização.
                      </p>
                    );
                  }
                  if (sub.status === "canceled" || sub.status === "unpaid") {
                    return (
                      <p className="mt-1 text-xs text-muted-foreground">
                        Assinatura encerrada: os benefícios deste ciclo não são mais concedidos.
                      </p>
                    );
                  }
                  return null;
                }
                return (
                  <ul className="mt-2 space-y-1">
                    {rows.map((b) => (
                      <li key={b.service_id} className="text-xs text-muted-foreground">
                        <span className="font-medium text-foreground">{b.service_name}</span>:{" "}
                        {b.remaining} de {b.quantity} disponíveis ({b.used} usados · {b.reserved}{" "}
                        reservados)
                        {b.remaining === 0 && " · esgotado neste ciclo"}
                      </li>
                    ))}
                  </ul>
                );
              })()}
            </div>
            <div className="flex flex-col gap-2 sm:items-end">
              <button
                type="button"
                onClick={() => portal.mutate(sub.id)}
                disabled={portal.isPending}
                className="btn-pill-outline inline-flex items-center justify-center gap-2 min-h-[44px] disabled:opacity-60"
              >
                {portal.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <ExternalLink className="h-4 w-4" />
                )}
                Gerenciar assinatura
              </button>
              {(sub.status === "active" || sub.status === "trialing") &&
                plans &&
                plans.length > 1 && (
                  <div className="flex items-center gap-2">
                    <select
                      aria-label={`Novo plano para ${sub.plan_name}`}
                      value={selectedPlan[sub.id] ?? ""}
                      onChange={(e) =>
                        setSelectedPlan((prev) => ({ ...prev, [sub.id]: e.target.value }))
                      }
                      className="min-h-[44px] rounded-xl border border-border bg-background px-3 text-sm"
                    >
                      <option value="">Trocar plano…</option>
                      {plans.map((plan) => (
                        <option key={plan.id} value={plan.id}>
                          {plan.name} · {formatBRL(plan.price_cents)}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={!selectedPlan[sub.id] || changePlan.isPending}
                      onClick={() =>
                        changePlan.mutate({
                          subscriptionId: sub.id,
                          planId: selectedPlan[sub.id]!,
                        })
                      }
                      className="btn-pill-outline min-h-[44px] px-4 disabled:opacity-60"
                    >
                      Agendar
                    </button>
                  </div>
                )}
            </div>
          </div>
        ))
      )}
    </section>
  );
}
