import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  computeDiscounts,
  DISCOUNTS_DISABLED,
  isValidCouponCode,
  normalizeCouponCode,
  parseCoupon,
  parseDiscountConfig,
  validateCoupon,
  type Coupon,
  type DiscountConfig,
} from "../../src/lib/discounts.ts";

const config: DiscountConfig = {
  pixEnabled: true,
  pixPercent: 10,
  qtyEnabled: true,
  qtyMinQuantity: 3,
  qtyType: "percent",
  qtyValue: 10,
};

const coupon: Coupon = {
  id: "c1",
  code: "BEMVINDO10",
  type: "percent",
  value: 10,
  startsAt: null,
  endsAt: null,
  usageLimit: null,
  perClientLimit: null,
  minSubtotalCents: 0,
  scope: "produtos",
  isActive: true,
};

describe("parseDiscountConfig", () => {
  test("schema ausente desliga tudo", () => {
    assert.deepEqual(parseDiscountConfig(null), DISCOUNTS_DISABLED);
    assert.deepEqual(parseDiscountConfig({}), DISCOUNTS_DISABLED);
  });
  test("lê colunas e limita percentuais", () => {
    const parsed = parseDiscountConfig({
      pix_discount_enabled: true,
      pix_discount_percent: 150,
      qty_discount_enabled: true,
      qty_discount_min_quantity: 4,
      qty_discount_type: "fixed",
      qty_discount_value: 1500,
    });
    assert.equal(parsed.pixPercent, 90);
    assert.equal(parsed.qtyType, "fixed");
    assert.equal(parsed.qtyValue, 1500);
  });
});

describe("computeDiscounts: ordem quantidade → cupom → Pix", () => {
  test("cada etapa incide sobre o restante; entrega fora", () => {
    // 100,00 → qty 10% = 10,00 → cupom 10% de 90 = 9,00 → Pix 10% de 81 = 8,10
    const result = computeDiscounts({
      subtotalCents: 10_000,
      totalQuantity: 3,
      deliveryFeeCents: 800,
      config,
      coupon,
      paymentChoice: "pix",
    });
    assert.equal(result.qtyDiscountCents, 1_000);
    assert.equal(result.couponDiscountCents, 900);
    assert.equal(result.pixDiscountCents, 810);
    assert.equal(result.totalCents, 10_000 - 2_710 + 800);
  });

  test("sem Pix escolhido não há desconto Pix (preço cheio nos outros métodos)", () => {
    const result = computeDiscounts({
      subtotalCents: 10_000,
      totalQuantity: 1,
      deliveryFeeCents: 0,
      config,
      coupon: null,
      paymentChoice: "outros",
    });
    assert.equal(result.pixDiscountCents, 0);
    assert.equal(result.totalCents, 10_000);
  });

  test("faltam X unidades para o desconto por quantidade", () => {
    const result = computeDiscounts({
      subtotalCents: 5_000,
      totalQuantity: 1,
      deliveryFeeCents: 0,
      config,
      coupon: null,
      paymentChoice: "outros",
    });
    assert.equal(result.missingQuantity, 2);
    assert.equal(result.qtyDiscountCents, 0);
  });

  test("quantidade com valor fixo aplica uma vez, não por unidade", () => {
    const result = computeDiscounts({
      subtotalCents: 10_000,
      totalQuantity: 5,
      deliveryFeeCents: 0,
      config: {
        ...config,
        qtyType: "fixed",
        qtyValue: 1_500,
        pixEnabled: false,
      },
      coupon: null,
      paymentChoice: "outros",
    });
    assert.equal(result.qtyDiscountCents, 1_500);
  });

  test("tetos: desconto nunca passa do subtotal nem baixa de R$ 0,50", () => {
    const result = computeDiscounts({
      subtotalCents: 1_000,
      totalQuantity: 3,
      deliveryFeeCents: 0,
      config: { ...config, qtyValue: 90, pixPercent: 90 },
      coupon: { ...coupon, value: 100 },
      paymentChoice: "pix",
    });
    assert.ok(result.discountTotalCents <= 1_000);
    assert.equal(result.totalCents, 50);
  });

  test("com entrega, o piso de R$ 0,50 considera a taxa (sem descontá-la)", () => {
    const result = computeDiscounts({
      subtotalCents: 1_000,
      totalQuantity: 1,
      deliveryFeeCents: 800,
      config: DISCOUNTS_DISABLED,
      coupon: { ...coupon, type: "fixed", value: 5_000 },
      paymentChoice: "outros",
    });
    // Desconto limitado ao subtotal; entrega integral no total.
    assert.equal(result.couponDiscountCents, 1_000);
    assert.equal(result.totalCents, 800);
  });

  test("tudo desligado = total antigo (subtotal + entrega)", () => {
    const result = computeDiscounts({
      subtotalCents: 4_500,
      totalQuantity: 2,
      deliveryFeeCents: 800,
      config: DISCOUNTS_DISABLED,
      coupon: null,
      paymentChoice: "pix",
    });
    assert.equal(result.discountTotalCents, 0);
    assert.equal(result.totalCents, 5_300);
  });
});

describe("validateCoupon", () => {
  const now = new Date("2026-12-22T12:00:00-03:00");
  const ctx = {
    now,
    subtotalCents: 5_000,
    totalUses: 0,
    clientUses: 0,
    clientKnown: true,
  };

  test("válido passa", () => {
    assert.equal(validateCoupon(coupon, ctx).ok, true);
  });
  test("inexistente/inativo/vencido/ainda não começou", () => {
    assert.equal(validateCoupon(null, ctx).ok, false);
    assert.equal(validateCoupon({ ...coupon, isActive: false }, ctx).ok, false);
    const vencido = validateCoupon({ ...coupon, endsAt: "2026-12-22T11:00:00-03:00" }, ctx);
    assert.equal(vencido.ok, false);
    if (!vencido.ok) assert.equal(vencido.reason, "vencido");
    const futuro = validateCoupon({ ...coupon, startsAt: "2026-12-23T00:00:00-03:00" }, ctx);
    assert.equal(futuro.ok, false);
    if (!futuro.ok) assert.equal(futuro.reason, "ainda_nao_comecou");
  });
  test("escopo serviços não vale na compra de produto; tudo vale", () => {
    assert.equal(validateCoupon({ ...coupon, scope: "servicos" }, ctx).ok, false);
    assert.equal(validateCoupon({ ...coupon, scope: "tudo" }, ctx).ok, true);
  });
  test("valor mínimo sobre o subtotal bruto", () => {
    const result = validateCoupon({ ...coupon, minSubtotalCents: 6_000 }, ctx);
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.reason, "valor_minimo");
  });
  test("limite total esgotado e limite por cliente", () => {
    const esgotado = validateCoupon({ ...coupon, usageLimit: 5 }, { ...ctx, totalUses: 5 });
    assert.equal(esgotado.ok, false);
    if (!esgotado.ok) assert.equal(esgotado.reason, "esgotado");
    const limite = validateCoupon({ ...coupon, perClientLimit: 1 }, { ...ctx, clientUses: 1 });
    assert.equal(limite.ok, false);
    if (!limite.ok) assert.equal(limite.reason, "limite_cliente");
    // Preview sem identidade não barra pelo limite por cliente.
    assert.equal(
      validateCoupon(
        { ...coupon, perClientLimit: 1 },
        { ...ctx, clientUses: 1, clientKnown: false },
      ).ok,
      true,
    );
  });
});

describe("código do cupom", () => {
  test("case-insensitive e sem espaços", () => {
    assert.equal(normalizeCouponCode(" bem vindo10 "), "BEMVINDO10");
    assert.equal(isValidCouponCode("BEMVINDO10"), true);
    assert.equal(isValidCouponCode("A"), false);
    assert.equal(isValidCouponCode("CUPOM!"), false);
  });
  test("parseCoupon tolera linha do banco", () => {
    const parsed = parseCoupon({
      id: "x",
      code: "natal20",
      discount_type: "fixed",
      discount_value: 2000,
      usage_limit: 10,
      per_client_limit: null,
      min_subtotal_cents: 5000,
      scope: "tudo",
      is_active: true,
    });
    assert.equal(parsed?.code, "NATAL20");
    assert.equal(parsed?.value, 2000);
    assert.equal(parseCoupon(null), null);
    assert.equal(parseCoupon({ code: "X" }), null);
  });
});
