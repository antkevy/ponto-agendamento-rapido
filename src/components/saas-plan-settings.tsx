import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Check } from "lucide-react";
import { useSaasStatus } from "@/hooks/use-saas-status";
import { openSaasPortal, reconcileSaasCheckout, startSaasCheckout } from "@/lib/saas-api";

function brl(cents: number): string {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}
function dateBR(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString("pt-BR");
}

const STATUS_LABEL: Record<string, string> = {
  trialing: "Período grátis",
  active: "Ativa",
  past_due: "Pagamento em atraso",
  canceled: "Cancelada",
  expired: "Encerrada",
  pending: "Pendente",
};

/** Configurações > Plano do Zodyn: plano atual, trial/atraso, assinar/trocar, portal. */
export function SaasPlanSettings() {
  const { data, isLoading, isError } = useSaasStatus();
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [showPlans, setShowPlans] = useState(false);

  // Retorno do Checkout: o estado real vem do servidor/Stripe, nunca da
  // URL. Antes o toast de sucesso saía só pelo parâmetro `saas=success`
  // mesmo sem ativação gravada (webhook não chegou). Agora o servidor
  // reconcilia com a Stripe primeiro; só então confirma.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const result = params.get("saas");
    if (!result) return;
    const sessionId = params.get("session_id");
    params.delete("saas");
    params.delete("session_id");
    const qs = params.toString();
    window.history.replaceState({}, "", window.location.pathname + (qs ? `?${qs}` : ""));
    if (result === "success") {
      void (async () => {
        try {
          const reconciled = await reconcileSaasCheckout(sessionId);
          await qc.invalidateQueries({ queryKey: ["saas-status"] });
          if (reconciled.reconciled) {
            toast.success("Assinatura confirmada! Seu plano já está ativo.");
          } else {
            toast.info(
              "Pagamento recebido. A ativação pode levar alguns instantes — recarregue esta página se o plano não atualizar.",
            );
          }
        } catch {
          await qc.invalidateQueries({ queryKey: ["saas-status"] });
          toast.info(
            "Pagamento recebido. A ativação pode levar alguns instantes — recarregue esta página se o plano não atualizar.",
          );
        }
      })();
    } else if (result === "cancel") {
      toast.info("Checkout cancelado. Nenhuma cobrança foi feita.");
    }
  }, [qc]);

  async function subscribe(slug: string) {
    setBusy(slug);
    try {
      const result = await startSaasCheckout(slug);
      if (result.url) {
        // Checkout novo ou fatura da proration pendente: pagar lá.
        window.location.href = result.url;
        return;
      }
      await qc.invalidateQueries({ queryKey: ["saas-status"] });
      if (result.pending) {
        toast.info(
          "Troca pendente: conclua o pagamento da fatura para o novo plano valer. Até lá, seu plano atual continua ativo.",
        );
      } else if (result.already) {
        toast.info("Você já está neste plano.");
      } else {
        toast.success("Plano atualizado!");
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível assinar agora.");
    } finally {
      setBusy(null);
    }
  }

  async function portal() {
    setBusy("portal");
    try {
      const { url } = await openSaasPortal();
      window.location.href = url;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível abrir o portal.");
      setBusy(null);
    }
  }

  if (isLoading) {
    return (
      <div role="status" aria-label="Carregando plano" className="space-y-3">
        <div className="skeleton h-28 w-full !rounded-[18px]" aria-hidden />
        <div className="skeleton h-48 w-full !rounded-[18px]" aria-hidden />
      </div>
    );
  }
  if (isError || !data) {
    return (
      <section className="ui-card rounded-[1.75rem] p-4 sm:p-5">
        <h2 className="text-base font-bold tracking-tight text-foreground">Plano do Zodyn</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Não foi possível consultar seu plano agora. Recarregue a página em instantes.
        </p>
      </section>
    );
  }

  const { subscription, access, plans } = data;
  const trialEnd = dateBR(subscription.trialEndsAt);
  const periodEnd = dateBR(subscription.currentPeriodEnd);
  const currentPlan = plans.find((plan) => plan.slug === subscription.planSlug);

  return (
    <div className="space-y-4">
      {/* Card compacto do plano atual: nome, preço real do plano,
          status e Trocar (abre as opções abaixo). Sem preço inventado:
          se o plano atual não está na lista, o preço some. */}
      <section className="ui-card rounded-[1.75rem] p-4 sm:p-5" aria-label="Plano atual">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="break-words text-base font-bold leading-snug tracking-tight text-foreground">
              Plano {subscription.planName ?? "do Zodyn"}
              {currentPlan && (
                <span className="font-semibold tabular-nums text-muted-foreground">
                  {" · "}
                  {brl(currentPlan.monthlyPriceCents)}/mês
                </span>
              )}
            </h2>
            <p className="mt-0.5 break-words text-sm leading-snug text-muted-foreground">
              {STATUS_LABEL[subscription.status] ?? subscription.status}
              {subscription.status === "trialing" && trialEnd
                ? ` até ${trialEnd}`
                : periodEnd
                  ? ` · período até ${periodEnd}`
                  : ""}
            </p>
          </div>
          <span
            className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold ${
              access.allowed
                ? "bg-medal text-medal-foreground"
                : "bg-destructive text-destructive-foreground"
            }`}
          >
            {access.allowed ? "Acesso liberado" : "Acesso pausado"}
          </span>
          <button
            type="button"
            aria-expanded={showPlans}
            onClick={() => setShowPlans((v) => !v)}
            className="order-3 inline-flex min-h-[48px] w-full shrink-0 items-center justify-center rounded-full bg-foreground px-5 text-sm font-semibold text-background transition-opacity hover:opacity-90 sm:order-none sm:min-h-[44px] sm:w-auto"
          >
            {showPlans
              ? "Fechar planos"
              : subscription.hasStripeSubscription
                ? "Trocar de plano"
                : "Assinar plano"}
          </button>
        </div>
        <p className="mt-2 text-sm leading-relaxed text-foreground">{access.message}</p>
        {data.stripeModeLock ? (
          <p
            role="alert"
            className="mt-2 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-sm font-semibold text-foreground"
          >
            Stripe em modo de teste em produção: as cobranças estão bloqueadas até a chave live
            (sk_live_/rk_live_) ser configurada nos secrets do Worker.
          </p>
        ) : (
          data.testMode && (
            <p className="mt-1 text-xs text-muted-foreground">
              Ambiente de teste da Stripe: nenhuma cobrança real é feita nesta fase.
            </p>
          )
        )}
        {subscription.hasStripeSubscription && (
          <button
            type="button"
            onClick={portal}
            disabled={busy !== null}
            className="mt-3 inline-flex min-h-[48px] w-full items-center justify-center whitespace-normal rounded-full border border-border bg-card px-5 text-center text-sm font-semibold leading-snug text-foreground transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-50 sm:w-auto"
          >
            {busy === "portal" ? "Abrindo..." : "Gerenciar cobrança (cartão, faturas, cancelar)"}
          </button>
        )}
      </section>

      {showPlans && (
        <section aria-label="Planos disponíveis" className="grid gap-3 sm:grid-cols-2">
          {plans.map((plan) => {
            const current = plan.slug === subscription.planSlug;
            const isPaidCurrent =
              current && subscription.hasStripeSubscription && subscription.status === "active";
            return (
              <article
                key={plan.slug}
                className="ui-card flex flex-col rounded-[1.75rem] p-4 sm:p-5"
              >
                <h3 className="text-base font-bold tracking-tight text-foreground">{plan.name}</h3>
                {plan.description && (
                  <p className="mt-1 text-sm text-muted-foreground">{plan.description}</p>
                )}
                <p className="mt-3 text-2xl font-bold tracking-tight text-foreground">
                  {brl(plan.monthlyPriceCents)}
                  <span className="text-sm font-medium text-muted-foreground">/mês</span>
                </p>
                <p className="text-xs text-muted-foreground">
                  {plan.trialDays} dias grátis para começar.
                </p>
                <ul className="mt-3 flex-1 space-y-1.5">
                  {plan.features.map((feature) => (
                    <li key={feature} className="flex items-start gap-2 text-sm text-foreground">
                      <Check className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                      <span className="min-w-0">{feature}</span>
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  disabled={busy !== null || isPaidCurrent}
                  onClick={() => subscribe(plan.slug)}
                  className={`mt-4 inline-flex min-h-[48px] w-full items-center justify-center rounded-full px-5 text-sm font-semibold transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-50 ${
                    isPaidCurrent
                      ? "bg-muted text-muted-foreground"
                      : "bg-foreground text-background"
                  }`}
                >
                  {busy === plan.slug
                    ? "Abrindo checkout..."
                    : isPaidCurrent
                      ? "Plano atual"
                      : current
                        ? `Assinar o ${plan.name}`
                        : subscription.hasStripeSubscription
                          ? `Trocar para o ${plan.name}`
                          : `Assinar o ${plan.name}`}
                </button>
              </article>
            );
          })}
        </section>
      )}

      <p className="text-xs leading-relaxed text-muted-foreground">
        Pagamento por cartão, cobrado mensalmente pela Stripe. Atraso tem 7 dias de carência; depois
        disso o painel fica em leitura e a página pública pausa até regularizar. Cancele quando
        quiser pelo portal de cobrança — o acesso segue até o fim do período pago.
      </p>
    </div>
  );
}
