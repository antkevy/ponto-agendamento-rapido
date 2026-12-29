import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { buildManualAppointmentSnapshot } from "../../src/lib/appointment-snapshot.ts";
import { assertRowsAffected } from "../../src/lib/update-result.ts";

describe("snapshot do agendamento manual", () => {
  test("um serviço: service_id dele, sem itens, total = preço de tabela", () => {
    const snap = buildManualAppointmentSnapshot([{ id: "s1", name: "Corte", price_cents: 5000 }]);
    assert.equal(snap.service_id, "s1");
    assert.deepEqual(snap.itens_snapshot, []);
    assert.equal(snap.total_cents, 5000);
  });

  test("vários serviços: primeiro é o principal, resto vira item, total soma tudo", () => {
    const snap = buildManualAppointmentSnapshot([
      { id: "s1", name: "Corte", price_cents: 5000 },
      { id: "s2", name: "Barba", price_cents: 3000 },
      { id: "s3", name: "Sobrancelha", price_cents: 1500 },
    ]);
    assert.equal(snap.service_id, "s1");
    assert.deepEqual(snap.itens_snapshot, [
      { tipo: "servico", id: "s2", nome: "Barba", preco_cents: 3000 },
      { tipo: "servico", id: "s3", nome: "Sobrancelha", preco_cents: 1500 },
    ]);
    assert.equal(snap.total_cents, 9500);
  });

  test("serviço grátis (preço 0) continua válido no total", () => {
    const snap = buildManualAppointmentSnapshot([
      { id: "s1", name: "Avaliação", price_cents: 0 },
      { id: "s2", name: "Corte", price_cents: 5000 },
    ]);
    assert.equal(snap.total_cents, 5000);
  });

  test("sem serviço recusa em vez de snapshot vazio", () => {
    assert.throws(() => buildManualAppointmentSnapshot([]), /ao menos um serviço/);
  });
});

describe("assertRowsAffected com mensagem do toast", () => {
  test("0 linhas lança a mensagem honesta, não save_not_applied", () => {
    assert.throws(
      () => assertRowsAffected({ data: [], error: null }, 1, "Não foi possível salvar."),
      /^Error: Não foi possível salvar\.$/,
    );
  });

  test("erro do banco continua propagando o erro original", () => {
    const dbError = { message: "duplicate key", code: "23505" };
    assert.throws(
      () => assertRowsAffected({ data: null, error: dbError }, 1, "Não foi possível salvar."),
      (e: unknown) => e === dbError,
    );
  });

  test("1 linha afetada passa", () => {
    assertRowsAffected({ data: [{ id: "x" }], error: null }, 1, "Não foi possível salvar.");
  });
});
