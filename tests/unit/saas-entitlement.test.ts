import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  canAddEmployee,
  maxEmployeesForPlan,
  SAAS_ACTIVE_PERIOD_TOLERANCE_DAYS,
  SAAS_GRACE_DAYS,
  SAAS_PLANS,
  saasAccess,
} from "../../src/lib/saas-entitlement.ts";

// Base: os 24 casos da auditoria (frente-a/work/run-entitlement.mjs).
// Os 5 fails de lá: trial sem data, trial data inválida, active vencido
// há 30 dias e past_due futuro agora passam (fail-closed/clamp). O 5º,
// preço anual = 0, é decisão de produto vigente (sem plano anual) e não
// é alterado nesta correção — por isso não é assertado aqui.
const now = new Date("2026-12-22T12:00:00Z");
const d = (days: number) => new Date(now.getTime() + days * 864e5).toISOString();
const h = (hours: number) => new Date(now.getTime() + hours * 36e5).toISOString();

describe("saasAccess — sem assinatura / status desconhecido", () => {
  test("null bloqueia", () => assert.equal(saasAccess(null, now).allowed, false));
  test("status desconhecido bloqueia", () =>
    assert.equal(saasAccess({ status: "incomplete" }, now).allowed, false));
});

describe("saasAccess — trial", () => {
  test("trial 14d", () =>
    assert.equal(saasAccess({ status: "trialing", trial_ends_at: d(14) }, now).daysLeft, 14));
  test("trial 1h restante libera", () =>
    assert.equal(saasAccess({ status: "trialing", trial_ends_at: h(1) }, now).allowed, true));
  test("trial no fim exato bloqueia", () =>
    assert.equal(saasAccess({ status: "trialing", trial_ends_at: d(0) }, now).allowed, false));
  test("trial vencido bloqueia", () =>
    assert.equal(
      saasAccess({ status: "trialing", trial_ends_at: d(-1) }, now).state,
      "trial_vencido",
    ));
  test("trial sem data bloqueia (fail-closed, fail da auditoria)", () => {
    const access = saasAccess({ status: "trialing", trial_ends_at: null }, now);
    assert.equal(access.allowed, false);
    assert.equal(access.publicPageActive, false);
  });
  test("trial data inválida bloqueia (fail-closed, fail da auditoria)", () =>
    assert.equal(saasAccess({ status: "trialing", trial_ends_at: "lixo" }, now).allowed, false));
});

describe("saasAccess — active", () => {
  test("active período futuro libera", () =>
    assert.equal(saasAccess({ status: "active", current_period_end: d(10) }, now).allowed, true));
  test("active vencido há 30 dias bloqueia (fail da auditoria)", () => {
    const access = saasAccess({ status: "active", current_period_end: d(-30) }, now);
    assert.equal(access.allowed, false);
    assert.equal(access.publicPageActive, false);
  });
  test("active vencido dentro da tolerância libera (webhook atrasado)", () =>
    assert.equal(
      saasAccess(
        { status: "active", current_period_end: h(-(SAAS_ACTIVE_PERIOD_TOLERANCE_DAYS * 24 - 1)) },
        now,
      ).allowed,
      true,
    ));
  test("active vencido além da tolerância bloqueia", () =>
    assert.equal(
      saasAccess(
        { status: "active", current_period_end: h(-(SAAS_ACTIVE_PERIOD_TOLERANCE_DAYS * 24 + 1)) },
        now,
      ).allowed,
      false,
    ));
  test("active sem fim de período bloqueia (fail-closed)", () =>
    assert.equal(saasAccess({ status: "active", current_period_end: null }, now).allowed, false));
  test("active fim de período inválido bloqueia (fail-closed)", () =>
    assert.equal(saasAccess({ status: "active", current_period_end: "lixo" }, now).allowed, false));
});

describe("saasAccess — past_due / carência", () => {
  test("past_due dia 0 tem carência cheia", () =>
    assert.equal(
      saasAccess({ status: "past_due", past_due_since: d(0) }, now).daysLeft,
      SAAS_GRACE_DAYS,
    ));
  test("past_due 6d23h ainda libera", () =>
    assert.equal(
      saasAccess({ status: "past_due", past_due_since: h(-(6 * 24 + 23)) }, now).allowed,
      true,
    ));
  test("past_due exatamente 7d bloqueia", () =>
    assert.equal(saasAccess({ status: "past_due", past_due_since: d(-7) }, now).allowed, false));
  test("past_due sem datas bloqueia (fail-closed)", () =>
    assert.equal(saasAccess({ status: "past_due" }, now).allowed, false));
  test("past_due_since futuro não estica carência (fail da auditoria)", () => {
    const access = saasAccess({ status: "past_due", past_due_since: d(3) }, now);
    assert.ok((access.daysLeft ?? 99) <= SAAS_GRACE_DAYS);
    assert.equal(access.allowed, true);
  });
  test("past_due_since inválido cai para current_period_end", () =>
    assert.equal(
      saasAccess({ status: "past_due", past_due_since: "lixo", current_period_end: d(-1) }, now)
        .daysLeft,
      SAAS_GRACE_DAYS - 1,
    ));
});

describe("saasAccess — canceled", () => {
  test("cancelado dentro do período pago libera", () =>
    assert.equal(saasAccess({ status: "canceled", current_period_end: d(5) }, now).allowed, true));
  test("cancelado após período bloqueia", () =>
    assert.equal(
      saasAccess({ status: "canceled", current_period_end: d(-1) }, now).allowed,
      false,
    ));
  test("cancelado sem período bloqueia", () =>
    assert.equal(saasAccess({ status: "canceled" }, now).allowed, false));
});

describe("limite de equipe e preços", () => {
  test("essencial 0 funcionários ok, 1 bloqueia", () => {
    assert.equal(canAddEmployee("essencial", 0).ok, true);
    assert.equal(canAddEmployee("essencial", 1).ok, false);
  });
  test("profissional ilimitado", () => assert.equal(canAddEmployee("profissional", 999).ok, true));
  test("plano desconhecido cai para 1 (fail-closed)", () => {
    assert.equal(maxEmployeesForPlan("x"), 1);
    assert.equal(maxEmployeesForPlan(null), 1);
  });
  test("preços mensais 2990/5990 inalterados", () => {
    assert.equal(SAAS_PLANS[0].monthlyPriceCents, 2990);
    assert.equal(SAAS_PLANS[1].monthlyPriceCents, 5990);
  });
});
