import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cashbackBalanceCents,
  cashbackCreditCents,
  cashbackPercentForService,
  cashbackUseCents,
  parseCashbackConfig,
} from "../../src/lib/cashback.ts";

test("config geral e override por serviço", () => {
  const cfg = parseCashbackConfig({ cashback_enabled: true, cashback_percent: 5 });
  assert.equal(cashbackPercentForService(cfg, null), 5);
  assert.equal(cashbackPercentForService(cfg, 10), 10);
  assert.equal(cashbackPercentForService(cfg, 0), 0);
  assert.equal(cashbackPercentForService({ enabled: false, percent: 5 }, 10), 0);
});
test("crédito, uso e saldo", () => {
  assert.equal(cashbackCreditCents(5000, 5), 250);
  assert.equal(cashbackUseCents(250, 100), 100);
  assert.equal(
    cashbackBalanceCents([
      { tipo: "credito", valor_cents: 250 },
      { tipo: "debito", valor_cents: 100 },
    ]),
    150,
  );
});
