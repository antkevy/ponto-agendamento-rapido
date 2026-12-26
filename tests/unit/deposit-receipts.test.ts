import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  depositReceiptsSeenKey,
  parseDepositReceipts,
  unseenDepositReceiptCount,
  type DepositReceiptRow,
} from "../../src/lib/deposit-receipts.ts";

const row = (overrides: Partial<DepositReceiptRow> = {}): DepositReceiptRow => ({
  id: "tx-1",
  amount_cents: 3000,
  created_at: "2026-12-26T15:00:00Z",
  metadata: {
    kind: "deposit",
    finalized_at: "2026-12-26T15:01:00Z",
    paid_full: false,
    client_name: "Maria",
    service_snapshot_name: "Corte",
    starts_at: "2026-12-27T17:00:00Z",
    agendamento_id: "appt-1",
  },
  ...overrides,
});

describe("parseDepositReceipts", () => {
  test("comprovante de sinal confirmado vira registro com dados reais", () => {
    const [receipt] = parseDepositReceipts([row()]);
    assert.equal(receipt.amountCents, 3000);
    assert.equal(receipt.paidFull, false);
    assert.equal(receipt.clientName, "Maria");
    assert.equal(receipt.serviceName, "Corte");
    assert.equal(receipt.finalizedAt, "2026-12-26T15:01:00Z");
    assert.equal(receipt.agendamentoId, "appt-1");
  });

  test("prepay marca total pago antecipado", () => {
    const [receipt] = parseDepositReceipts([
      row({ metadata: { ...row().metadata, paid_full: true } }),
    ]);
    assert.equal(receipt.paidFull, true);
  });

  test("ignora pendente, conflito reembolsado, outra origem e valor zero", () => {
    const receipts = parseDepositReceipts([
      row({ id: "pendente", metadata: { kind: "deposit" } }),
      row({
        id: "conflito",
        metadata: { ...row().metadata, conflict: true, refunded: true },
      }),
      row({
        id: "assinatura",
        metadata: { kind: "subscription", finalized_at: "2026-12-26T15:01:00Z" },
      }),
      row({ id: "zero", amount_cents: 0 }),
      row({ id: "sem-metadata", metadata: null }),
    ]);
    assert.deepEqual(receipts, []);
  });

  test("ordena do pagamento mais recente para o mais antigo", () => {
    const receipts = parseDepositReceipts([
      row({ id: "antigo", metadata: { ...row().metadata, finalized_at: "2026-12-20T15:01:00Z" } }),
      row({ id: "novo" }),
    ]);
    assert.deepEqual(
      receipts.map((r) => r.id),
      ["novo", "antigo"],
    );
  });
});

describe("unseenDepositReceiptCount", () => {
  const now = new Date("2026-12-26T18:00:00Z");
  const receipts = parseDepositReceipts([
    row({ id: "hoje" }),
    row({ id: "velho", metadata: { ...row().metadata, finalized_at: "2026-12-01T15:01:00Z" } }),
  ]);

  test("sem marca anterior conta só os últimos 7 dias", () => {
    assert.equal(unseenDepositReceiptCount(receipts, null, now), 1);
  });

  test("com marca anterior conta só depois dela", () => {
    assert.equal(unseenDepositReceiptCount(receipts, "2026-12-26T16:00:00Z", now), 0);
    assert.equal(unseenDepositReceiptCount(receipts, "2026-12-26T14:00:00Z", now), 1);
  });

  test("chave de visto é por estabelecimento", () => {
    assert.equal(depositReceiptsSeenKey("pro-1"), "zodyn:sinais-vistos:pro-1");
  });
});
