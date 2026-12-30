import { test } from "node:test";
import assert from "node:assert/strict";
import { addDaysToDayKey, parseDayKeyParam } from "../../src/lib/booking.ts";

test("parseDayKeyParam aceita dia civil real no formato AAAA-MM-DD", () => {
  assert.equal(parseDayKeyParam("2026-12-30"), "2026-12-30");
  assert.equal(parseDayKeyParam("2028-02-29"), "2028-02-29"); // ano bissexto
});

test("parseDayKeyParam rejeita formato errado e data inexistente", () => {
  assert.equal(parseDayKeyParam("2026-02-30"), undefined);
  assert.equal(parseDayKeyParam("2026-13-01"), undefined);
  assert.equal(parseDayKeyParam("30/12/2026"), undefined);
  assert.equal(parseDayKeyParam("2026-12-3"), undefined);
  assert.equal(parseDayKeyParam(""), undefined);
  assert.equal(parseDayKeyParam(undefined), undefined);
  assert.equal(parseDayKeyParam(20261230), undefined);
});

test("addDaysToDayKey cruza mês e ano (amanhã do deep-link)", () => {
  assert.equal(addDaysToDayKey("2026-12-29", 1), "2026-12-30");
  assert.equal(addDaysToDayKey("2026-12-31", 1), "2027-01-01");
  assert.equal(addDaysToDayKey("2026-01-31", 1), "2026-02-01");
});
