import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  decideThinWebhookHandling,
  isStripeSignatureVerificationError,
  webhookHttpStatusForError,
} from "../../src/lib/stripe-webhook-event.ts";

describe("webhookHttpStatusForError (C-08)", () => {
  test("assinatura inválida na verificação é 400, não 500", () => {
    const signatureError = Object.assign(
      new Error("No signatures found matching the expected signature for payload"),
      { type: "StripeSignatureVerificationError" },
    );
    assert.equal(isStripeSignatureVerificationError(signatureError), true);
    assert.equal(webhookHttpStatusForError(signatureError, "verification"), 400);
  });

  test("timestamp fora da tolerância também é erro de assinatura (400)", () => {
    const error = new Error("Timestamp outside the tolerance zone");
    assert.equal(webhookHttpStatusForError(error, "verification"), 400);
  });

  test("erro de processamento de evento verificado continua 500 (retry)", () => {
    assert.equal(webhookHttpStatusForError(new Error("banco fora do ar"), "processing"), 500);
    // Mesmo um erro com cara de assinatura, se é do processamento, retenta.
    const error = Object.assign(new Error("signature verification failed"), {
      type: "StripeSignatureVerificationError",
    });
    assert.equal(webhookHttpStatusForError(error, "processing"), 500);
  });

  test("erro interno durante a verificação não vira 400", () => {
    assert.equal(webhookHttpStatusForError(new Error("crypto indisponível"), "verification"), 500);
    assert.equal(isStripeSignatureVerificationError(null), false);
    assert.equal(isStripeSignatureVerificationError(undefined), false);
    assert.equal(isStripeSignatureVerificationError("assinatura"), false);
  });
});

describe("decideThinWebhookHandling (C-08)", () => {
  test("thin no endpoint conectado só ignora depois de verificar", () => {
    assert.equal(decideThinWebhookHandling("connected"), "verify_then_ignore");
  });

  test("thin no endpoint da plataforma verifica e processa", () => {
    assert.equal(decideThinWebhookHandling("platform"), "verify_and_process");
  });
});
