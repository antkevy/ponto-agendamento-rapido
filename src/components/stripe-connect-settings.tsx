import { useMutation, useQuery } from "@tanstack/react-query";
import { CreditCard, ExternalLink, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { getStripeConnectStatus, startStripeOnboarding } from "@/lib/stripe-api";
import { HelpLabel, HelpTip } from "@/components/help-tip";

/** Configuração da conta Connect do estabelecimento (direct charges). */
export function StripeConnectSettings() {
  const { data, isLoading, isError, error, refetch, isRefetching } = useQuery({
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
    <div className="card-elevated space-y-5 p-5 sm:p-6">
      <div className="flex items-center gap-2">
        <CreditCard className="h-5 w-5 ui-icon-color" />
        <h3 className="text-lg font-bold tracking-tight">
          <HelpLabel
            label="Stripe Connect"
            className="text-lg font-bold tracking-tight"
            purpose="conecta sua conta para receber planos e sinal via Pix direto nela, sem comissão do Agendaí sobre as vendas."
            how="toque em Conectar com Stripe e complete o cadastro na página segura da Stripe com seus dados e conta bancária."
          />
        </h3>
      </div>
      <p className="text-xs text-muted-foreground -mt-3">
        Seus clientes assinam planos diretamente com seu estabelecimento. A Agendaí não cobra
        comissão sobre suas vendas; nenhum dado de cartão fica no nosso banco.
      </p>

      {isLoading ? (
        <div
          className="skeleton h-20 !rounded-3xl"
          role="status"
          aria-label="Consultando o Stripe"
        />
      ) : isError ? (
        <div className="space-y-3">
          <p role="alert" className="text-sm text-destructive">
            {error instanceof Error && error.message
              ? error.message
              : "Não foi possível consultar o Stripe agora."}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void refetch()}
              disabled={isRefetching}
              className="btn-pill-outline inline-flex min-h-[48px] items-center gap-2 rounded-full px-5 disabled:opacity-60"
            >
              {isRefetching ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Tentar de novo
            </button>
            <button
              type="button"
              onClick={() => onboarding.mutate()}
              disabled={onboarding.isPending}
              className="btn-brand inline-flex min-h-[48px] items-center justify-center gap-2 rounded-full px-5 disabled:opacity-60"
            >
              {onboarding.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ExternalLink className="h-4 w-4" />
              )}
              Conectar com Stripe
            </button>
          </div>
        </div>
      ) : !data?.connected ? (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            {data?.needsReconnect
              ? (data.message ??
                "Sua conta Stripe foi criada em outro ambiente. Conecte novamente para continuar.")
              : "Sua conta ainda não foi conectada. O onboarding é hospedado e seguro."}
          </p>
          <button
            type="button"
            onClick={() => onboarding.mutate()}
            disabled={onboarding.isPending}
            className="btn-brand inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full px-5 disabled:opacity-60 sm:w-auto"
          >
            {onboarding.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <ExternalLink className="h-4 w-4" />
            )}
            {data?.needsReconnect ? "Conectar conta real" : "Conectar com Stripe"}
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
                active ? "bg-success/10 text-success" : "bg-warning/10 text-warning"
              }`}
            >
              <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-current" />
              {active ? "Conta ativa" : "Onboarding pendente"}
            </span>
            <button
              type="button"
              onClick={() => onboarding.mutate()}
              disabled={onboarding.isPending}
              className="btn-pill-outline inline-flex min-h-[44px] items-center gap-2 rounded-full px-4 disabled:opacity-60"
            >
              {onboarding.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ExternalLink className="h-4 w-4" />
              )}
              {active ? "Abrir painel Stripe" : "Continuar onboarding"}
            </button>
          </div>

          <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <HelpLabel
              label="Taxa do Agendaí por fatura"
              className="text-sm text-muted-foreground"
              purpose="valor que o Agendaí descontaria de cada fatura de assinatura paga pelo cliente."
              how="não precisa preencher: é somente leitura e hoje está em R$ 0,00. As taxas da Stripe são cobradas à parte, na sua conta."
            />
            <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-semibold tabular-nums text-foreground">
              {((data.applicationFeeAmount ?? 0) / 100).toLocaleString("pt-BR", {
                style: "currency",
                currency: "BRL",
              })}
            </span>
            <span className="text-xs">somente leitura</span>
          </p>
        </div>
      )}
    </div>
  );
}
