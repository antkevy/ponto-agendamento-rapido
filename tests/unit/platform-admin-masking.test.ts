import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  clientIpFromHeaders,
  isUuid,
  maskEmail,
  maskPhone,
  sanitizeAuditDetails,
  sanitizeErrorText,
  sanitizeRequirements,
} from "../../src/lib/platform-admin-masking.ts";

describe("maskEmail", () => {
  test("mascara o meio mantendo domínio", () => {
    assert.equal(maskEmail("joao.silva@exemplo.com"), "j***a@exemplo.com");
    assert.equal(maskEmail("ab@exemplo.com"), "a***@exemplo.com");
  });
  test("null/vazio/inválido não vaza", () => {
    assert.equal(maskEmail(null), null);
    assert.equal(maskEmail(undefined), null);
    assert.equal(maskEmail("sem-arroba"), "***");
    assert.equal(maskEmail("@exemplo.com"), "***");
  });
});

describe("maskPhone", () => {
  test("mantém DDD e 2 últimos dígitos", () => {
    assert.equal(maskPhone("+55 (85) 99988-7766"), "(85) *****-**66");
    assert.equal(maskPhone("85999887766"), "(85) *****-**66");
  });
  test("curto demais vira ***", () => {
    assert.equal(maskPhone("123"), "***");
    assert.equal(maskPhone(null), null);
  });
});

describe("sanitizeErrorText", () => {
  test("remove URL (bearer) e mascara e-mail", () => {
    const out = sanitizeErrorText(
      "falha https://invoice.stripe.com/i/acct_1/test_abc para joao@exemplo.com",
    );
    assert.ok(out && !out.includes("invoice.stripe.com"));
    assert.ok(out && !out.includes("joao@exemplo.com"));
    assert.ok(out?.includes("[url removida]"));
  });
  test("trunca com teto e aceita objeto/null", () => {
    assert.equal(sanitizeErrorText("x".repeat(500))?.length, 301);
    assert.equal(sanitizeErrorText(null), null);
    assert.ok(sanitizeErrorText({ code: "x" })?.includes("code"));
  });
});

describe("sanitizeAuditDetails", () => {
  test("remove chaves sensíveis e limita profundidade/itens", () => {
    const out = sanitizeAuditDetails({
      ip: "203.0.113.10",
      invoice_url: "https://invoice.stripe.com/i/segredo",
      nested: { token: "abc", ok: 1 },
      list: Array.from({ length: 50 }, (_, i) => i),
    });
    assert.equal(out.ip, "203.0.113.10");
    assert.equal(out.invoice_url, "[removido]");
    assert.deepEqual(out.nested, { token: "[removido]", ok: 1 });
    assert.equal((out.list as unknown[]).length, 20);
  });
  test("não-objeto vira {}", () => {
    assert.deepEqual(sanitizeAuditDetails(null), {});
    assert.deepEqual(sanitizeAuditDetails("texto"), {});
  });
});

describe("sanitizeRequirements", () => {
  test("só listas conhecidas, com teto e tipos filtrados", () => {
    const out = sanitizeRequirements({
      currently_due: ["external_account", 42, "x".repeat(200)],
      past_due: "não-array",
      disabled_reason: "rejected.fraud",
      errors: [{ code: "interno" }],
      future_requirements: { currently_due: ["y"] },
    });
    assert.equal(out.currently_due.length, 2);
    assert.equal(out.currently_due[1].length, 120);
    assert.deepEqual(out.past_due, []);
    assert.equal(out.disabled_reason, "rejected.fraud");
    assert.ok(!("errors" in out));
  });
});

describe("clientIpFromHeaders / isUuid", () => {
  test("prefere cf-connecting-ip, depois 1º do x-forwarded-for", () => {
    const h = new Headers({
      "cf-connecting-ip": "203.0.113.10",
      "x-forwarded-for": "198.51.100.1, 10.0.0.1",
    });
    assert.equal(clientIpFromHeaders(h), "203.0.113.10");
    assert.equal(
      clientIpFromHeaders(new Headers({ "x-forwarded-for": "198.51.100.1, 10.0.0.1" })),
      "198.51.100.1",
    );
    assert.equal(clientIpFromHeaders(new Headers()), null);
  });
  test("uuid válido/inválido", () => {
    assert.equal(isUuid("92420334-b82f-44bd-9ee6-ce107c888edd"), true);
    assert.equal(isUuid("não-uuid"), false);
    assert.equal(isUuid(null), false);
  });
});
