import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  buildSaasCheckoutSessionParams,
  buildSaasPriceCreateParams,
  isUsableSaasPrice,
  saasPriceLookupKey,
} from "../../src/lib/saas-checkout-params.ts";

// Regressão do checkout quebrado em 2026-12-21: payment_method_types
// foi removido da API atual da Stripe (SDK 23) e derrubava a criação da
// sessão. Estes testes travam o payload montado no servidor.
const base = {
  priceId: "price_123",
  planSlug: "profissional",
  professionalId: "pro-1",
  subscriptionId: "sub-local-1",
  stripeCustomerId: null,
  email: "dono@exemplo.com",
  siteUrl: "https://agendai-br.lovable.app",
};

describe("buildSaasCheckoutSessionParams", () => {
  test("nenhum payment_method_types no payload (regressão SDK 23)", () => {
    const params = buildSaasCheckoutSessionParams(base) as Record<string, unknown>;
    assert.equal("payment_method_types" in params, false);
    assert.equal(params.ui_mode, "hosted_page");
    assert.deepEqual(params.allowed_payment_method_types, ["card"]);
    assert.equal(params.mode, "subscription");
  });

  test("preço, metadata e referência local corretos", () => {
    const params = buildSaasCheckoutSessionParams(base);
    assert.deepEqual(params.line_items, [{ price: "price_123", quantity: 1 }]);
    assert.equal(params.client_reference_id, "sub-local-1");
    assert.deepEqual(params.metadata, {
      kind: "saas",
      professional_id: "pro-1",
      plan_slug: "profissional",
      saas_subscription_id: "sub-local-1",
    });
    assert.deepEqual(params.subscription_data?.metadata, params.metadata);
  });

  test("success_url traz session_id p/ reconciliação no retorno", () => {
    const params = buildSaasCheckoutSessionParams(base);
    assert.match(params.success_url ?? "", /saas=success&session_id=\{CHECKOUT_SESSION_ID\}$/);
    assert.match(params.cancel_url ?? "", /saas=cancel$/);
  });

  test("cliente existente não manda customer_email; novo manda", () => {
    const existing = buildSaasCheckoutSessionParams({ ...base, stripeCustomerId: "cus_1" });
    assert.equal(existing.customer, "cus_1");
    assert.equal(existing.customer_email, undefined);
    const fresh = buildSaasCheckoutSessionParams(base);
    assert.equal(fresh.customer, undefined);
    assert.equal(fresh.customer_email, "dono@exemplo.com");
  });
});

describe("preço/lookup do SaaS", () => {
  test("lookup key por plano", () => {
    assert.equal(saasPriceLookupKey("essencial"), "agendai_saas_essencial_mensal");
    assert.equal(saasPriceLookupKey("profissional"), "agendai_saas_profissional_mensal");
  });

  test("params de criação do Price com valor do plano", () => {
    const params = buildSaasPriceCreateParams({
      plan: { slug: "profissional", monthly_price_cents: 5990 },
      productId: "prod_1",
      transferLookupKey: true,
    });
    assert.equal(params.unit_amount, 5990);
    assert.equal(params.currency, "brl");
    assert.deepEqual(params.recurring, { interval: "month" });
    assert.equal(params.lookup_key, "agendai_saas_profissional_mensal");
    assert.equal(params.transfer_lookup_key, true);
  });

  test("Price reusado só se valor/moeda/intervalo/ativo conferem", () => {
    const plan = { slug: "essencial", monthly_price_cents: 2990 };
    const good = {
      active: true,
      unit_amount: 2990,
      currency: "brl",
      recurring: { interval: "month" },
    } as never;
    assert.equal(isUsableSaasPrice(good, plan), true);
    assert.equal(isUsableSaasPrice({ ...good, unit_amount: 1990 } as never, plan), false);
    assert.equal(isUsableSaasPrice({ ...good, currency: "usd" } as never, plan), false);
    assert.equal(
      isUsableSaasPrice({ ...good, recurring: { interval: "year" } } as never, plan),
      false,
    );
    assert.equal(isUsableSaasPrice({ ...good, active: false } as never, plan), false);
    assert.equal(isUsableSaasPrice(undefined, plan), false);
  });
});
