import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { cashbackCheckoutUseCents } from "../../src/lib/cashback.ts";
import { validateDepositWindow } from "../../src/lib/deposit.ts";
import { initialDays, planScheduleReplacement } from "../../src/lib/onboarding-schedule.ts";
import { whatsappDigitsBR, whatsappUrlBR } from "../../src/lib/phone.ts";
import { assertRowsAffected } from "../../src/lib/update-result.ts";

describe("onboarding horários", () => {
  test("dia com uma faixa só não quebra (rows[1] inexistente)", () => {
    const days = initialDays([{ weekday: 1, start_time: "09:00:00", end_time: "18:00:00" }]);
    assert.equal(days[1].enabled, true);
    assert.equal(days[1].breakEnabled, false);
    assert.equal(days[1].start, "09:00");
    assert.equal(days[1].end, "18:00");
    assert.equal(days[0].enabled, false);
  });

  test("dia com pausa usa a faixa entre os dois turnos", () => {
    const days = initialDays([
      { weekday: 2, start_time: "13:00:00", end_time: "18:00:00" },
      { weekday: 2, start_time: "09:00:00", end_time: "12:00:00" },
    ]);
    assert.equal(days[2].breakEnabled, true);
    assert.equal(days[2].breakStart, "12:00");
    assert.equal(days[2].breakEnd, "13:00");
  });

  test("substituir: desativado apaga, alterado atualiza, igual fica, novo insere", () => {
    const plan = planScheduleReplacement(
      [
        { id: "a", weekday: 1, start_time: "09:00:00", end_time: "18:00:00" },
        { id: "b", weekday: 2, start_time: "09:00:00", end_time: "18:00:00" },
        { id: "c", weekday: 3, start_time: "09:00:00", end_time: "18:00:00" },
      ],
      [
        { weekday: 1, start_time: "09:00:00", end_time: "18:00:00" },
        { weekday: 2, start_time: "10:00:00", end_time: "19:00:00" },
        { weekday: 4, start_time: "09:00:00", end_time: "12:00:00" },
      ],
    );
    // b vira o horário novo de terça; c (quarta desativada) é
    // reaproveitada para quinta — nenhum DELETE necessário.
    assert.deepEqual(plan.update, [
      { id: "b", range: { weekday: 2, start_time: "10:00:00", end_time: "19:00:00" } },
      { id: "c", range: { weekday: 4, start_time: "09:00:00", end_time: "12:00:00" } },
    ]);
    assert.deepEqual(plan.insert, []);
    assert.deepEqual(plan.removeIds, []);
    const shrink = planScheduleReplacement(
      [
        { id: "a", weekday: 1, start_time: "09:00:00", end_time: "12:00:00" },
        { id: "b", weekday: 1, start_time: "13:00:00", end_time: "18:00:00" },
      ],
      [{ weekday: 1, start_time: "09:00:00", end_time: "18:00:00" }],
    );
    assert.deepEqual(shrink.removeIds, ["b"]);
  });
});

describe("whatsapp DDD 55", () => {
  test("DDD 55 nacional ganha DDI; com DDI fica igual", () => {
    assert.equal(whatsappDigitsBR("(55) 99999-1234"), "5555999991234");
    assert.equal(whatsappDigitsBR("+55 55 99999-1234"), "5555999991234");
    assert.equal(whatsappDigitsBR("(88) 99999-1234"), "5588999991234");
    assert.equal(whatsappUrlBR("55999991234"), "https://wa.me/5555999991234");
  });
});

describe("deposit janela", () => {
  const now = Date.parse("2026-12-27T12:00:00Z");
  test("passado, longe demais e duração longa são recusados", () => {
    assert.match(
      validateDepositWindow(new Date(now - 60_000), new Date(now + 60_000), now) ?? "",
      /futuro/,
    );
    assert.match(
      validateDepositWindow(
        new Date(now + 121 * 24 * 60 * 60 * 1000),
        new Date(now + 121 * 24 * 60 * 60 * 1000 + 60_000),
        now,
      ) ?? "",
      /120 dias/,
    );
    assert.ok(
      validateDepositWindow(new Date(now + 60_000), new Date(now + 25 * 60 * 60 * 1000), now),
    );
    assert.equal(
      validateDepositWindow(new Date(now + 60_000), new Date(now + 61 * 60_000), now),
      null,
    );
  });
});

describe("cashback total exibido", () => {
  test("teto: saldo, fora entrega, piso R$ 0,50", () => {
    assert.equal(
      cashbackCheckoutUseCents({ balanceCents: 5000, totalCents: 3000, deliveryFeeCents: 500 }),
      2450,
    );
    assert.equal(cashbackCheckoutUseCents({ balanceCents: 100, totalCents: 3000 }), 100);
    assert.equal(cashbackCheckoutUseCents({ balanceCents: 5000, totalCents: 40 }), 0);
  });
});

describe("update com returning", () => {
  test("0 linhas afetadas é erro, não sucesso silencioso", () => {
    assert.throws(() => assertRowsAffected({ data: [], error: null }));
    assert.throws(() => assertRowsAffected({ data: null, error: { message: "rls" } }));
    assertRowsAffected({ data: [{ id: "x" }], error: null });
  });
});
