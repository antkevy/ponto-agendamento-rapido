/**
 * Decisões puras da reconciliação do checkout do SaaS (sem rede), para
 * teste unitário com payload mockado da Stripe.
 *
 * Contexto (2026-12-22): o checkout de teste pagou e voltou com
 * `saas=success`, mas o webhook da plataforma não gravou a ativação
 * (plano seguiu Essencial em trial, Pagamentos vazio) e o front mostrou
 * "Assinatura confirmada!" só pelo parâmetro da URL. A reconciliação no
 * retorno consulta a Stripe no servidor e ativa mesmo se o webhook
 * atrasar/falhar/não existir no sandbox.
 */

export type SaasCheckoutSessionLike = {
  id?: string;
  mode?: string | null;
  status?: string | null;
  payment_status?: string | null;
  client_reference_id?: string | null;
  metadata?: Record<string, string> | null;
  subscription?: string | { id?: string } | null;
};

export type SaasSubscriptionLike = {
  id: string;
  status: string;
  created?: number;
  metadata?: Record<string, string> | null;
  latest_invoice?: string | { id?: string } | null;
};

function idOf(value: string | { id?: string } | null | undefined): string | null {
  if (typeof value === "string") return value;
  return value?.id ?? null;
}

/**
 * A sessão só ativa o plano se for mesmo do SaaS, deste estabelecimento,
 * desta assinatura local e estiver paga/completa. Qualquer divergência
 * recusa (não ativa por sessão de outro tenant nem por URL forjada).
 */
export function validateSaasCheckoutSession(
  session: SaasCheckoutSessionLike,
  expected: { professionalId: string; subscriptionId: string },
): { ok: true; stripeSubscriptionId: string } | { ok: false; reason: string } {
  if (session.metadata?.kind !== "saas") {
    return { ok: false, reason: "sessao_nao_e_do_saas" };
  }
  if (session.mode !== "subscription") {
    return { ok: false, reason: "sessao_nao_e_assinatura" };
  }
  if (session.metadata?.professional_id !== expected.professionalId) {
    return { ok: false, reason: "sessao_de_outro_estabelecimento" };
  }
  const localId = session.metadata?.saas_subscription_id ?? session.client_reference_id;
  if (localId !== expected.subscriptionId) {
    return { ok: false, reason: "sessao_de_outra_assinatura" };
  }
  if (session.status !== "complete" || session.payment_status !== "paid") {
    return { ok: false, reason: "pagamento_nao_confirmado" };
  }
  const stripeSubscriptionId = idOf(session.subscription);
  if (!stripeSubscriptionId) {
    return { ok: false, reason: "sessao_sem_assinatura_stripe" };
  }
  return { ok: true, stripeSubscriptionId };
}

const RECONCILABLE_STATUSES = new Set(["active", "trialing", "past_due", "unpaid"]);

/**
 * Sem session_id (retorno antigo, success_url sem placeholder): escolhe
 * a assinatura Stripe mais recente do SaaS deste estabelecimento que
 * possa ativar o plano. Ignora metadata de outro tenant e status
 * encerrado/incompleto.
 */
export function pickSaasSubscriptionForPro(
  subscriptions: readonly SaasSubscriptionLike[],
  professionalId: string,
): SaasSubscriptionLike | null {
  const candidates = subscriptions.filter(
    (sub) =>
      sub.metadata?.kind === "saas" &&
      sub.metadata?.professional_id === professionalId &&
      RECONCILABLE_STATUSES.has(sub.status),
  );
  candidates.sort((a, b) => (b.created ?? 0) - (a.created ?? 0));
  return candidates[0] ?? null;
}

/** Status local a partir do status da fatura, p/ gravar saas_payments. */
export function paymentStatusForInvoice(
  invoiceStatus: string | null | undefined,
): "pending" | "confirmed" | "overdue" | null {
  switch (invoiceStatus) {
    case "paid":
      return "confirmed";
    case "open":
      return "pending";
    case "uncollectible":
      return "overdue";
    default:
      return null;
  }
}

export function latestInvoiceId(subscription: SaasSubscriptionLike): string | null {
  return idOf(subscription.latest_invoice);
}
