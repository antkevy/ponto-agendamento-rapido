import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  syncPlanStripeIds,
  type PlanStripePrice,
  type PlanStripeProduct,
  type PlanStripeSyncClient,
} from "../../src/lib/stripe-plan-sync.ts";

type MockState = {
  product?: PlanStripeProduct | Error;
  price?: PlanStripePrice | Error;
  calls: string[];
};

function mockStripe(state: MockState): PlanStripeSyncClient {
  return {
    products: {
      async retrieve(id) {
        state.calls.push(`products.retrieve:${id}`);
        if (state.product instanceof Error) throw state.product;
        if (!state.product) throw resourceMissing("product");
        return state.product;
      },
      async create(params) {
        state.calls.push(`products.create:${params.name}`);
        return { id: "prod_new" };
      },
    },
    prices: {
      async retrieve(id) {
        state.calls.push(`prices.retrieve:${id}`);
        if (state.price instanceof Error) throw state.price;
        if (!state.price) throw resourceMissing("price");
        return state.price;
      },
      async create(params) {
        state.calls.push(`prices.create:${params.product}:${params.unit_amount}`);
        return { id: "price_new" };
      },
    },
  };
}

function resourceMissing(kind: string): Error & { code: string; statusCode: number } {
  return Object.assign(new Error(`No such ${kind}: 'x'`), {
    code: "resource_missing",
    statusCode: 404,
  });
}

function transient(statusCode: number, type: string): Error & { statusCode: number; type: string } {
  return Object.assign(new Error("transient"), { statusCode, type });
}

const basePlan = {
  id: "plan-1",
  name: "Mensal",
  priceCents: 5000,
  interval: "month" as const,
  stripeProductId: "prod_saved",
  stripePriceId: "price_saved",
};

function sync(state: MockState, plan = basePlan, keyMode: "live" | "test" = "live") {
  return syncPlanStripeIds({
    stripe: mockStripe(state),
    stripeAccountId: "acct_1",
    professionalId: "pro-1",
    plan,
    keyMode,
  });
}

describe("syncPlanStripeIds — republicar planos do estabelecimento", () => {
  test("ID sandbox com chave live (resource_missing) limpa product+price e recria", async () => {
    const state: MockState = { product: resourceMissing("product"), calls: [] };
    const result = await sync(state);
    assert.equal(result.productId, "prod_new");
    assert.equal(result.priceId, "price_new");
    assert.equal(result.createdProduct, true);
    assert.equal(result.createdPrice, true);
    assert.equal(result.clearedStaleIds, true);
    // Não tenta reusar o price sandbox: nem retrieve dele.
    assert.deepEqual(state.calls, [
      "products.retrieve:prod_saved",
      "products.create:Mensal",
      "prices.create:prod_new:5000",
    ]);
  });

  test("livemode divergente (produto de teste, chave live) limpa e recria", async () => {
    const state: MockState = {
      product: { id: "prod_saved", livemode: false, active: true },
      calls: [],
    };
    const result = await sync(state);
    assert.equal(result.productId, "prod_new");
    assert.equal(result.priceId, "price_new");
    assert.equal(result.clearedStaleIds, true);
  });

  test("ID live válido mantém product+price, sem criar nada", async () => {
    const state: MockState = {
      product: { id: "prod_saved", livemode: true, active: true },
      price: {
        id: "price_saved",
        livemode: true,
        active: true,
        unit_amount: 5000,
        currency: "brl",
        recurring: { interval: "month" },
        product: "prod_saved",
      },
      calls: [],
    };
    const result = await sync(state);
    assert.equal(result.productId, "prod_saved");
    assert.equal(result.priceId, "price_saved");
    assert.equal(result.createdProduct, false);
    assert.equal(result.createdPrice, false);
    assert.equal(result.clearedStaleIds, false);
    assert.deepEqual(state.calls, ["products.retrieve:prod_saved", "prices.retrieve:price_saved"]);
  });

  test("preço mudou: price novo sobre o produto live válido", async () => {
    const state: MockState = {
      product: { id: "prod_saved", livemode: true, active: true },
      price: {
        id: "price_saved",
        livemode: true,
        active: true,
        unit_amount: 4000,
        currency: "brl",
        recurring: { interval: "month" },
        product: "prod_saved",
      },
      calls: [],
    };
    const result = await sync(state);
    assert.equal(result.productId, "prod_saved");
    assert.equal(result.priceId, "price_new");
    assert.equal(result.createdProduct, false);
  });

  test("price resource_missing com produto válido: mantém produto, cria price", async () => {
    const state: MockState = {
      product: { id: "prod_saved", livemode: true, active: true },
      price: resourceMissing("price"),
      calls: [],
    };
    const result = await sync(state);
    assert.equal(result.productId, "prod_saved");
    assert.equal(result.priceId, "price_new");
    assert.equal(result.clearedStaleIds, true);
  });

  test("erro transitório no retrieve do produto propaga e não cria nada", async () => {
    for (const error of [
      transient(500, "api_error"),
      transient(429, "rate_limit_error"),
      new Error("network down"),
    ]) {
      const state: MockState = { product: error, calls: [] };
      await assert.rejects(sync(state), error);
      assert.deepEqual(state.calls, ["products.retrieve:prod_saved"]);
    }
  });

  test("erro transitório no retrieve do preço propaga e não cria nada", async () => {
    const state: MockState = {
      product: { id: "prod_saved", livemode: true, active: true },
      price: transient(503, "api_error"),
      calls: [],
    };
    await assert.rejects(sync(state));
    assert.deepEqual(state.calls, ["products.retrieve:prod_saved", "prices.retrieve:price_saved"]);
  });

  test("sem IDs salvos cria produto+price (primeira publicação)", async () => {
    const state: MockState = { calls: [] };
    const result = await sync(state, { ...basePlan, stripeProductId: null, stripePriceId: null });
    assert.equal(result.productId, "prod_new");
    assert.equal(result.priceId, "price_new");
    assert.equal(result.clearedStaleIds, false);
  });

  test("só price salvo e válido: adota o produto dele, sem criar", async () => {
    const state: MockState = {
      price: {
        id: "price_saved",
        livemode: true,
        active: true,
        unit_amount: 5000,
        currency: "brl",
        recurring: { interval: "month" },
        product: "prod_from_price",
      },
      calls: [],
    };
    const result = await sync(state, { ...basePlan, stripeProductId: null });
    assert.equal(result.productId, "prod_from_price");
    assert.equal(result.priceId, "price_saved");
    assert.equal(result.createdProduct, false);
    assert.equal(result.createdPrice, false);
  });

  test("sandbox legítimo: chave test + IDs de teste mantém", async () => {
    const state: MockState = {
      product: { id: "prod_saved", livemode: false, active: true },
      price: {
        id: "price_saved",
        livemode: false,
        active: true,
        unit_amount: 5000,
        currency: "brl",
        recurring: { interval: "month" },
        product: "prod_saved",
      },
      calls: [],
    };
    const result = await sync(state, basePlan, "test");
    assert.equal(result.productId, "prod_saved");
    assert.equal(result.priceId, "price_saved");
    assert.equal(result.clearedStaleIds, false);
  });
});
