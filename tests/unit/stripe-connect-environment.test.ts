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
  const { isStripeAccountRetrieveMismatch } =
    await import("../../src/lib/stripe-connect-environment.ts");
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

describe("trava de modo produção=live (item 7)", () => {
  test("rk_test_ é reconhecido como teste", async () => {
    const { stripeKeyMode: mode } = await import("../../src/lib/stripe-connect-environment.ts");
    assert.equal(mode("rk_test_x"), "test");
    assert.equal(mode("rk_live_x"), "live");
  });

  test("produção detectada: build PROD/NODE_ENV fora de localhost; local nunca", async () => {
    const { isProductionRuntime } = await import("../../src/lib/stripe-connect-environment.ts");
    assert.equal(isProductionRuntime({ buildProd: true, hostname: "zodyn.lovable.app" }), true);
    assert.equal(
      isProductionRuntime({ nodeEnv: "production", hostname: "zodyn.lovable.app" }),
      true,
    );
    // Dev local: build dev ou hostname local (mesmo com build PROD/preview).
    assert.equal(isProductionRuntime({ buildProd: false, hostname: "localhost" }), false);
    assert.equal(isProductionRuntime({ buildProd: true, hostname: "localhost" }), false);
    assert.equal(isProductionRuntime({ buildProd: true, hostname: "127.0.0.1" }), false);
    assert.equal(
      isProductionRuntime({ buildProd: false, nodeEnv: "development", hostname: "192.168.0.10" }),
      false,
    );
    // APP_ENV explícito manda nos dois sentidos, mas não vence localhost.
    assert.equal(
      isProductionRuntime({ buildProd: false, hostname: "exemplo.com", appEnv: "production" }),
      true,
    );
    assert.equal(
      isProductionRuntime({ buildProd: true, hostname: "preview.exemplo.com", appEnv: "staging" }),
      false,
    );
    assert.equal(
      isProductionRuntime({ buildProd: true, hostname: "localhost", appEnv: "production" }),
      false,
    );
  });

  test("trava só com chave de teste em produção; live e sandbox local livres", async () => {
    const { stripeModeLockActive } = await import("../../src/lib/stripe-connect-environment.ts");
    const prod = { buildProd: true, hostname: "zodyn.lovable.app" };
    const local = { buildProd: false, hostname: "localhost" };
    assert.equal(stripeModeLockActive("sk_test_x", prod), true);
    assert.equal(stripeModeLockActive("rk_test_x", prod), true);
    assert.equal(stripeModeLockActive("sk_live_x", prod), false);
    assert.equal(stripeModeLockActive("rk_live_x", prod), false);
    assert.equal(stripeModeLockActive("sk_test_x", local), false);
    assert.equal(stripeModeLockActive(undefined, prod), false);
  });

  test("webhook: livemode divergente do esperado é mismatch provado", async () => {
    const { isStripeLivemodeMismatch, expectedStripeLivemode } =
      await import("../../src/lib/stripe-connect-environment.ts");
    const prod = { buildProd: true, hostname: "zodyn.lovable.app" };
    const local = { buildProd: false, hostname: "localhost" };
    // Produção espera live mesmo com chave de teste (trava).
    assert.equal(expectedStripeLivemode("rk_test_x", prod), true);
    assert.equal(isStripeLivemodeMismatch(false, "rk_test_x", prod), true);
    assert.equal(isStripeLivemodeMismatch(true, "rk_live_x", prod), false);
    // Sandbox local: evento de teste com chave de teste processa normal.
    assert.equal(isStripeLivemodeMismatch(false, "sk_test_x", local), false);
    assert.equal(isStripeLivemodeMismatch(true, "sk_test_x", local), true);
    // Sem livemode booleano ou chave desconhecida fora de produção: não prova.
    assert.equal(isStripeLivemodeMismatch(undefined, "sk_live_x", prod), false);
    assert.equal(isStripeLivemodeMismatch(false, "chave-estranha", local), false);
  });

  test("resource_missing é só recurso inexistente, não erro transitório", async () => {
    const { isStripeResourceMissing } = await import("../../src/lib/stripe-connect-environment.ts");
    assert.equal(
      isStripeResourceMissing({
        code: "resource_missing",
        statusCode: 404,
        message: "No such price",
      }),
      true,
    );
    assert.equal(
      isStripeResourceMissing({ statusCode: 404, message: "No such product: 'x'" }),
      true,
    );
    assert.equal(isStripeResourceMissing({ statusCode: 500, type: "api_error" }), false);
    assert.equal(isStripeResourceMissing({ statusCode: 429, type: "rate_limit_error" }), false);
    assert.equal(isStripeResourceMissing({ statusCode: 404, message: "Not Found" }), false);
    assert.equal(isStripeResourceMissing(new Error("network down")), false);
    assert.equal(isStripeResourceMissing(null), false);
  });
});
