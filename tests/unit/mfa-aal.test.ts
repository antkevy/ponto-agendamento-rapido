import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { aal2Required, decodeJwtAal, hasVerifiedMfaFactor } from "../../src/lib/mfa-aal.ts";

function fakeJwt(payload: Record<string, unknown>): string {
  const encode = (value: unknown) =>
    btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${encode({ alg: "HS256" })}.${encode(payload)}.assinatura`;
}

describe("decodeJwtAal", () => {
  test("lê aal1/aal2 do payload", () => {
    assert.equal(decodeJwtAal(fakeJwt({ aal: "aal1" })), "aal1");
    assert.equal(decodeJwtAal(fakeJwt({ aal: "aal2" })), "aal2");
  });
  test("sem claim ou token malformado retorna null (tratado como AAL1)", () => {
    assert.equal(decodeJwtAal(fakeJwt({ sub: "x" })), null);
    assert.equal(decodeJwtAal("lixo"), null);
    assert.equal(decodeJwtAal("a.b.c"), null);
  });
});

describe("aal2Required", () => {
  test("com MFA e AAL1 exige completar", () =>
    assert.equal(aal2Required({ aal: "aal1", mfaEnabled: true }), true));
  test("com MFA e AAL2 passa", () =>
    assert.equal(aal2Required({ aal: "aal2", mfaEnabled: true }), false));
  test("sem MFA não bloqueia em AAL1", () =>
    assert.equal(aal2Required({ aal: "aal1", mfaEnabled: false }), false));
  test("aal desconhecido com MFA exige completar", () =>
    assert.equal(aal2Required({ aal: null, mfaEnabled: true }), true));
});

describe("hasVerifiedMfaFactor", () => {
  test("fator verificado conta; não verificado não", () => {
    assert.equal(hasVerifiedMfaFactor([{ status: "verified", factor_type: "totp" }]), true);
    assert.equal(hasVerifiedMfaFactor([{ status: "unverified", factor_type: "totp" }]), false);
    assert.equal(hasVerifiedMfaFactor([]), false);
    assert.equal(hasVerifiedMfaFactor(null), false);
    assert.equal(hasVerifiedMfaFactor(undefined), false);
  });
});
