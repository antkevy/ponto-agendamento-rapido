import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { decidePublicPagePaused } from "../../src/lib/saas-public-status.ts";

describe("decidePublicPagePaused (C-07: GET público só lê)", () => {
  test("slug inexistente não confirma existência: paused=false", () => {
    assert.deepEqual(decidePublicPagePaused({ proFound: false, subscription: null }), {
      paused: false,
      reason: "slug_not_found",
    });
  });

  test("estabelecimento sem assinatura: pausado, sem criar trial na rota pública", () => {
    // Trial nasce no trigger do cadastro / status autenticado; sem linha
    // aqui é fail-closed, coerente com entitlement, SQL e booking.
    assert.deepEqual(decidePublicPagePaused({ proFound: true, subscription: null }), {
      paused: true,
      reason: "no_subscription",
    });
  });

  test("trial vigente (criado no cadastro) não nasce pausado", () => {
    const far = decidePublicPagePaused({
      proFound: true,
      subscription: { status: "trialing", trial_ends_at: "2999-01-01T00:00:00.000Z" },
    });
    assert.deepEqual(far, { paused: false, reason: "subscription_active" });
  });

  test("trial vencido e cancelado sem período pago pausam", () => {
    assert.deepEqual(
      decidePublicPagePaused({
        proFound: true,
        subscription: { status: "trialing", trial_ends_at: "2020-01-01T00:00:00.000Z" },
      }),
      { paused: true, reason: "subscription_paused" },
    );
    assert.deepEqual(
      decidePublicPagePaused({
        proFound: true,
        subscription: { status: "canceled", current_period_end: "2020-01-01T00:00:00.000Z" },
      }),
      { paused: true, reason: "subscription_paused" },
    );
  });

  test("falha de leitura não pausa a página (trava real é booking/SQL)", () => {
    assert.deepEqual(
      decidePublicPagePaused({ proFound: true, subscription: null, readFailed: true }),
      { paused: false, reason: "read_failed" },
    );
  });
});
