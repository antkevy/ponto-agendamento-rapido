/**
 * Sincronização produto/preço Stripe de um plano do estabelecimento
 * (conta Connect), ao republicar os planos.
 *
 * Auditoria 18 brechas, item 10/prioridade 6: plano publicado no sandbox
 * gravava stripe_product_id/stripe_price_id de teste; com a chave live o
 * checkout falhava fechado e republicar NÃO resolvia — o product_id salvo
 * era mantido sem validar e o price novo era criado sobre produto
 * inexistente no modo live.
 *
 * Regra aqui:
 * - ID salvo é validado com retrieve na conta/modo atual. resource_missing
 *   ou livemode divergente do modo da chave = ID de outro ambiente/conta:
 *   limpa product+price e recria os dois. ID válido no modo atual mantém.
 * - Erro transitório no retrieve (rede, 5xx, rate-limit, permissão) NÃO
 *   limpa nada: propaga e quem chama falha fechado sem gravar no banco —
 *   ID válido não pode ser apagado porque a Stripe piscou.
 * - Preço válido mas divergente (valor/intervalo/moeda/inativo/de outro
 *   produto) gera price novo sobre o produto válido, como antes.
 *
 * Módulo puro com a Stripe injetada (mockável em teste unitário); quem
 * grava os IDs no banco é o chamador, só depois daqui retornar.
 */

import {
  isStripeResourceMissing,
  stripeKeyMode,
  type StripeKeyMode,
} from "./stripe-connect-environment.ts";

export type PlanStripeProduct = {
  id: string;
  livemode?: boolean;
  active?: boolean;
  deleted?: boolean | void;
};

export type PlanStripePrice = {
  id: string;
  livemode?: boolean;
  active?: boolean;
  deleted?: boolean | void;
  unit_amount?: number | null;
  currency?: string;
  recurring?: { interval?: string } | null;
  product?: string | { id: string } | null;
};

export type PlanStripeSyncClient = {
  products: {
    retrieve(
      id: string,
      params: undefined,
      options: { stripeAccount: string },
    ): Promise<PlanStripeProduct>;
    create(
      params: {
        name: string;
        metadata: Record<string, string>;
      },
      options: { stripeAccount: string },
    ): Promise<{ id: string }>;
  };
  prices: {
    retrieve(
      id: string,
      params: undefined,
      options: { stripeAccount: string },
    ): Promise<PlanStripePrice>;
    create(
      params: {
        product: string;
        unit_amount: number;
        currency: string;
        recurring: { interval: "month" | "year" };
        metadata: Record<string, string>;
      },
      options: { stripeAccount: string },
    ): Promise<{ id: string }>;
  };
};

export type PlanStripeSyncInput = {
  stripe: PlanStripeSyncClient;
  stripeAccountId: string;
  professionalId: string;
  plan: {
    id: string;
    name: string;
    priceCents: number;
    interval: "month" | "year";
    stripeProductId: string | null;
    stripePriceId: string | null;
  };
  /** Modo da chave atual; livemode divergente dele = ID de outro ambiente. */
  keyMode: StripeKeyMode;
};

export type PlanStripeSyncResult = {
  productId: string;
  priceId: string;
  /** Price novo foi criado nesta sincronização. */
  createdPrice: boolean;
  /** Product novo foi criado (não havia, ou o salvo era de outro ambiente). */
  createdProduct: boolean;
  /** Havia ID salvo inválido neste ambiente e ele foi descartado. */
  clearedStaleIds: boolean;
};

function livemodeDiverges(livemode: boolean | undefined, keyMode: StripeKeyMode): boolean {
  if (typeof livemode !== "boolean" || keyMode === "unknown") return false;
  return livemode !== (keyMode === "live");
}

export async function syncPlanStripeIds(input: PlanStripeSyncInput): Promise<PlanStripeSyncResult> {
  const { stripe, stripeAccountId, professionalId, plan, keyMode } = input;
  const options = { stripeAccount: stripeAccountId };
  const metadata = { professional_id: professionalId, plan_id: plan.id };

  let productId = plan.stripeProductId;
  let priceId = plan.stripePriceId;
  let clearedStaleIds = false;

  // 1) Produto salvo: só mantém se existir neste ambiente/conta.
  if (productId) {
    try {
      const product = await stripe.products.retrieve(productId, undefined, options);
      if (
        product.deleted ||
        product.active === false ||
        livemodeDiverges(product.livemode, keyMode)
      ) {
        // Produto de outro ambiente (sandbox) ou arquivado: o price salvo
        // pertence a ele, então os dois IDs caem e são recriados.
        productId = null;
        priceId = null;
        clearedStaleIds = true;
      }
    } catch (error) {
      if (!isStripeResourceMissing(error)) throw error;
      productId = null;
      priceId = null;
      clearedStaleIds = true;
    }
  }

  // 2) Preço salvo (com produto válido ou sem produto salvo): valida antes
  //    de reusar. Sem produto salvo, adota o produto do preço válido em vez
  //    de criar produto novo e manter price de outro produto.
  let needsNewPrice = !priceId;
  if (priceId) {
    try {
      const price = await stripe.prices.retrieve(priceId, undefined, options);
      const priceProductId =
        typeof price.product === "string" ? price.product : (price.product?.id ?? null);
      if (price.deleted || livemodeDiverges(price.livemode, keyMode)) {
        priceId = null;
        needsNewPrice = true;
        clearedStaleIds = true;
        // Sem produto salvo validado, o produto do preço divergente também
        // é de outro ambiente: não adotar.
        if (!plan.stripeProductId) productId = null;
      } else if (!productId && priceProductId) {
        productId = priceProductId;
        needsNewPrice =
          price.active === false ||
          price.unit_amount !== plan.priceCents ||
          price.currency !== "brl" ||
          price.recurring?.interval !== plan.interval;
        if (!needsNewPrice) {
          return {
            productId,
            priceId,
            createdPrice: false,
            createdProduct: false,
            clearedStaleIds,
          };
        }
      } else {
        needsNewPrice =
          price.active === false ||
          price.unit_amount !== plan.priceCents ||
          price.currency !== "brl" ||
          price.recurring?.interval !== plan.interval ||
          (priceProductId !== null && priceProductId !== productId);
        if (!needsNewPrice && productId) {
          return {
            productId,
            priceId,
            createdPrice: false,
            createdProduct: false,
            clearedStaleIds,
          };
        }
      }
    } catch (error) {
      if (!isStripeResourceMissing(error)) throw error;
      // Preço não existe neste ambiente. Produto salvo já foi validado
      // acima e é mantido; sem produto salvo, nada a adotar.
      priceId = null;
      needsNewPrice = true;
      clearedStaleIds = true;
    }
  }

  // 3) Cria o que falta. Falha aqui propaga sem gravar nada no banco
  //    (o chamador só persiste os IDs com o par completo em mãos).
  let createdProduct = false;
  if (!productId) {
    const product = await stripe.products.create({ name: plan.name, metadata }, options);
    productId = product.id;
    createdProduct = true;
    needsNewPrice = true;
  }

  let createdPrice = false;
  if (needsNewPrice || !priceId) {
    const price = await stripe.prices.create(
      {
        product: productId,
        unit_amount: plan.priceCents,
        currency: "brl",
        recurring: { interval: plan.interval },
        metadata,
      },
      options,
    );
    priceId = price.id;
    createdPrice = true;
  }

  return { productId, priceId, createdPrice, createdProduct, clearedStaleIds };
}

/** Atalho p/ o chamador derivar o modo sem expor a chave. */
export function planSyncKeyMode(key: string | undefined): StripeKeyMode {
  return stripeKeyMode(key);
}
