/**
 * Pedidos de produto na página pública (Pix/cartão via Stripe + entrega
 * opcional): helpers puros compartilhados entre navegador e Worker, no
 * mesmo padrão de deposit.ts. Sem Supabase/Stripe aqui.
 */

import {
  DISCOUNTS_DISABLED,
  parseDiscountConfig,
  type DiscountConfig,
  type PaymentChoice,
} from "./discounts.ts";

export type { DiscountConfig, PaymentChoice };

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
  /** Desconto Pix + quantidade mínima (discounts.ts). */
  discounts: DiscountConfig;
};

export const PRODUCT_SALE_DISABLED: ProductSaleConfig = {
  enabled: false,
  deliveryEnabled: false,
  deliveryFeeCents: 0,
  deliveryFreeAboveCents: null,
  deliveryEtaText: "",
  deliveryAreaText: "",
  discounts: { ...DISCOUNTS_DISABLED },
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
      typeof freeAbove === "number" && Number.isFinite(freeAbove) && freeAbove > 0
        ? Math.round(freeAbove)
        : null,
    deliveryEtaText:
      typeof row.delivery_eta_text === "string" ? row.delivery_eta_text.slice(0, 120) : "",
    deliveryAreaText:
      typeof row.delivery_area_text === "string" ? row.delivery_area_text.slice(0, 200) : "",
    discounts: parseDiscountConfig(row),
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
  if (config.deliveryFreeAboveCents !== null && subtotalCents >= config.deliveryFreeAboveCents) {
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
      sum + Math.max(0, Math.round(item.priceCents)) * Math.max(0, Math.round(item.quantity)),
    0,
  );
  const fee = deliveryFeeCents(config, method, subtotalCents);
  return {
    subtotalCents,
    deliveryFeeCents: fee,
    totalCents: subtotalCents + fee,
  };
}

export type OrderPaymentStatus = "pending" | "paid" | "failed" | "expired" | "refunded";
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
export function nextOrderStatuses(status: OrderStatus, method: FulfillmentMethod): OrderStatus[] {
  switch (status) {
    case "novo":
      return ["preparando", "cancelado"];
    case "preparando":
      return [method === "entrega" ? "saiu_para_entrega" : "pronto_para_retirada", "cancelado"];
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
  /** "pix" = sessão restrita a Pix (com desconto se configurado);
   * "outros" = preço cheio, sem Pix na sessão. Ausente = como antes. */
  payment_method?: PaymentChoice;
  coupon_code?: string;
  use_cashback?: boolean;
};

export type ProductOrderCheckoutResult = {
  url: string;
  sessionId: string;
  orderId: string;
  totalCents: number;
  discountTotalCents?: number;
};

/** Prévia do cupom no carrinho (o checkout revalida tudo no servidor). */
export type CouponPreviewResult = {
  code: string;
  label: string;
  type: "percent" | "fixed";
  value: number;
  /** Desconto do cupom já na ordem quantidade → cupom (sem o Pix). */
  couponDiscountCents: number;
};

export async function validateCouponPreview(body: {
  slug: string;
  coupon_code: string;
  items: Array<{ product_id: string; quantity: number }>;
  client_phone?: string;
  client_email?: string;
}): Promise<CouponPreviewResult> {
  const response = await fetch("/api/store/coupon/validate", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return readPayload<CouponPreviewResult>(response);
}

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

// ---------------------------------------------------------------------------
// Estoque de produtos
// ---------------------------------------------------------------------------
// stock_quantity null/ausente = migração de estoque ainda não aplicada:
// sem controle (não quebra a venda). Depois da migração, produtos antigos
// nascem com 0 = esgotado até o dono preencher o estoque no painel.

export const LOW_STOCK_THRESHOLD = 3;
export const MAX_ORDER_QUANTITY = 99;

/** Normaliza stock_quantity do banco; null = sem controle de estoque. */
export function parseStockQuantity(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.max(0, Math.floor(value));
}

export type StockState = "uncontrolled" | "out" | "low" | "ok";

export function stockState(stock: number | null | undefined): StockState {
  const parsed = parseStockQuantity(stock);
  if (parsed === null) return "uncontrolled";
  if (parsed === 0) return "out";
  if (parsed <= LOW_STOCK_THRESHOLD) return "low";
  return "ok";
}

/**
 * Disponível para nova compra: estoque menos o reservado por pedidos
 * pending recentes. null = sem controle.
 */
export function availableStock(stock: number | null | undefined, reserved = 0): number | null {
  const parsed = parseStockQuantity(stock);
  if (parsed === null) return null;
  return Math.max(0, parsed - Math.max(0, Math.floor(reserved) || 0));
}

/** Teto de quantidade no carrinho (99 sem controle; estoque se controlado). */
export function maxPurchasable(stock: number | null | undefined, reserved = 0): number {
  const available = availableStock(stock, reserved);
  if (available === null) return MAX_ORDER_QUANTITY;
  return Math.min(MAX_ORDER_QUANTITY, available);
}

export function clampQuantity(
  quantity: number,
  stock: number | null | undefined,
  reserved = 0,
): number {
  const qty = Number.isFinite(quantity) ? Math.floor(quantity) : 0;
  return Math.min(maxPurchasable(stock, reserved), Math.max(0, qty));
}

/** Selo curto de estoque para painel/página pública; null = não mostrar. */
export function stockLabel(stock: number | null | undefined): string | null {
  const parsed = parseStockQuantity(stock);
  if (parsed === null) return null;
  if (parsed === 0) return "Esgotado";
  if (parsed <= LOW_STOCK_THRESHOLD) return parsed === 1 ? "Resta 1" : `Restam ${parsed}`;
  return `Estoque: ${parsed}`;
}

export type StockItemCheck = {
  name: string;
  quantity: number;
  stock: number | null | undefined;
  reserved?: number;
};

/**
 * Mensagem de falta de estoque do primeiro item inviável, ou null se o
 * pedido inteiro cabe no disponível. Usada no carrinho e no servidor.
 */
export function stockShortageMessage(items: StockItemCheck[]): string | null {
  for (const item of items) {
    const available = availableStock(item.stock, item.reserved ?? 0);
    if (available === null) continue;
    if (item.quantity > available) {
      return available === 0
        ? `"${item.name}" está esgotado.`
        : `Estoque insuficiente para "${item.name}": restam ${available}.`;
    }
  }
  return null;
}

/** Validação do campo Estoque do painel: obrigatório, inteiro >= 0. */
export function validateStockInput(
  text: string,
): { ok: true; value: number } | { ok: false; message: string } {
  const clean = text.trim();
  if (clean === "")
    return {
      ok: false,
      message: "Informe o estoque do produto (0 se estiver esgotado).",
    };
  if (!/^\d+$/.test(clean))
    return {
      ok: false,
      message: "O estoque precisa ser um número inteiro, sem casas decimais.",
    };
  const value = Number(clean);
  if (!Number.isSafeInteger(value) || value > 999_999)
    return { ok: false, message: "Informe um estoque de até 999999." };
  return { ok: true, value };
}

// ---------------------------------------------------------------------------
// Configuração pública da loja (venda de produtos + sinal)
// ---------------------------------------------------------------------------
// Lida pelo servidor (/api/store/config, service_role) e NÃO direto do
// Supabase pelo navegador: os grants por coluna de profissionais foram
// concedidos só ao papel anon, então um visitante LOGADO (papel
// authenticated, ex.: o próprio dono testando a página) recebia
// "permission denied", a leitura caía no fallback desligado e a página
// tratava a venda como desativada mesmo com a chave ligada nas
// Configurações. O endpoint devolve as colunas cruas; os parsers de
// sempre (parseProductSaleConfig/parseDepositConfig) fazem o resto.

export type PublicStoreConfigRows = {
  productSaleRow: Record<string, unknown> | null;
  depositRow: Record<string, unknown> | null;
};

export function parsePublicStoreConfigRows(payload: unknown): PublicStoreConfigRows {
  const root = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const row = (value: unknown): Record<string, unknown> | null =>
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  return {
    productSaleRow: row(root.product_sale),
    depositRow: row(root.deposit),
  };
}

export async function fetchPublicStoreConfigRows(slug: string): Promise<PublicStoreConfigRows> {
  const params = new URLSearchParams({ slug });
  const response = await fetch(`/api/store/config?${params.toString()}`);
  if (!response.ok) throw new Error("store_config_unavailable");
  return parsePublicStoreConfigRows(await response.json().catch(() => null));
}
