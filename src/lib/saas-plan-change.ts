/**
 * Decisões puras da troca de plano / abertura de checkout do SaaS
 * (sem rede), para teste unitário.
 *
 * Correção C-10 (auditoria 2026-12-22). Antes, com assinatura ativa, o
 * servidor trocava o preço com create_prorations e já gravava o plano
 * novo no banco, sem esperar a proration ser paga: upgrade liberava o
 * Profissional na hora e, se o cartão falhasse, eram 7 dias de carência
 * com o plano maior (repetível). A decisão também usava só o status
 * LOCAL: se local estava canceled/pending/expired mas a assinatura na
 * Stripe seguia viva, abria um segundo Checkout para o mesmo customer
 * (risco de duas assinaturas cobrando). E nenhuma chamada tinha
 * idempotency key (duplo clique = sessões/trocas múltiplas).
 *
 * Desenho:
 * - Quem decide é o status NA STRIPE (buscado antes de qualquer
 *   checkout novo); status local defasado não abre checkout duplicado.
 * - Troca de preço usa proration_behavior=always_invoice +
 *   payment_behavior=pending_if_incomplete: a fatura da proration é
 *   gerada e cobrada na hora; se o pagamento falhar/exigir ação, a
 *   Stripe cria um pending_update e mantém o preço (e o plano) antigo
 *   até a fatura ser paga. Sem always_invoice não há fatura imediata e
 *   o pending_if_incomplete não segura nada.
 * - O plano local só muda quando o preço na Stripe muda de verdade:
 *   syncSubscription deriva o plano do Price vigente
 *   (planSlugFromStripePrice), nunca de metadata gravada antes de
 *   pagar. Por isso a troca NÃO atualiza metadata.plan_slug: ela fica
 *   com o plano antigo até a troca aplicar, e o Price é a verdade.
 * - Idempotency keys determinísticas: retry/duplo clique com os mesmos
 *   parâmetros devolve a resposta original da Stripe em vez de criar
 *   outra sessão/fatura; qualquer mudança real de parâmetro (plano,
 *   preço, fatura vigente) gera chave nova.
 */

import type Stripe from "stripe";

/** Hash síncrono estável (cyrb53) — só p/ compor idempotency key. */
function stableHash(input: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
}

/**
 * Chave da criação da Checkout Session. Inclui tudo que muda os
 * parâmetros da sessão (plano, preço, customer/e-mail) e um marco do
 * ciclo local (fim do período/trial): duplo clique e retry devolvem a
 * mesma sessão ainda aberta; sessão abandonada expira em 24h junto com
 * a chave na Stripe, então voltar depois abre uma nova normalmente.
 */
export function saasCheckoutIdempotencyKey(input: {
  professionalId: string;
  subscriptionId: string;
  planSlug: string;
  priceId: string;
  stripeCustomerId: string | null | undefined;
  email: string | null | undefined;
  cycleMarker: string | null | undefined;
}): string {
  const digest = stableHash(
    [
      input.professionalId,
      input.subscriptionId,
      input.planSlug,
      input.priceId,
      input.stripeCustomerId ?? "",
      input.stripeCustomerId ? "" : (input.email ?? ""),
      input.cycleMarker ?? "",
    ].join("|"),
  );
  return `saas-checkout:${input.professionalId}:${input.planSlug}:${digest}`;
}

/**
 * Chave da troca de preço. Inclui preço atual -> alvo e a fatura
 * vigente: retry da mesma troca (mesma fatura) não gera segunda
 * proration; depois que a troca aplica, a fatura vigente muda, então
 * trocar de volta e de novo no mesmo dia não colide com a chave antiga
 * (que a Stripe guardaria por 24h devolvendo a resposta velha).
 */
export function saasPlanChangeIdempotencyKey(input: {
  stripeSubscriptionId: string;
  itemId: string;
  fromPriceId: string;
  toPriceId: string;
  latestInvoiceId: string | null | undefined;
}): string {
  const digest = stableHash(
    [
      input.stripeSubscriptionId,
      input.itemId,
      input.fromPriceId,
      input.toPriceId,
      input.latestInvoiceId ?? "",
    ].join("|"),
  );
  return `saas-plan-change:${input.stripeSubscriptionId}:${digest}`;
}

/** Status Stripe que ainda cobram/podem cobrar: nunca abrir outro checkout. */
const LIVE_STRIPE_STATUSES = new Set([
  "active",
  "trialing",
  "past_due",
  "unpaid",
  "paused",
  "incomplete",
]);
/** Status em que trocar o preço na assinatura existente é o caminho. */
const CHANGEABLE_STRIPE_STATUSES = new Set(["active", "trialing", "past_due"]);
/** Status encerrados: pode abrir checkout novo (reassinar). */
const TERMINAL_STRIPE_STATUSES = new Set(["canceled", "incomplete_expired"]);

export function isLiveStripeSubscriptionStatus(status: string | null | undefined): boolean {
  return typeof status === "string" && LIVE_STRIPE_STATUSES.has(status);
}

export type SaasCheckoutDecision =
  | { action: "open_checkout" }
  | { action: "change_price" }
  | { action: "already_on_plan" }
  | { action: "pending_update" }
  | {
      action: "blocked";
      reason: "incomplete" | "unpaid" | "paused" | "past_due_same_plan" | "unknown_status";
    };

/**
 * Decide o que POST /api/saas/checkout faz, a partir do status NA
 * STRIPE (null = nenhuma assinatura Stripe viva encontrada).
 * Status desconhecido bloqueia (fail-closed): abrir checkout sem saber
 * se já existe assinatura cobrando é o erro que queremos evitar.
 */
export function decideSaasCheckoutAction(input: {
  stripeStatus: string | null | undefined;
  /** Plano do Price vigente na Stripe; null se não deu p/ derivar. */
  currentPlanSlug: string | null;
  targetPlanSlug: string;
  hasPendingUpdate: boolean;
}): SaasCheckoutDecision {
  const status = input.stripeStatus ?? null;
  if (status === null || TERMINAL_STRIPE_STATUSES.has(status)) {
    return { action: "open_checkout" };
  }
  if (CHANGEABLE_STRIPE_STATUSES.has(status)) {
    if (input.hasPendingUpdate) return { action: "pending_update" };
    if (input.currentPlanSlug !== null && input.currentPlanSlug === input.targetPlanSlug) {
      // Já está no plano, mas em atraso: o caminho é pagar a fatura
      // (portal), não fingir que está tudo certo nem abrir checkout.
      if (status === "past_due") return { action: "blocked", reason: "past_due_same_plan" };
      return { action: "already_on_plan" };
    }
    return { action: "change_price" };
  }
  if (status === "incomplete") return { action: "blocked", reason: "incomplete" };
  if (status === "unpaid") return { action: "blocked", reason: "unpaid" };
  if (status === "paused") return { action: "blocked", reason: "paused" };
  return { action: "blocked", reason: "unknown_status" };
}

const SAAS_PRICE_LOOKUP_RE = /^agendai_saas_(essencial|profissional)_mensal$/;

/**
 * Plano a partir do Price vigente na assinatura Stripe: lookup_key
 * primeiro, depois o stripe_price_id gravado no plano. É isto que faz
 * o plano local só mudar quando a troca de preço aplica de verdade
 * (pending_update mantém o Price antigo, logo o plano antigo).
 */
export function planSlugFromStripePrice(
  price: { id?: string | null; lookup_key?: string | null } | null | undefined,
  plans: readonly { slug: string; stripe_price_id?: string | null }[],
): string | null {
  if (!price) return null;
  const fromLookup = price.lookup_key ? SAAS_PRICE_LOOKUP_RE.exec(price.lookup_key) : null;
  if (fromLookup && plans.some((p) => p.slug === fromLookup[1])) return fromLookup[1];
  if (price.id) {
    const byId = plans.find((p) => p.stripe_price_id && p.stripe_price_id === price.id);
    if (byId) return byId.slug;
  }
  return null;
}

/**
 * Parâmetros da troca de preço. Sem metadata de propósito: gravar
 * plan_slug novo antes de pagar faria o webhook sincronizar o plano
 * novo mesmo com a troca pendente. O plano é derivado do Price.
 */
export function buildSaasPlanChangeParams(input: {
  itemId: string;
  priceId: string;
}): Stripe.SubscriptionUpdateParams {
  return {
    items: [{ id: input.itemId, price: input.priceId }],
    proration_behavior: "always_invoice",
    payment_behavior: "pending_if_incomplete",
    expand: ["latest_invoice"],
  };
}

/** A troca só está aplicada sem pending_update e com o Price novo vigente. */
export function isPlanChangeApplied(input: {
  hasPendingUpdate: boolean;
  currentPriceId: string | null | undefined;
  targetPriceId: string;
}): boolean {
  return !input.hasPendingUpdate && input.currentPriceId === input.targetPriceId;
}
