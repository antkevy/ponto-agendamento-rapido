import { useMutation, useQuery } from "@tanstack/react-query";
import { CreditCard, ExternalLink, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { getStripeConnectStatus, startStripeOnboarding } from "@/lib/stripe-api";

/** Configuração da conta Connect do estabelecimento (direct charges). */
export function StripeConnectSettings() {
  const { data, isLoading, isError } = useQuery({
    queryKey: ["stripe-connect-status"],
    queryFn: getStripeConnectStatus,
    retry: 1,
  });

  const onboarding = useMutation({
    mutationFn: () => startStripeOnboarding({ entity_type: "individual" }),
    onSuccess: ({ url }) => {
      window.location.href = url;
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const active = Boolean(data?.chargesEnabled);

  return (
    <div className="card-elevated p-6 space-y-5">
      <div className="flex items-center gap-2">
        <CreditCard className="h-5 w-5 ui-icon-color" />
        <h3 className="text-lg font-bold tracking-tight">Stripe Connect</h3>
      </div>
      <p className="text-xs text-muted-foreground -mt-3">
        Seus clientes assinam planos diretamente com seu estabelecimento. A Agendaí não cobra
        comissão sobre suas vendas; nenhum dado de cartão fica no nosso banco.
      </p>

      {isLoading ? (
        <div className="skeleton h-20" />
      ) : isError ? (
        <p role="alert" className="text-sm text-destructive">
          Não foi possível consultar o Stripe. Verifique a configuração do Worker.
        </p>
      ) : !data?.connected ? (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            Sua conta ainda não foi conectada. O onboarding é hospedado e seguro.
          </p>
          <button
            type="button"
            onClick={() => onboarding.mutate()}
            disabled={onboarding.isPending}
            className="btn-brand inline-flex items-center gap-2 disabled:opacity-60"
          >
            {onboarding.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <ExternalLink className="h-4 w-4" />
            )}
            Conectar com Stripe
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold ${
                active ? "bg-success/10 text-success" : "bg-warning/10 text-warning"
              }`}
            >
              {active ? "Conta ativa" : "Onboarding pendente"}
            </span>
            <button
              type="button"
              onClick={() => onboarding.mutate()}
              disabled={onboarding.isPending}
              className="btn-pill-outline inline-flex items-center gap-2 min-h-[44px] disabled:opacity-60"
            >
              {onboarding.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ExternalLink className="h-4 w-4" />
              )}
              {active ? "Abrir painel Stripe" : "Continuar onboarding"}
            </button>
          </div>

          <p className="text-sm text-muted-foreground">
            Taxa do Agendaí por fatura:{" "}
            <span className="font-semibold text-foreground">
              {((data.applicationFeeAmount ?? 0) / 100).toLocaleString("pt-BR", {
                style: "currency",
                currency: "BRL",
              })}
            </span>{" "}
            (somente leitura)
          </p>
        </div>
      )}
    </div>
  );
}
