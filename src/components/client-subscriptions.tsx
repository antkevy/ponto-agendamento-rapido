import { useMutation, useQuery } from "@tanstack/react-query";
import { CreditCard, ExternalLink, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { openCustomerPortal } from "@/lib/stripe-api";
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
            </div>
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
          </div>
        ))
      )}
    </section>
  );
}
