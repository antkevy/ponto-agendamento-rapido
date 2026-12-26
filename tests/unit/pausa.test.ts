import { test } from "node:test";
import assert from "node:assert/strict";
import { computeSlots } from "../../src/lib/booking.ts";
import { pausasDoDia, planoPausa } from "../../src/lib/pausa.ts";

const faixa = (id: string, start_time: string, end_time: string) => ({ id, start_time, end_time });

test("pausa 12–13 divide 08–18 em 08–12 e 13–18, sem tabela nova", () => {
  const plano = planoPausa([faixa("a", "08:00:00", "18:00:00")], "12:00", "13:00");
  assert.equal(plano.ok, true);
  if (!plano.ok) return;
  assert.equal(plano.faixa.id, "a");
  assert.equal(plano.novoFim, "12:00:00");
  assert.deepEqual(plano.novaFaixa, { start_time: "13:00:00", end_time: "18:00:00" });
});

test("pausa encostada nas pontas só encurta a faixa", () => {
  const inicio = planoPausa([faixa("a", "08:00:00", "18:00:00")], "08:00", "09:00");
  assert.equal(inicio.ok, true);
  if (inicio.ok) {
    assert.equal(inicio.novoInicio, "09:00:00");
    assert.equal(inicio.novaFaixa, null);
  }
  const fim = planoPausa([faixa("a", "08:00:00", "18:00:00")], "17:00", "18:00");
  assert.equal(fim.ok, true);
  if (fim.ok) {
    assert.equal(fim.novoFim, "17:00:00");
    assert.equal(fim.novaFaixa, null);
  }
});

test("pausa fora do expediente, cobrindo o dia ou invertida é recusada", () => {
  const faixas = [faixa("a", "08:00:00", "12:00:00"), faixa("b", "13:00:00", "18:00:00")];
  assert.equal(planoPausa(faixas, "11:00", "14:00").ok, false); // atravessa vão existente
  assert.equal(planoPausa(faixas, "19:00", "20:00").ok, false); // fora do expediente
  assert.equal(planoPausa([faixa("a", "08:00:00", "18:00:00")], "08:00", "18:00").ok, false);
  assert.equal(planoPausa(faixas, "13:00", "12:00").ok, false);
});

test("vão entre faixas é lido como pausa do dia", () => {
  const pausas = pausasDoDia([
    faixa("b", "13:00:00", "18:00:00"),
    faixa("a", "08:00:00", "12:00:00"),
  ]);
  assert.equal(pausas.length, 1);
  assert.equal(pausas[0].inicio, "12:00");
  assert.equal(pausas[0].fim, "13:00");
  assert.equal(pausas[0].antes.id, "a");
  assert.equal(pausas[0].depois.id, "b");
});

test("disponibilidade pública não oferece início que cruza a pausa", () => {
  // Segunda 2026-12-21, expediente 08–12 e 13–18 (pausa 12–13).
  const slots = computeSlots({
    day: new Date(2026, 11, 21),
    serviceDurationMinutes: 60,
    availability: [
      { weekday: 1, start_time: "08:00:00", end_time: "12:00:00" },
      { weekday: 1, start_time: "13:00:00", end_time: "18:00:00" },
    ],
    blocks: [],
    busy: [],
    timeZone: "America/Fortaleza",
    now: new Date("2026-12-20T12:00:00.000Z"),
  }).map((d) =>
    d.toLocaleTimeString("pt-BR", {
      timeZone: "America/Fortaleza",
      hour: "2-digit",
      minute: "2-digit",
    }),
  );
  assert.ok(slots.includes("11:00")); // termina 12:00, encosta na pausa
  assert.ok(!slots.includes("11:15")); // terminaria 12:15, dentro da pausa
  assert.ok(!slots.includes("12:00"));
  assert.ok(!slots.includes("12:45"));
  assert.ok(slots.includes("13:00")); // volta do almoço
  assert.equal(slots.at(-1), "17:00");
});
