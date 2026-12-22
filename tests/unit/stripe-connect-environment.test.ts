import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  environmentMismatchMessage,
  isStripeAccountEnvironmentMismatch,
  stripeKeyMode,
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
    assert.equal(
      isStripeAccountEnvironmentMismatch({ message: "No such account: acct_x" }),
      true,
    );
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
