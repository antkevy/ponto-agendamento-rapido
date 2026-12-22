import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  isThinNotificationType,
  normalizeEventType,
  resolvePlatformThinEvent,
} from "../../src/lib/stripe-webhook-event.ts";

const PLATFORM = new Set([
  "checkout.session.completed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "invoice.paid",
  "invoice.payment_failed",
  "v2.core.account[configuration.customer].updated",
]);

const thinCheckout = {
  id: "evt_1UpJNnHzIiHJJNjF4pYgLVEx",
  type: "v1.checkout.session.completed",
  related_object: { id: "cs_test_a0Z70", type: "checkout.session" },
};

describe("isThinNotificationType / normalizeEventType", () => {
  test("thin v1 e v2 têm prefixo; snapshot clássico não", () => {
    assert.equal(isThinNotificationType("v1.checkout.session.completed"), true);
    assert.equal(isThinNotificationType("v2.core.account[configuration.customer].updated"), true);
    assert.equal(isThinNotificationType("checkout.session.completed"), false);
    assert.equal(isThinNotificationType(undefined), false);
  });

  test("normaliza só o prefixo v1.", () => {
    assert.equal(normalizeEventType("v1.invoice.paid"), "invoice.paid");
    assert.equal(
      normalizeEventType("v2.core.account[configuration.customer].updated"),
      "v2.core.account[configuration.customer].updated",
    );
    assert.equal(normalizeEventType("invoice.paid"), "invoice.paid");
  });
});

describe("resolvePlatformThinEvent", () => {
  test("thin v1 checkout vira evento completo processado (fetchEvent)", async () => {
    const resolution = await resolvePlatformThinEvent(
      thinCheckout,
      PLATFORM,
      async () => ({
        id: thinCheckout.id,
        type: "checkout.session.completed",
        account: null,
        data: {
          object: {
            id: "cs_test_a0Z70",
            mode: "subscription",
            metadata: { kind: "saas", plan_slug: "profissional" },
            subscription: "sub_123",
          },
        },
      }),
      async () => {
        throw new Error("não deveria buscar objeto relacionado");
      },
    );
    assert.equal(resolution.kind, "process");
    if (resolution.kind === "process") {
      assert.equal(resolution.type, "checkout.session.completed");
      assert.equal(resolution.event.type, "checkout.session.completed");
      assert.equal(resolution.event.data?.object?.id, "cs_test_a0Z70");
    }
  });

  test("thin v1 sem data.object no fetchEvent cai para o objeto relacionado", async () => {
    const resolution = await resolvePlatformThinEvent(
      { id: "evt_sub", type: "v1.customer.subscription.updated" },
      PLATFORM,
      async () => null,
      async () => ({ id: "sub_123", status: "active", metadata: { kind: "saas" } }),
    );
    assert.equal(resolution.kind, "process");
    if (resolution.kind === "process") {
      assert.equal(resolution.event.type, "customer.subscription.updated");
      assert.equal(resolution.event.data?.object?.id, "sub_123");
      assert.equal(resolution.event.account, null);
    }
  });

  test("thin v2 continua só registro, sem buscar objeto", async () => {
    const resolution = await resolvePlatformThinEvent(
      { id: "evt_v2", type: "v2.core.account[configuration.customer].updated" },
      PLATFORM,
      async () => {
        throw new Error("v2 não busca evento completo");
      },
      async () => {
        throw new Error("v2 não busca objeto relacionado");
      },
    );
    assert.deepEqual(resolution, {
      kind: "record-only",
      type: "v2.core.account[configuration.customer].updated",
    });
  });

  test("tipo thin fora da lista é ignorado", async () => {
    for (const type of [
      "v1.invoice.created",
      "v1.payment_intent.succeeded",
      "v2.billing.meter.created",
    ]) {
      const resolution = await resolvePlatformThinEvent(
        { id: "evt_x", type },
        PLATFORM,
        async () => {
          throw new Error("ignorado não busca");
        },
        async () => null,
      );
      assert.equal(resolution.kind, "ignored", type);
    }
  });

  test("thin v1 permitido sem objeto completo nem relacionado falha (retry)", async () => {
    await assert.rejects(
      resolvePlatformThinEvent(
        { id: "evt_sem_objeto", type: "v1.invoice.paid" },
        PLATFORM,
        async () => null,
        async () => null,
      ),
      /sem objeto completo/,
    );
  });
});
