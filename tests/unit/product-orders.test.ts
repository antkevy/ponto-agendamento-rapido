import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  canTransitionOrder,
  deliveryFeeCents,
  nextOrderStatuses,
  orderTotals,
  parseProductSaleConfig,
  PRODUCT_SALE_DISABLED,
  type ProductSaleConfig,
} from "../../src/lib/product-orders.ts";

const config: ProductSaleConfig = {
  enabled: true,
  deliveryEnabled: true,
  deliveryFeeCents: 800,
  deliveryFreeAboveCents: 8000,
  deliveryEtaText: "Hoje até 18h",
  deliveryAreaText: "Centro",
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
      parseProductSaleConfig({ delivery_free_above_cents: 0 })
        .deliveryFreeAboveCents,
      null,
    );
    assert.equal(
      parseProductSaleConfig({ delivery_free_above_cents: -5 })
        .deliveryFreeAboveCents,
      null,
    );
  });
});

describe("deliveryFeeCents", () => {
  test("retirada não paga taxa", () => {
    assert.equal(deliveryFeeCents(config, "retirada", 1000), 0);
  });
  test("entrega desligada não paga taxa", () => {
    assert.equal(
      deliveryFeeCents({ ...config, deliveryEnabled: false }, "entrega", 1000),
      0,
    );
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
      deliveryFeeCents(
        { ...config, deliveryFreeAboveCents: null },
        "entrega",
        999999,
      ),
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
    assert.deepEqual(
      orderTotals(config, "retirada", [{ priceCents: 3990, quantity: 2 }]),
      {
        subtotalCents: 7980,
        deliveryFeeCents: 0,
        totalCents: 7980,
      },
    );
  });
  test("carrinho vazio zera (taxa não entra sem produto no limite)", () => {
    assert.equal(orderTotals(config, "entrega", []).subtotalCents, 0);
  });
});

describe("transições de status", () => {
  test("entrega: novo → preparando → saiu → entregue", () => {
    assert.deepEqual(nextOrderStatuses("novo", "entrega"), [
      "preparando",
      "cancelado",
    ]);
    assert.deepEqual(nextOrderStatuses("preparando", "entrega"), [
      "saiu_para_entrega",
      "cancelado",
    ]);
    assert.deepEqual(nextOrderStatuses("saiu_para_entrega", "entrega"), [
      "entregue",
    ]);
    assert.deepEqual(nextOrderStatuses("entregue", "entrega"), []);
  });
  test("retirada: preparando → pronto → retirado", () => {
    assert.deepEqual(nextOrderStatuses("preparando", "retirada"), [
      "pronto_para_retirada",
      "cancelado",
    ]);
    assert.deepEqual(nextOrderStatuses("pronto_para_retirada", "retirada"), [
      "retirado",
    ]);
  });
  test("não pula etapas nem sai do cancelado", () => {
    assert.equal(canTransitionOrder("novo", "entregue", "entrega"), false);
    assert.equal(
      canTransitionOrder("cancelado", "preparando", "entrega"),
      false,
    );
    assert.equal(
      canTransitionOrder("preparando", "entregue", "entrega"),
      false,
    );
  });
});
