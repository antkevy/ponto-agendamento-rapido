import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cashbackBalanceCents,
  cashbackBalanceReveal,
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

test("saldo só revela com Turnstile verificado em produção", () => {
  // Produção sem token ou com token inválido: nunca revela (enumeração).
  assert.equal(
    cashbackBalanceReveal({ production: true, hasToken: false, captchaVerified: false }),
    false,
  );
  assert.equal(
    cashbackBalanceReveal({ production: true, hasToken: true, captchaVerified: false }),
    false,
  );
  assert.equal(
    cashbackBalanceReveal({ production: true, hasToken: true, captchaVerified: true }),
    true,
  );
  // Dev local segue o booking: sem token libera, com token exige verificar.
  assert.equal(
    cashbackBalanceReveal({ production: false, hasToken: false, captchaVerified: false }),
    true,
  );
  assert.equal(
    cashbackBalanceReveal({ production: false, hasToken: true, captchaVerified: false }),
    false,
  );
});
