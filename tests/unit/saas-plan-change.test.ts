import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  buildSaasPlanChangeParams,
  decideSaasCheckoutAction,
  isLiveStripeSubscriptionStatus,
  isPlanChangeApplied,
  planSlugFromStripePrice,
  saasCheckoutIdempotencyKey,
  saasPlanChangeIdempotencyKey,
} from "../../src/lib/saas-plan-change.ts";

describe("decideSaasCheckoutAction (C-10: status da Stripe manda)", () => {
  const base = {
    currentPlanSlug: "essencial",
    targetPlanSlug: "profissional",
    hasPendingUpdate: false,
  };

  test("sem assinatura Stripe viva abre checkout (trial -> assinatura)", () => {
    assert.deepEqual(decideSaasCheckoutAction({ ...base, stripeStatus: null }), {
      action: "open_checkout",
    });
  });

  test("assinatura encerrada na Stripe pode reassinar via checkout", () => {
    for (const stripeStatus of ["canceled", "incomplete_expired"]) {
      assert.deepEqual(decideSaasCheckoutAction({ ...base, stripeStatus }), {
        action: "open_checkout",
      });
    }
  });

  test("ativa em outro plano troca o preço, nunca abre segundo checkout", () => {
    for (const stripeStatus of ["active", "trialing", "past_due"]) {
      assert.deepEqual(decideSaasCheckoutAction({ ...base, stripeStatus }), {
        action: "change_price",
      });
    }
  });

  test("já no plano alvo não cobra de novo", () => {
    assert.deepEqual(
      decideSaasCheckoutAction({
        stripeStatus: "active",
        currentPlanSlug: "profissional",
        targetPlanSlug: "profissional",
        hasPendingUpdate: false,
      }),
      { action: "already_on_plan" },
    );
  });

  test("mesmo plano em atraso manda regularizar, não finge sucesso", () => {
    assert.deepEqual(
      decideSaasCheckoutAction({
        stripeStatus: "past_due",
        currentPlanSlug: "essencial",
        targetPlanSlug: "essencial",
        hasPendingUpdate: false,
      }),
      { action: "blocked", reason: "past_due_same_plan" },
    );
  });

  test("troca pendente de pagamento não gera outra troca", () => {
    assert.deepEqual(
      decideSaasCheckoutAction({ ...base, stripeStatus: "past_due", hasPendingUpdate: true }),
      { action: "pending_update" },
    );
  });

  test("status que ainda pode cobrar bloqueia checkout duplicado", () => {
    assert.deepEqual(decideSaasCheckoutAction({ ...base, stripeStatus: "incomplete" }), {
      action: "blocked",
      reason: "incomplete",
    });
    assert.deepEqual(decideSaasCheckoutAction({ ...base, stripeStatus: "unpaid" }), {
      action: "blocked",
      reason: "unpaid",
    });
    assert.deepEqual(decideSaasCheckoutAction({ ...base, stripeStatus: "paused" }), {
      action: "blocked",
      reason: "paused",
    });
  });

  test("status desconhecido bloqueia (fail-closed)", () => {
    assert.deepEqual(decideSaasCheckoutAction({ ...base, stripeStatus: "algo_novo" }), {
      action: "blocked",
      reason: "unknown_status",
    });
  });

  test("isLiveStripeSubscriptionStatus cobre vivos e encerrados", () => {
    for (const status of ["active", "trialing", "past_due", "unpaid", "paused", "incomplete"]) {
      assert.equal(isLiveStripeSubscriptionStatus(status), true, status);
    }
    for (const status of ["canceled", "incomplete_expired", null, undefined, ""]) {
      assert.equal(isLiveStripeSubscriptionStatus(status), false, String(status));
    }
  });
});

describe("buildSaasPlanChangeParams (não grava plano antes de pagar)", () => {
  test("cobra proration na hora e só aplica se pagar, sem metadata", () => {
    const params = buildSaasPlanChangeParams({ itemId: "si_123", priceId: "price_pro" });
    assert.deepEqual(params.items, [{ id: "si_123", price: "price_pro" }]);
    assert.equal(params.proration_behavior, "always_invoice");
    assert.equal(params.payment_behavior, "pending_if_incomplete");
    // metadata.plan_slug novo antes de pagar promoveria via webhook.
    assert.equal(params.metadata, undefined);
  });

  test("troca só está aplicada sem pending_update e com preço novo vigente", () => {
    assert.equal(
      isPlanChangeApplied({
        hasPendingUpdate: false,
        currentPriceId: "price_pro",
        targetPriceId: "price_pro",
      }),
      true,
    );
    assert.equal(
      isPlanChangeApplied({
        hasPendingUpdate: true,
        currentPriceId: "price_pro",
        targetPriceId: "price_pro",
      }),
      false,
    );
    assert.equal(
      isPlanChangeApplied({
        hasPendingUpdate: false,
        currentPriceId: "price_ess",
        targetPriceId: "price_pro",
      }),
      false,
    );
  });
});

describe("planSlugFromStripePrice (plano = Price vigente)", () => {
  const plans = [
    { slug: "essencial", stripe_price_id: "price_ess" },
    { slug: "profissional", stripe_price_id: "price_pro" },
  ];

  test("deriva do lookup_key", () => {
    assert.equal(
      planSlugFromStripePrice(
        { id: "price_x", lookup_key: "agendai_saas_profissional_mensal" },
        plans,
      ),
      "profissional",
    );
    assert.equal(
      planSlugFromStripePrice(
        { id: "price_x", lookup_key: "agendai_saas_essencial_mensal" },
        plans,
      ),
      "essencial",
    );
  });

  test("sem lookup_key reconhecível, usa stripe_price_id gravado", () => {
    assert.equal(
      planSlugFromStripePrice({ id: "price_pro", lookup_key: null }, plans),
      "profissional",
    );
    assert.equal(
      planSlugFromStripePrice({ id: "price_pro", lookup_key: "outro" }, plans),
      "profissional",
    );
  });

  test("preço desconhecido não inventa plano", () => {
    assert.equal(
      planSlugFromStripePrice({ id: "price_z", lookup_key: "agendai_saas_anual" }, plans),
      null,
    );
    assert.equal(planSlugFromStripePrice(null, plans), null);
    assert.equal(planSlugFromStripePrice(undefined, plans), null);
  });
});

describe("idempotency keys determinísticas", () => {
  const checkout = {
    professionalId: "pro-1",
    subscriptionId: "sub-local-1",
    planSlug: "profissional",
    priceId: "price_pro",
    stripeCustomerId: "cus_1",
    email: "dono@exemplo.com",
    cycleMarker: "2027-01-04T00:00:00.000Z",
  };

  test("checkout: mesma entrada, mesma chave (duplo clique/retry)", () => {
    assert.equal(saasCheckoutIdempotencyKey(checkout), saasCheckoutIdempotencyKey({ ...checkout }));
  });

  test("checkout: plano, preço, customer ou ciclo diferentes mudam a chave", () => {
    const key = saasCheckoutIdempotencyKey(checkout);
    assert.notEqual(saasCheckoutIdempotencyKey({ ...checkout, planSlug: "essencial" }), key);
    assert.notEqual(saasCheckoutIdempotencyKey({ ...checkout, priceId: "price_novo" }), key);
    assert.notEqual(saasCheckoutIdempotencyKey({ ...checkout, stripeCustomerId: "cus_2" }), key);
    assert.notEqual(
      saasCheckoutIdempotencyKey({ ...checkout, cycleMarker: "2027-02-04T00:00:00.000Z" }),
      key,
    );
    assert.notEqual(saasCheckoutIdempotencyKey({ ...checkout, professionalId: "pro-2" }), key);
  });

  test("checkout sem customer: e-mail entra na chave", () => {
    const semCustomer = { ...checkout, stripeCustomerId: null };
    assert.notEqual(
      saasCheckoutIdempotencyKey(semCustomer),
      saasCheckoutIdempotencyKey({ ...semCustomer, email: "outro@exemplo.com" }),
    );
  });

  const change = {
    stripeSubscriptionId: "sub_stripe_1",
    itemId: "si_1",
    fromPriceId: "price_ess",
    toPriceId: "price_pro",
    latestInvoiceId: "in_1",
  };

  test("troca: mesma entrada, mesma chave", () => {
    assert.equal(saasPlanChangeIdempotencyKey(change), saasPlanChangeIdempotencyKey({ ...change }));
  });

  test("troca: fatura nova (troca anterior aplicada) muda a chave", () => {
    assert.notEqual(
      saasPlanChangeIdempotencyKey({ ...change, latestInvoiceId: "in_2" }),
      saasPlanChangeIdempotencyKey(change),
    );
    assert.notEqual(
      saasPlanChangeIdempotencyKey({ ...change, fromPriceId: "price_pro", toPriceId: "price_ess" }),
      saasPlanChangeIdempotencyKey(change),
    );
  });

  test("chaves cabem no limite da Stripe e têm prefixo legível", () => {
    assert.ok(saasCheckoutIdempotencyKey(checkout).startsWith("saas-checkout:"));
    assert.ok(saasPlanChangeIdempotencyKey(change).startsWith("saas-plan-change:"));
    assert.ok(saasCheckoutIdempotencyKey(checkout).length <= 255);
    assert.ok(saasPlanChangeIdempotencyKey(change).length <= 255);
  });
});
