import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  availableStock,
  canTransitionOrder,
  clampQuantity,
  deliveryFeeCents,
  maxPurchasable,
  nextOrderStatuses,
  orderTotals,
  parseProductSaleConfig,
  parsePublicStoreConfigRows,
  parseStockQuantity,
  PRODUCT_SALE_DISABLED,
  stockLabel,
  stockShortageMessage,
  stockState,
  validateStockInput,
  type ProductSaleConfig,
} from "../../src/lib/product-orders.ts";

const config: ProductSaleConfig = {
  enabled: true,
  deliveryEnabled: true,
  deliveryFeeCents: 800,
  deliveryFreeAboveCents: 8000,
  deliveryEtaText: "Hoje até 18h",
  deliveryAreaText: "Centro",
  discounts: {
    pixEnabled: false,
    pixPercent: 0,
    qtyEnabled: false,
    qtyMinQuantity: 0,
    qtyType: "percent",
    qtyValue: 0,
  },
};

describe("parseProductSaleConfig", () => {
  test("schema ausente desliga tudo", () => {
    assert.deepEqual(parseProductSaleConfig(null), PRODUCT_SALE_DISABLED);
    assert.deepEqual(parseProductSaleConfig({}), PRODUCT_SALE_DISABLED);
  });
  test("lê colunas do banco", () => {
    const parsed = parseProductSaleConfig({
      product_sales_enabled: true,
      delivery_enabled: true,
      delivery_fee_cents: 800,
      delivery_free_above_cents: 8000,
      delivery_eta_text: "Hoje",
      delivery_area_text: "Centro",
    });
    assert.deepEqual(parsed, { ...config, deliveryEtaText: "Hoje" });
  });
  test("grátis acima inválido vira null", () => {
    assert.equal(
      parseProductSaleConfig({ delivery_free_above_cents: 0 }).deliveryFreeAboveCents,
      null,
    );
    assert.equal(
      parseProductSaleConfig({ delivery_free_above_cents: -5 }).deliveryFreeAboveCents,
      null,
    );
  });
});

describe("deliveryFeeCents", () => {
  test("retirada não paga taxa", () => {
    assert.equal(deliveryFeeCents(config, "retirada", 1000), 0);
  });
  test("entrega desligada não paga taxa", () => {
    assert.equal(deliveryFeeCents({ ...config, deliveryEnabled: false }, "entrega", 1000), 0);
  });
  test("taxa fixa abaixo do grátis", () => {
    assert.equal(deliveryFeeCents(config, "entrega", 7999), 800);
  });
  test("grátis no limite e acima", () => {
    assert.equal(deliveryFeeCents(config, "entrega", 8000), 0);
    assert.equal(deliveryFeeCents(config, "entrega", 20000), 0);
  });
  test("sem regra de grátis cobra sempre", () => {
    assert.equal(
      deliveryFeeCents({ ...config, deliveryFreeAboveCents: null }, "entrega", 999999),
      800,
    );
  });
});

describe("orderTotals", () => {
  test("soma itens com quantidade e taxa", () => {
    assert.deepEqual(
      orderTotals(config, "entrega", [
        { priceCents: 3990, quantity: 1 },
        { priceCents: 1000, quantity: 2 },
      ]),
      { subtotalCents: 5990, deliveryFeeCents: 800, totalCents: 6790 },
    );
  });
  test("retirada total = subtotal", () => {
    assert.deepEqual(orderTotals(config, "retirada", [{ priceCents: 3990, quantity: 2 }]), {
      subtotalCents: 7980,
      deliveryFeeCents: 0,
      totalCents: 7980,
    });
  });
  test("carrinho vazio zera (taxa não entra sem produto no limite)", () => {
    assert.equal(orderTotals(config, "entrega", []).subtotalCents, 0);
  });
});

describe("transições de status", () => {
  test("entrega: novo → preparando → saiu → entregue", () => {
    assert.deepEqual(nextOrderStatuses("novo", "entrega"), ["preparando", "cancelado"]);
    assert.deepEqual(nextOrderStatuses("preparando", "entrega"), [
      "saiu_para_entrega",
      "cancelado",
    ]);
    assert.deepEqual(nextOrderStatuses("saiu_para_entrega", "entrega"), ["entregue"]);
    assert.deepEqual(nextOrderStatuses("entregue", "entrega"), []);
  });
  test("retirada: preparando → pronto → retirado", () => {
    assert.deepEqual(nextOrderStatuses("preparando", "retirada"), [
      "pronto_para_retirada",
      "cancelado",
    ]);
    assert.deepEqual(nextOrderStatuses("pronto_para_retirada", "retirada"), ["retirado"]);
  });
  test("não pula etapas nem sai do cancelado", () => {
    assert.equal(canTransitionOrder("novo", "entregue", "entrega"), false);
    assert.equal(canTransitionOrder("cancelado", "preparando", "entrega"), false);
    assert.equal(canTransitionOrder("preparando", "entregue", "entrega"), false);
  });
});

describe("estoque: parse e estado", () => {
  test("coluna ausente/inválida = sem controle (null)", () => {
    assert.equal(parseStockQuantity(undefined), null);
    assert.equal(parseStockQuantity(null), null);
    assert.equal(parseStockQuantity("5"), null);
    assert.equal(parseStockQuantity(Number.NaN), null);
    assert.equal(stockState(null), "uncontrolled");
    assert.equal(stockLabel(null), null);
  });
  test("0 esgotado, até 3 baixo, acima ok", () => {
    assert.equal(stockState(0), "out");
    assert.equal(stockLabel(0), "Esgotado");
    assert.equal(stockState(1), "low");
    assert.equal(stockLabel(1), "Resta 1");
    assert.equal(stockState(3), "low");
    assert.equal(stockLabel(3), "Restam 3");
    assert.equal(stockState(4), "ok");
    assert.equal(stockLabel(12), "Estoque: 12");
  });
  test("negativo/fração normaliza", () => {
    assert.equal(parseStockQuantity(-2), 0);
    assert.equal(parseStockQuantity(2.9), 2);
  });
});

describe("estoque: disponibilidade e limite do carrinho", () => {
  test("sem controle compra até 99", () => {
    assert.equal(availableStock(null), null);
    assert.equal(maxPurchasable(null), 99);
    assert.equal(clampQuantity(150, null), 99);
  });
  test("quantidade limitada ao estoque", () => {
    assert.equal(maxPurchasable(5), 5);
    assert.equal(clampQuantity(9, 5), 5);
    assert.equal(clampQuantity(0, 0), 0);
    assert.equal(clampQuantity(1, 0), 0);
    assert.equal(clampQuantity(-3, 5), 0);
  });
  test("reserva de pedido pending reduz o disponível", () => {
    assert.equal(availableStock(5, 2), 3);
    assert.equal(maxPurchasable(5, 5), 0);
    assert.equal(availableStock(5, 9), 0);
    assert.equal(clampQuantity(4, 5, 2), 3);
  });
});

describe("estoque: falta no checkout", () => {
  test("cabe no estoque (com reserva) não acusa", () => {
    assert.equal(
      stockShortageMessage([
        { name: "Pomada", quantity: 3, stock: 5, reserved: 2 },
        { name: "Shampoo", quantity: 99, stock: null },
      ]),
      null,
    );
  });
  test("esgotado e insuficiente têm mensagem clara", () => {
    assert.match(
      stockShortageMessage([{ name: "Pomada", quantity: 1, stock: 0 }]) ?? "",
      /esgotado/,
    );
    assert.match(
      stockShortageMessage([{ name: "Pomada", quantity: 4, stock: 5, reserved: 2 }]) ?? "",
      /restam 3/,
    );
  });
});

describe("estoque: campo do painel", () => {
  test("obrigatório", () => {
    assert.equal(validateStockInput("").ok, false);
    assert.equal(validateStockInput("   ").ok, false);
  });
  test("inteiro >= 0 válido, incluindo 0", () => {
    assert.deepEqual(validateStockInput("0"), { ok: true, value: 0 });
    assert.deepEqual(validateStockInput(" 12 "), { ok: true, value: 12 });
  });
  test("decimal/negativo/texto inválidos", () => {
    assert.equal(validateStockInput("1,5").ok, false);
    assert.equal(validateStockInput("-1").ok, false);
    assert.equal(validateStockInput("abc").ok, false);
    assert.equal(validateStockInput("1000000").ok, false);
  });
});

describe("config pública da loja (/api/store/config)", () => {
  test("lê linhas cruas de venda e sinal", () => {
    const rows = parsePublicStoreConfigRows({
      product_sale: { product_sales_enabled: true, delivery_enabled: false },
      deposit: { deposit_enabled: true },
    });
    assert.equal(parseProductSaleConfig(rows.productSaleRow).enabled, true);
    assert.equal(rows.depositRow?.deposit_enabled, true);
  });
  test("payload inválido/ausente desliga sem quebrar", () => {
    for (const payload of [null, undefined, {}, { product_sale: "x" }]) {
      const rows = parsePublicStoreConfigRows(payload);
      assert.equal(rows.productSaleRow, null);
      assert.deepEqual(parseProductSaleConfig(rows.productSaleRow), PRODUCT_SALE_DISABLED);
    }
  });
});
