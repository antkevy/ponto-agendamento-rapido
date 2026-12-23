import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  environmentMismatchMessage,
  isStripeAccountEnvironmentMismatch,
  isStripePermissionError,
  stripeKeyMode,
  stripeConnectErrorMessage,
  stripePermissionMessage,
  stripeErrorDetail,
} from "../../src/lib/stripe-connect-environment.ts";

describe("stripeKeyMode", () => {
  test("detecta live/teste sem expor a chave", () => {
    assert.equal(stripeKeyMode("rk_live_x"), "live");
    assert.equal(stripeKeyMode("sk_test_x"), "test");
    assert.equal(stripeKeyMode(undefined), "unknown");
  });
});

describe("isStripeAccountEnvironmentMismatch", () => {
  test("resource_missing de conta é mismatch", () => {
    assert.equal(
      isStripeAccountEnvironmentMismatch({
        code: "resource_missing",
        statusCode: 404,
        message: "No such account: 'acct_x'",
      }),
      true,
    );
    assert.equal(isStripeAccountEnvironmentMismatch({ message: "No such account: acct_x" }), true);
  });
  test("permissão e outros erros não são mismatch", () => {
    assert.equal(
      isStripeAccountEnvironmentMismatch({
        code: "api_key_expired",
        statusCode: 401,
        message: "Invalid API Key",
      }),
      false,
    );
    assert.equal(isStripeAccountEnvironmentMismatch(new Error("boom")), false);
    assert.equal(isStripeAccountEnvironmentMismatch(null), false);
  });
  test("mensagem live orienta reconectar", () => {
    assert.match(environmentMismatchMessage("live"), /ambiente de teste/);
  });
});

describe("isStripePermissionError", () => {
  test("403 permission_error da chave restrita é detectado", () => {
    assert.equal(isStripePermissionError({ type: "permission_error", statusCode: 403 }), true);
    assert.equal(isStripePermissionError({ statusCode: 403 }), true);
    assert.equal(isStripePermissionError({ raw: { type: "permission_error" } }), true);
  });
  test("outros erros não são permissão", () => {
    assert.equal(isStripePermissionError({ statusCode: 404, code: "resource_missing" }), false);
    assert.equal(isStripePermissionError(new Error("boom")), false);
    assert.equal(isStripePermissionError(null), false);
  });
  test("mensagem orienta liberar permissão na chave", () => {
    assert.match(stripePermissionMessage(), /Accounts e Account Links em Escrita/);
  });
});

test("mensagem de erro Connect é acionável por causa", () => {
  assert.match(
    stripeConnectErrorMessage({ type: "permission_error", statusCode: 403 }),
    /Accounts e Account Links/,
  );
  assert.match(stripeConnectErrorMessage({ statusCode: 401 }), /inválida ou expirou/);
  assert.match(stripeConnectErrorMessage({ statusCode: 429 }), /limitou/);
  assert.doesNotMatch(stripeConnectErrorMessage(new Error("x")), /temporariamente indisponível/);
});

test("detalhe Stripe mostra código e request sem segredo", () => {
  const e = {
    type: "permission_error",
    statusCode: 403,
    code: "account_invalid",
    requestId: "req_abc123",
  };
  assert.equal(
    stripeErrorDetail(e),
    " (Stripe: 403, account_invalid, permission_error, req_abc123)",
  );
  assert.match(stripeConnectErrorMessage(e), /req_abc123/);
  assert.equal(stripeErrorDetail(new Error("x")), "");
  assert.doesNotMatch(stripeErrorDetail({ code: "rk_live_secret" }), /secret/);
});

test("retrieve da conta salva com 400 é mismatch, não erro de parâmetro", async () => {
  const { isStripeAccountRetrieveMismatch } = await import(
    "../../src/lib/stripe-connect-environment.ts"
  );
  assert.equal(
    isStripeAccountRetrieveMismatch({
      type: "StripeInvalidRequestError",
      statusCode: 400,
      requestId: "req_ZWMLuXEm5gMmXC",
      message: "The account acct_x is not connected to your platform",
    }),
    true,
  );
  assert.equal(isStripeAccountRetrieveMismatch({ statusCode: 401 }), false);
  assert.equal(isStripeAccountRetrieveMismatch({ statusCode: 429 }), false);
  assert.equal(isStripeAccountRetrieveMismatch(new Error("boom")), false);
});

test("mensagem original da Stripe aparece no detalhe", () => {
  const detail = stripeErrorDetail({
    type: "StripeInvalidRequestError",
    statusCode: 400,
    requestId: "req_abc123",
    message: "No such account: acct_secret123",
  });
  assert.match(detail, /No such account/);
  assert.doesNotMatch(detail, /acct_secret123/);
});
