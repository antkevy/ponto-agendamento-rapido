/**
 * Pedidos de produto na página pública (Pix/cartão via Stripe + entrega
 * opcional): helpers puros compartilhados entre navegador e Worker, no
 * mesmo padrão de deposit.ts. Sem Supabase/Stripe aqui.
 */

export type ProductSaleConfig = {
  /** Dono ativou a venda avulsa de produtos na página pública. */
  enabled: boolean;
  deliveryEnabled: boolean;
  /** Taxa fixa de entrega em centavos (0 = grátis). */
  deliveryFeeCents: number;
  /** Entrega grátis a partir deste subtotal; null = sem regra. */
  deliveryFreeAboveCents: number | null;
  deliveryEtaText: string;
  deliveryAreaText: string;
};

export const PRODUCT_SALE_DISABLED: ProductSaleConfig = {
  enabled: false,
  deliveryEnabled: false,
  deliveryFeeCents: 0,
  deliveryFreeAboveCents: null,
  deliveryEtaText: "",
  deliveryAreaText: "",
};

function intOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.round(value))
    : fallback;
}

/** Lê a configuração de venda/entrega de profissionais (tolerante a schema ausente). */
export function parseProductSaleConfig(
  row: Record<string, unknown> | null | undefined,
): ProductSaleConfig {
  if (!row) return { ...PRODUCT_SALE_DISABLED };
  const freeAbove = row.delivery_free_above_cents;
  return {
    enabled: row.product_sales_enabled === true,
    deliveryEnabled: row.delivery_enabled === true,
    deliveryFeeCents: intOr(row.delivery_fee_cents, 0),
    deliveryFreeAboveCents:
      typeof freeAbove === "number" &&
      Number.isFinite(freeAbove) &&
      freeAbove > 0
        ? Math.round(freeAbove)
        : null,
    deliveryEtaText:
      typeof row.delivery_eta_text === "string"
        ? row.delivery_eta_text.slice(0, 120)
        : "",
    deliveryAreaText:
      typeof row.delivery_area_text === "string"
        ? row.delivery_area_text.slice(0, 200)
        : "",
  };
}

export type FulfillmentMethod = "retirada" | "entrega";

/** Taxa de entrega em centavos para um subtotal (0 em retirada/grátis). */
export function deliveryFeeCents(
  config: ProductSaleConfig,
  method: FulfillmentMethod,
  subtotalCents: number,
): number {
  if (method !== "entrega" || !config.deliveryEnabled) return 0;
  if (
    config.deliveryFreeAboveCents !== null &&
    subtotalCents >= config.deliveryFreeAboveCents
  ) {
    return 0;
  }
  return Math.max(0, Math.round(config.deliveryFeeCents));
}

export type OrderTotals = {
  subtotalCents: number;
  deliveryFeeCents: number;
  totalCents: number;
};

export function orderTotals(
  config: ProductSaleConfig,
  method: FulfillmentMethod,
  items: Array<{ priceCents: number; quantity: number }>,
): OrderTotals {
  const subtotalCents = items.reduce(
    (sum, item) =>
      sum +
      Math.max(0, Math.round(item.priceCents)) *
        Math.max(0, Math.round(item.quantity)),
    0,
  );
  const fee = deliveryFeeCents(config, method, subtotalCents);
  return {
    subtotalCents,
    deliveryFeeCents: fee,
    totalCents: subtotalCents + fee,
  };
}

export type OrderPaymentStatus =
  "pending" | "paid" | "failed" | "expired" | "refunded";
export type OrderStatus =
  | "novo"
  | "preparando"
  | "saiu_para_entrega"
  | "pronto_para_retirada"
  | "entregue"
  | "retirado"
  | "cancelado";

export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  novo: "Novo",
  preparando: "Preparando",
  saiu_para_entrega: "Saiu para entrega",
  pronto_para_retirada: "Pronto para retirada",
  entregue: "Entregue",
  retirado: "Retirado",
  cancelado: "Cancelado",
};

/** Próximos status operacionais permitidos a partir do atual. */
export function nextOrderStatuses(
  status: OrderStatus,
  method: FulfillmentMethod,
): OrderStatus[] {
  switch (status) {
    case "novo":
      return ["preparando", "cancelado"];
    case "preparando":
      return [
        method === "entrega" ? "saiu_para_entrega" : "pronto_para_retirada",
        "cancelado",
      ];
    case "saiu_para_entrega":
      return ["entregue"];
    case "pronto_para_retirada":
      return ["retirado"];
    default:
      return [];
  }
}

export function canTransitionOrder(
  from: OrderStatus,
  to: OrderStatus,
  method: FulfillmentMethod,
): boolean {
  return nextOrderStatuses(from, method).includes(to);
}

// ---------------------------------------------------------------------------
// API do navegador (as rotas /api/store/* vivem no Worker)
// ---------------------------------------------------------------------------

export type ProductOrderCheckoutInput = {
  slug: string;
  items: Array<{ product_id: string; quantity: number }>;
  method: FulfillmentMethod;
  client_name: string;
  client_phone: string;
  client_email?: string;
  address?: {
    street: string;
    number: string;
    neighborhood: string;
    complement?: string;
    reference?: string;
    city: string;
    state: string;
  } | null;
  captchaToken?: string | null;
};

export type ProductOrderCheckoutResult = {
  url: string;
  sessionId: string;
  orderId: string;
  totalCents: number;
};

export type ProductOrderStatus = {
  status: string;
  paid: boolean;
  orderId: string | null;
  totalCents: number | null;
  method: FulfillmentMethod | null;
  orderStatus: OrderStatus | null;
};

async function readPayload<T>(response: Response): Promise<T> {
  const payload = (await response.json().catch(() => ({}))) as T & {
    error?: string;
  };
  if (!response.ok) {
    throw new Error(payload.error ?? "Não foi possível concluir a operação.");
  }
  return payload;
}

export async function startProductOrderCheckout(
  body: ProductOrderCheckoutInput,
): Promise<ProductOrderCheckoutResult> {
  const response = await fetch("/api/store/checkout", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return readPayload<ProductOrderCheckoutResult>(response);
}

export async function getProductOrderStatus(
  sessionId: string,
  slug: string,
): Promise<ProductOrderStatus> {
  const params = new URLSearchParams({ session_id: sessionId, slug });
  const response = await fetch(`/api/store/status?${params.toString()}`);
  return readPayload<ProductOrderStatus>(response);
}
