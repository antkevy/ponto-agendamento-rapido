import { test } from "node:test";
import assert from "node:assert/strict";
import { computeSlots } from "../../src/lib/booking.ts";
import {
  agruparDiasIdenticos,
  faixasComPausa,
  pausasDoDia,
  rotuloGrupoDias,
} from "../../src/lib/pausa.ts";

const faixa = (id: string, start_time: string, end_time: string) => ({ id, start_time, end_time });

test("horário sem pausa grava uma faixa só (pausa é opcional)", () => {
  assert.deepEqual(faixasComPausa("08:00", "18:00"), {
    ok: true,
    faixas: [{ start_time: "08:00:00", end_time: "18:00:00" }],
  });
  assert.deepEqual(faixasComPausa("08:00", "18:00", null), {
    ok: true,
    faixas: [{ start_time: "08:00:00", end_time: "18:00:00" }],
  });
});

test("pausa selecionada no mesmo formulário divide 08–18 em 08–12 e 13–18", () => {
  assert.deepEqual(faixasComPausa("08:00", "18:00", { inicio: "12:00", fim: "13:00" }), {
    ok: true,
    faixas: [
      { start_time: "08:00:00", end_time: "12:00:00" },
      { start_time: "13:00:00", end_time: "18:00:00" },
    ],
  });
});

test("pausa encostada nas pontas só encurta o expediente", () => {
  assert.deepEqual(faixasComPausa("08:00", "18:00", { inicio: "08:00", fim: "09:00" }), {
    ok: true,
    faixas: [{ start_time: "09:00:00", end_time: "18:00:00" }],
  });
  assert.deepEqual(faixasComPausa("08:00", "18:00", { inicio: "17:00", fim: "18:00" }), {
    ok: true,
    faixas: [{ start_time: "08:00:00", end_time: "17:00:00" }],
  });
});

test("pausa fora do expediente, cobrindo tudo ou invertida é recusada", () => {
  assert.equal(faixasComPausa("08:00", "18:00", { inicio: "07:00", fim: "09:00" }).ok, false);
  assert.equal(faixasComPausa("08:00", "18:00", { inicio: "17:00", fim: "19:00" }).ok, false);
  assert.equal(faixasComPausa("08:00", "18:00", { inicio: "08:00", fim: "18:00" }).ok, false);
  assert.equal(faixasComPausa("08:00", "18:00", { inicio: "13:00", fim: "12:00" }).ok, false);
  assert.equal(faixasComPausa("18:00", "08:00").ok, false);
});

const dia = (weekday: number, start_time = "08:00:00", end_time = "18:00:00") => ({
  weekday,
  start_time,
  end_time,
});
const NOMES = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

test("seg–sáb iguais + domingo igual agrupa a semana inteira", () => {
  const rows = [1, 2, 3, 4, 5, 6, 0].map((wd) => dia(wd));
  const groups = agruparDiasIdenticos(rows);
  assert.deepEqual(groups, [[1, 2, 3, 4, 5, 6, 0]]);
  assert.equal(rotuloGrupoDias(groups[0], NOMES), "Todos os dias");
});

test("domingo diferente não entra no grupo seg–sáb", () => {
  const rows = [...[1, 2, 3, 4, 5, 6].map((wd) => dia(wd)), dia(0, "09:00:00", "13:00:00")];
  const groups = agruparDiasIdenticos(rows);
  assert.deepEqual(groups, [[1, 2, 3, 4, 5, 6], [0]]);
  assert.equal(rotuloGrupoDias(groups[0], NOMES), "Segunda a sábado");
  assert.equal(rotuloGrupoDias(groups[1], NOMES), "Domingo");
});

test("domingo gravado em outro formato/ordem ainda junta no grupo", () => {
  // Seg–sáb com pausa (duas faixas); domingo idêntico, mas gravado
  // sem segundos e com as faixas em ordem invertida.
  const rows = [
    ...[1, 2, 3, 4, 5, 6].flatMap((wd) => [
      dia(wd, "08:00:00", "12:00:00"),
      dia(wd, "13:00:00", "18:00:00"),
    ]),
    dia(0, "13:00", "18:00"),
    dia(0, "08:00", "12:00"),
  ];
  assert.deepEqual(agruparDiasIdenticos(rows), [[1, 2, 3, 4, 5, 6, 0]]);
});

test("dias iguais não consecutivos não juntam; fechados agrupam", () => {
  const rows = [dia(1), dia(3), dia(5)];
  assert.deepEqual(agruparDiasIdenticos(rows), [[1], [2], [3], [4], [5], [6, 0]]);
  assert.deepEqual(agruparDiasIdenticos([]), [[1, 2, 3, 4, 5, 6, 0]]);
  assert.equal(rotuloGrupoDias([6, 0], NOMES), "Sábado e domingo");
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
