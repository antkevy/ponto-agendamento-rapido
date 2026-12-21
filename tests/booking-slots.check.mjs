// Verificação dos slots de 15 min para serviço de 40 min (computeSlots).
//
// Não é *.spec/*.test de propósito: o Playwright (testDir: "tests")
// coletaria o arquivo. Rodar com:
//   node --test tests/booking-slots.check.mjs
//
// Conclusão que este arquivo trava: o passo de 15 min é só a grade de
// horários de INÍCIO oferecidos. Com um agendamento existente
// 09:00-09:40 na lista `busy`, os inícios 08:30/08:45/09:00/09:15/09:30
// somem (o atendimento de 40 min cruzaria o existente) e 08:15
// (termina 08:55) e 09:45 continuam. Sobreposição só aparecia quando o
// agendamento existente NÃO vinha no `busy` — caso do agendamento sem
// responsável na RPC do funcionário, corrigido na migração
// 20261221000000 (ver tests/db/slots-overlap.check.mjs).

import { test } from "node:test";
import assert from "node:assert/strict";
import { computeSlots } from "../src/lib/booking.ts";

// Segunda-feira fixa; fuso explícito para não depender da máquina.
const DAY = new Date(2026, 11, 21); // 2026-12-21 (segunda)
const TZ = "America/Fortaleza"; // UTC-3, sem horário de verão
const availability = [{ weekday: 1, start_time: "08:00:00", end_time: "12:00:00" }];
const now = new Date("2026-12-20T12:00:00.000Z");

function slots(busy, duration = 40) {
  return computeSlots({
    day: DAY,
    serviceDurationMinutes: duration,
    availability,
    blocks: [],
    busy,
    timeZone: TZ,
    now,
  }).map((d) =>
    d.toLocaleTimeString("pt-BR", { timeZone: TZ, hour: "2-digit", minute: "2-digit" }),
  );
}

test("grade de 15 min sem agendamentos: inícios a cada 15 min, último cabe nos 40 min", () => {
  const result = slots([]);
  assert.deepEqual(result.slice(0, 5), ["08:00", "08:15", "08:30", "08:45", "09:00"]);
  // Fechamento 12:00 com 40 min: último início 11:15 (11:30 terminaria 12:10).
  assert.equal(result.at(-1), "11:15");
});

test("existente 09:00-09:40 no busy: nenhum início sobreposto é oferecido", () => {
  const busy = [{ starts_at: "2026-12-21T12:00:00.000Z", ends_at: "2026-12-21T12:40:00.000Z" }];
  const result = slots(busy);
  for (const forbidden of ["08:30", "08:45", "09:00", "09:15", "09:30"]) {
    assert.ok(!result.includes(forbidden), `${forbidden} não deveria ser oferecido`);
  }
  // Encostar sem cruzar é permitido: 08:15+40=08:55 e 09:45 começa após 09:40.
  assert.ok(result.includes("08:15"));
  assert.ok(result.includes("09:45"));
});

test("existente fora da grade (09:10-09:50): grade continua sem cruzar", () => {
  const busy = [{ starts_at: "2026-12-21T12:10:00.000Z", ends_at: "2026-12-21T12:50:00.000Z" }];
  const result = slots(busy);
  for (const forbidden of ["08:45", "09:00", "09:15", "09:30", "09:45"]) {
    assert.ok(!result.includes(forbidden), `${forbidden} não deveria ser oferecido`);
  }
  assert.ok(result.includes("08:30")); // 08:30+40 = 09:10, encosta no início
  assert.ok(result.includes("10:00"));
});
