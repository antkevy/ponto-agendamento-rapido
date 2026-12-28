import type Stripe from "stripe";

/**
 * Montagem pura dos parâmetros do checkout/preço do SaaS (sem chamada de
 * rede), extraída de `saas-billing.server.ts` para teste unitário de
 * regressão — foi um parâmetro removido da API da Stripe
 * (`payment_method_types`) que quebrou o checkout sem ninguém ver.
 *
 * Só tipos da Stripe são importados; em runtime este módulo não depende
 * do SDK nem de segredo, então pode ser testado isolado.
 */

/** Lookup key do Price mensal do plano na Stripe da plataforma. */
export function saasPriceLookupKey(planSlug: string): string {
  return `agendai_saas_${planSlug}_mensal`;
}

type SaasPlanForPrice = {
  slug: string;
  monthly_price_cents: number;
};

/**
 * Preço cobrável do período, fail-closed: anual sem preço definido
 * (null/0) ou qualquer valor <= 0 lança em vez de criar Price de
 * R$ 0 na Stripe. Quem ligar o anual define o preço antes.
 */
export function saasPriceCentsForPeriod(
  plan: { monthlyPriceCents: number; annualPriceCents: number | null },
  period: "monthly" | "annual",
): number {
  const cents = period === "annual" ? plan.annualPriceCents : plan.monthlyPriceCents;
  if (cents === null || !Number.isInteger(cents) || cents <= 0) {
    throw new Error(`Preço ${period === "annual" ? "anual" : "mensal"} do plano não definido.`);
  }
  return cents;
}

/** Um Price existente só é reusado se valor/moeda/intervalo conferem. */
export function isUsableSaasPrice(
  price: Stripe.Price | undefined,
  plan: SaasPlanForPrice,
): price is Stripe.Price {
  return Boolean(
    price &&
    price.active &&
    plan.monthly_price_cents > 0 &&
    price.unit_amount === plan.monthly_price_cents &&
    price.currency === "brl" &&
    price.recurring?.interval === "month",
  );
}

export function buildSaasPriceCreateParams(input: {
  plan: SaasPlanForPrice;
  productId: string;
  /** Já existia Price com a lookup_key (valor antigo): transfere p/ o novo. */
  transferLookupKey: boolean;
}): Stripe.PriceCreateParams {
  return {
    product: input.productId,
    currency: "brl",
    unit_amount: saasPriceCentsForPeriod(
      { monthlyPriceCents: input.plan.monthly_price_cents, annualPriceCents: null },
      "monthly",
    ),
    recurring: { interval: "month" },
    lookup_key: saasPriceLookupKey(input.plan.slug),
    transfer_lookup_key: input.transferLookupKey,
    metadata: { kind: "saas", plan_slug: input.plan.slug },
  };
}

export function buildSaasCheckoutSessionParams(input: {
  priceId: string;
  planSlug: string;
  professionalId: string;
  /** ID local da assinatura (saas_subscriptions.id). */
  subscriptionId: string;
  stripeCustomerId: string | null | undefined;
  email: string | null | undefined;
  /** Origem do site, sem barra final. */
  siteUrl: string;
}): Stripe.Checkout.SessionCreateParams {
  const metadata = {
    kind: "saas",
    professional_id: input.professionalId,
    plan_slug: input.planSlug,
    saas_subscription_id: input.subscriptionId,
  };
  return {
    mode: "subscription",
    // Mesmo padrão provado dos planos do estabelecimento (stripe-billing):
    // a API atual (SDK v23) não aceita payment_method_types no Checkout e
    // o modo hospedado é ui_mode "hosted_page". Métodos vêm da config da
    // conta da plataforma no Dashboard (cartão p/ assinatura recorrente;
    // Pix não sustenta cobrança recorrente automática).
    ui_mode: "hosted_page",
    allowed_payment_method_types: ["card"],
    line_items: [{ price: input.priceId, quantity: 1 }],
    customer: input.stripeCustomerId ?? undefined,
    customer_email: input.stripeCustomerId ? undefined : (input.email ?? undefined),
    client_reference_id: input.subscriptionId,
    metadata,
    subscription_data: { metadata },
    // session_id p/ reconciliação no retorno: o front chama
    // POST /api/saas/reconcile-checkout e o servidor confirma na Stripe
    // antes de dizer "assinatura confirmada" (webhook pode atrasar).
    success_url: `${input.siteUrl}/app/configuracoes?tab=plano&saas=success&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${input.siteUrl}/app/configuracoes?tab=plano&saas=cancel`,
    locale: "pt-BR",
  };
}
