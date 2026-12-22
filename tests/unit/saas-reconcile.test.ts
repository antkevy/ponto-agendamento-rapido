import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  latestInvoiceId,
  paymentStatusForInvoice,
  pickSaasSubscriptionForPro,
  validateSaasCheckoutSession,
} from "../../src/lib/saas-reconcile.ts";

// Payloads mockados no formato da Stripe (checkout pago do Profissional
// que não ativou via webhook em 2026-12-22).
const expected = { professionalId: "pro-1", subscriptionId: "sub-local-1" };
const paidSession = {
  id: "cs_test_123",
  mode: "subscription",
  status: "complete",
  payment_status: "paid",
  client_reference_id: "sub-local-1",
  metadata: {
    kind: "saas",
    professional_id: "pro-1",
    plan_slug: "profissional",
    saas_subscription_id: "sub-local-1",
  },
  subscription: "sub_stripe_1",
};

describe("validateSaasCheckoutSession", () => {
  test("sessão paga do SaaS deste estabelecimento valida e devolve a assinatura", () => {
    assert.deepEqual(validateSaasCheckoutSession(paidSession, expected), {
      ok: true,
      stripeSubscriptionId: "sub_stripe_1",
    });
  });

  test("sessão de outro estabelecimento recusa", () => {
    const other = {
      ...paidSession,
      metadata: { ...paidSession.metadata, professional_id: "pro-2" },
    };
    assert.equal(validateSaasCheckoutSession(other, expected).ok, false);
  });

  test("sessão fora do SaaS recusa", () => {
    const other = { ...paidSession, metadata: { ...paidSession.metadata, kind: "planos" } };
    assert.equal(validateSaasCheckoutSession(other, expected).ok, false);
  });

  test("pagamento não confirmado recusa", () => {
    assert.equal(
      validateSaasCheckoutSession({ ...paidSession, payment_status: "unpaid" }, expected).ok,
      false,
    );
    assert.equal(
      validateSaasCheckoutSession({ ...paidSession, status: "open" }, expected).ok,
      false,
    );
  });

  test("subscription expandida (objeto) também resolve o id", () => {
    const expanded = { ...paidSession, subscription: { id: "sub_stripe_9" } };
    assert.deepEqual(validateSaasCheckoutSession(expanded, expected), {
      ok: true,
      stripeSubscriptionId: "sub_stripe_9",
    });
  });
});

describe("pickSaasSubscriptionForPro (retorno sem session_id)", () => {
  const subs = [
    {
      id: "sub_old",
      status: "canceled",
      created: 300,
      metadata: { kind: "saas", professional_id: "pro-1" },
    },
    {
      id: "sub_other_tenant",
      status: "active",
      created: 400,
      metadata: { kind: "saas", professional_id: "pro-2" },
    },
    {
      id: "sub_active",
      status: "active",
      created: 200,
      metadata: { kind: "saas", professional_id: "pro-1", plan_slug: "profissional" },
      latest_invoice: "in_123",
    },
    {
      id: "sub_not_saas",
      status: "active",
      created: 500,
      metadata: { kind: "planos", professional_id: "pro-1" },
    },
  ];

  test("escolhe a ativa do SaaS deste estabelecimento, ignorando as demais", () => {
    assert.equal(pickSaasSubscriptionForPro(subs, "pro-1")?.id, "sub_active");
  });

  test("sem candidata retorna null", () => {
    assert.equal(pickSaasSubscriptionForPro(subs, "pro-9"), null);
    assert.equal(pickSaasSubscriptionForPro([], "pro-1"), null);
  });

  test("latest_invoice resolve id p/ gravar pagamento", () => {
    assert.equal(latestInvoiceId(subs[2]), "in_123");
    assert.equal(latestInvoiceId({ id: "x", status: "active" }), null);
  });
});

describe("paymentStatusForInvoice", () => {
  test("mapeia status da fatura", () => {
    assert.equal(paymentStatusForInvoice("paid"), "confirmed");
    assert.equal(paymentStatusForInvoice("open"), "pending");
    assert.equal(paymentStatusForInvoice("uncollectible"), "overdue");
    assert.equal(paymentStatusForInvoice("void"), null);
    assert.equal(paymentStatusForInvoice(null), null);
  });
});
