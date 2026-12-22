import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  RESET_GENERIC_MESSAGE,
  SIGNUP_GENERIC_MESSAGE,
  classifyAuthError,
  resetOutcome,
  signupOutcome,
} from "../../src/lib/auth-messages.ts";

describe("signupOutcome — sem enumeração", () => {
  test("já cadastrado, ofuscado e aguardando confirmação: mesma mensagem", () => {
    const jaCadastrado = signupOutcome({
      error: { message: "User already registered" },
      hasSession: false,
    });
    const ofuscado = signupOutcome({ hasSession: false, identitiesCount: 0 });
    const aguardandoConfirmacao = signupOutcome({ hasSession: false, identitiesCount: 1 });
    for (const outcome of [jaCadastrado, ofuscado, aguardandoConfirmacao]) {
      assert.equal(outcome.kind, "check-email");
      assert.equal(outcome.message, SIGNUP_GENERIC_MESSAGE);
    }
    assert.ok(!SIGNUP_GENERIC_MESSAGE.toLowerCase().includes("já está cadastrado"));
  });

  test("sessão ativa segue fluxo normal", () => {
    assert.deepEqual(signupOutcome({ hasSession: true, identitiesCount: 1 }), {
      kind: "session",
      message: null,
    });
  });

  test("rate limit/captcha/senha fraca têm mensagem própria", () => {
    assert.equal(
      signupOutcome({ error: { message: "email rate limit exceeded" }, hasSession: false }).kind,
      "error",
    );
    assert.match(
      signupOutcome({ error: { code: "captcha_failed" }, hasSession: false }).message ?? "",
      /verificação de segurança/,
    );
    assert.match(
      signupOutcome({ error: { code: "weak_password" }, hasSession: false }).message ?? "",
      /senha/,
    );
  });
});

describe("resetOutcome — sem enumeração", () => {
  test("sucesso e e-mail inexistente respondem igual", () => {
    assert.deepEqual(resetOutcome(null), { kind: "sent", message: RESET_GENERIC_MESSAGE });
    assert.deepEqual(resetOutcome({ message: "User not found" }), {
      kind: "sent",
      message: RESET_GENERIC_MESSAGE,
    });
  });
  test("rate limit aparece como erro", () => {
    assert.equal(resetOutcome({ message: "rate limit" }).kind, "error");
  });
});

describe("classifyAuthError", () => {
  test("classifica códigos do Supabase", () => {
    assert.equal(classifyAuthError({ code: "user_already_exists" }), "already-registered");
    assert.equal(classifyAuthError({ code: "over_request_rate_limit" }), "rate-limit");
    assert.equal(classifyAuthError({ message: "captcha verification failed" }), "captcha");
    assert.equal(classifyAuthError({ message: "outra coisa" }), "other");
    assert.equal(classifyAuthError(null), "other");
  });
});
