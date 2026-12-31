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
            purpose="conecta sua conta Stripe para você receber planos, sinal e produtos direto nela."
            how="toque em Conectar com Stripe e complete o cadastro na página segura da Stripe com seus dados e conta bancária."
          />
        </h3>
      </div>
      <p className="text-xs text-muted-foreground -mt-3">
        Receba planos, sinal e produtos direto na sua conta Stripe.
      </p>

      {isLoading ? (
        <div
          className="skeleton h-20 !rounded-[18px]"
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
              className="btn-pill-outline inline-flex min-h-[48px] items-center gap-2 panel-btn px-5 disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-50"
            >
              {isRefetching ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Tentar de novo
            </button>
            <button
              type="button"
              onClick={() => onboarding.mutate()}
              disabled={onboarding.isPending}
              className="btn-brand inline-flex min-h-[48px] items-center justify-center gap-2 panel-btn px-5 disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-50"
            >
              {onboarding.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ExternalLink className="h-4 w-4" />
              )}
              {onboarding.isPending ? "Abrindo a Stripe…" : "Conectar com Stripe"}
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
            className="btn-brand inline-flex min-h-[48px] w-full items-center justify-center gap-2 panel-btn px-5 disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-50 sm:w-auto"
          >
            {onboarding.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <ExternalLink className="h-4 w-4" />
            )}
            {onboarding.isPending
              ? "Abrindo a Stripe…"
              : data?.needsReconnect
                ? "Conectar conta real"
                : "Conectar com Stripe"}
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
              className="btn-pill-outline inline-flex min-h-[48px] w-full items-center justify-center gap-2 panel-btn px-4 sm:w-auto disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-50"
            >
              {onboarding.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ExternalLink className="h-4 w-4" />
              )}
              {onboarding.isPending
                ? "Abrindo a Stripe…"
                : active
                  ? "Abrir painel Stripe"
                  : "Continuar onboarding"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
