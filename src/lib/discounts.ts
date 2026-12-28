/**
 * Descontos da venda de produtos: Pix, quantidade mínima e cupons.
 * Helpers puros compartilhados entre navegador e Worker (padrão de
 * product-orders.ts/deposit.ts). Sem Supabase/Stripe aqui: o servidor
 * recalcula tudo a partir do banco; o carrinho só mostra a prévia.
 *
 * Ordem de aplicação (fixa, documentada para o dono):
 *   1. desconto por quantidade mínima, sobre o subtotal de produtos;
 *   2. cupom, sobre o que restou;
 *   3. desconto Pix, sobre o que restou (só se o cliente escolheu Pix).
 * A taxa de entrega fica FORA de todos os descontos. O desconto total
 * nunca passa do subtotal e o total do pedido nunca fica abaixo de
 * R$ 0,50 (mínimo de cobrança) — cada etapa é limitada ao teto que
 * ainda resta, na ordem acima.
 */

export const MIN_ORDER_TOTAL_CENTS = 50;

/**
 * Impressão do contexto em que a prévia do cupom foi validada
 * (carrinho + identidade do cliente, que entram no subtotal mínimo e
 * no limite por cliente). Se qualquer parte muda depois de aplicar,
 * a prévia está obsoleta: a tela não pode seguir mostrando o desconto
 * nem mandar o código no checkout sem revalidar — o servidor
 * revalida e recusaria, com total diferente do exibido.
 */
export function couponPreviewFingerprint(input: {
  items: { productId: string; quantity: number }[];
  clientPhone?: string | null;
  clientEmail?: string | null;
}): string {
  const items = [...input.items]
    .filter((item) => item.quantity > 0)
    .sort((a, b) => a.productId.localeCompare(b.productId))
    .map((item) => `${item.productId}x${item.quantity}`)
    .join(",");
  const phone = (input.clientPhone ?? "").replace(/\D/g, "");
  const email = (input.clientEmail ?? "").trim().toLowerCase();
  return `${items}|${phone}|${email}`;
}

export type DiscountType = "percent" | "fixed";
export type CouponScope = "produtos" | "servicos" | "tudo";
export type PaymentChoice = "pix" | "outros";

export type DiscountConfig = {
  /** Desconto para quem paga no Pix (sessão Stripe restrita a Pix). */
  pixEnabled: boolean;
  /** Percentual do desconto Pix (0–90, pode ter casas decimais). */
  pixPercent: number;
  /** Desconto por quantidade mínima de unidades no carrinho. */
  qtyEnabled: boolean;
  /** Unidades mínimas (soma das quantidades) para o desconto valer. */
  qtyMinQuantity: number;
  qtyType: DiscountType;
  /** Percentual (type=percent) ou valor fixo em centavos (type=fixed),
   * aplicado uma vez sobre o subtotal — não por unidade. */
  qtyValue: number;
};

export const DISCOUNTS_DISABLED: DiscountConfig = {
  pixEnabled: false,
  pixPercent: 0,
  qtyEnabled: false,
  qtyMinQuantity: 0,
  qtyType: "percent",
  qtyValue: 0,
};

function numOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function clampPercent(value: number, max: number): number {
  return Math.min(max, Math.max(0, value));
}

/** Lê pix_discount e qty_discount de profissionais (tolerante a schema ausente). */
export function parseDiscountConfig(
  row: Record<string, unknown> | null | undefined,
): DiscountConfig {
  if (!row) return { ...DISCOUNTS_DISABLED };
  const qtyType: DiscountType = row.qty_discount_type === "fixed" ? "fixed" : "percent";
  const qtyRaw = numOr(row.qty_discount_value, 0);
  return {
    pixEnabled: row.pix_discount_enabled === true,
    pixPercent: clampPercent(numOr(row.pix_discount_percent, 0), 90),
    qtyEnabled: row.qty_discount_enabled === true,
    qtyMinQuantity: Math.min(999, Math.max(0, Math.floor(numOr(row.qty_discount_min_quantity, 0)))),
    qtyType,
    qtyValue:
      qtyType === "percent"
        ? clampPercent(qtyRaw, 90)
        : Math.min(10_000_000, Math.max(0, Math.round(qtyRaw))),
  };
}

/** true se a linha já tem as colunas de desconto (migração aplicada). */
export function discountConfigInstalled(row: Record<string, unknown> | null | undefined): boolean {
  return !!row && "pix_discount_enabled" in row;
}

export type Coupon = {
  id: string;
  code: string;
  type: DiscountType;
  /** Percentual (0–100) ou valor fixo em centavos. */
  value: number;
  startsAt: string | null;
  endsAt: string | null;
  /** Limite total de usos pagos; null = ilimitado. */
  usageLimit: number | null;
  /** Limite por cliente (telefone ou e-mail); null = ilimitado. */
  perClientLimit: number | null;
  /** Subtotal mínimo de produtos (bruto, antes dos descontos). */
  minSubtotalCents: number;
  scope: CouponScope;
  isActive: boolean;
};

/** Código é case-insensitive: guardado e comparado em maiúsculas. */
export function normalizeCouponCode(value: unknown): string {
  return typeof value === "string"
    ? value.trim().toUpperCase().replace(/\s+/g, "").slice(0, 40)
    : "";
}

export function isValidCouponCode(code: string): boolean {
  return /^[A-Z0-9][A-Z0-9_-]{1,39}$/.test(code);
}

/** Converte uma linha da tabela cupons; null se a linha não presta. */
export function parseCoupon(row: Record<string, unknown> | null | undefined): Coupon | null {
  if (!row || typeof row.id !== "string") return null;
  const code = normalizeCouponCode(row.code);
  if (!code) return null;
  const type: DiscountType = row.discount_type === "fixed" ? "fixed" : "percent";
  const rawValue = numOr(row.discount_value, 0);
  const limitOrNull = (value: unknown): number | null =>
    typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : null;
  const scope: CouponScope =
    row.scope === "servicos" || row.scope === "tudo" ? row.scope : "produtos";
  return {
    id: row.id,
    code,
    type,
    value:
      type === "percent"
        ? clampPercent(rawValue, 100)
        : Math.min(10_000_000, Math.max(0, Math.round(rawValue))),
    startsAt: typeof row.starts_at === "string" ? row.starts_at : null,
    endsAt: typeof row.ends_at === "string" ? row.ends_at : null,
    usageLimit: limitOrNull(row.usage_limit),
    perClientLimit: limitOrNull(row.per_client_limit),
    minSubtotalCents: Math.max(0, Math.round(numOr(row.min_subtotal_cents, 0))),
    scope,
    isActive: row.is_active !== false,
  };
}

export type CouponRejection =
  | "nao_encontrado"
  | "inativo"
  | "ainda_nao_comecou"
  | "vencido"
  | "escopo"
  | "valor_minimo"
  | "esgotado"
  | "limite_cliente";

export type CouponValidation =
  { ok: true } | { ok: false; reason: CouponRejection; message: string };

/**
 * Valida um cupom para uma compra de produtos. `totalUses`/`clientUses`
 * contam usos pagos + reservas de pedidos pending recentes (o servidor
 * monta esses números; o registro definitivo só nasce após o pagamento).
 */
export function validateCoupon(
  coupon: Coupon | null,
  ctx: {
    now: Date;
    subtotalCents: number;
    totalUses: number;
    clientUses: number;
    /** Identidade do cliente conhecida? Sem telefone/e-mail o limite
     * por cliente é conferido só no checkout (preview não barra). */
    clientKnown: boolean;
  },
): CouponValidation {
  if (!coupon) {
    return { ok: false, reason: "nao_encontrado", message: "Cupom inválido." };
  }
  if (!coupon.isActive) {
    return {
      ok: false,
      reason: "inativo",
      message: "Este cupom está inativo.",
    };
  }
  if (coupon.startsAt && ctx.now.getTime() < new Date(coupon.startsAt).getTime()) {
    return {
      ok: false,
      reason: "ainda_nao_comecou",
      message: "Este cupom ainda não começou a valer.",
    };
  }
  if (coupon.endsAt && ctx.now.getTime() > new Date(coupon.endsAt).getTime()) {
    return { ok: false, reason: "vencido", message: "Este cupom já venceu." };
  }
  if (coupon.scope === "servicos") {
    return {
      ok: false,
      reason: "escopo",
      message: "Este cupom vale só para serviços, não para produtos.",
    };
  }
  if (ctx.subtotalCents < coupon.minSubtotalCents) {
    return {
      ok: false,
      reason: "valor_minimo",
      message: "O pedido ainda não atinge o valor mínimo deste cupom.",
    };
  }
  if (coupon.usageLimit !== null && ctx.totalUses >= coupon.usageLimit) {
    return { ok: false, reason: "esgotado", message: "Este cupom já esgotou." };
  }
  if (
    ctx.clientKnown &&
    coupon.perClientLimit !== null &&
    ctx.clientUses >= coupon.perClientLimit
  ) {
    return {
      ok: false,
      reason: "limite_cliente",
      message: "Você já usou este cupom o máximo de vezes permitido.",
    };
  }
  return { ok: true };
}

function percentOf(baseCents: number, percent: number): number {
  return Math.round((baseCents * clampPercent(percent, 100)) / 100);
}

export type DiscountBreakdown = {
  subtotalCents: number;
  totalQuantity: number;
  /** Unidades que faltam para o desconto por quantidade (0 = já vale
   * ou recurso desligado). */
  missingQuantity: number;
  qtyDiscountCents: number;
  couponDiscountCents: number;
  pixDiscountCents: number;
  discountTotalCents: number;
  deliveryFeeCents: number;
  totalCents: number;
};

/**
 * Aplica quantidade → cupom → Pix, com tetos: desconto total ≤ subtotal
 * e total (com entrega) ≥ R$ 0,50. Entrega nunca é descontada.
 */
export function computeDiscounts(input: {
  subtotalCents: number;
  totalQuantity: number;
  deliveryFeeCents: number;
  config: DiscountConfig;
  coupon: Coupon | null;
  paymentChoice: PaymentChoice;
}): DiscountBreakdown {
  const subtotal = Math.max(0, Math.round(input.subtotalCents));
  const delivery = Math.max(0, Math.round(input.deliveryFeeCents));
  const quantity = Math.max(0, Math.floor(input.totalQuantity));
  const { config } = input;

  // Teto global: nunca descontar mais que o subtotal nem baixar o total
  // (subtotal - descontos + entrega) de R$ 0,50.
  let remainingCap = Math.max(0, Math.min(subtotal, subtotal + delivery - MIN_ORDER_TOTAL_CENTS));
  const take = (wanted: number): number => {
    const applied = Math.max(0, Math.min(Math.round(wanted), remainingCap));
    remainingCap -= applied;
    return applied;
  };

  const qtyApplies =
    config.qtyEnabled && config.qtyMinQuantity > 0 && quantity >= config.qtyMinQuantity;
  const missingQuantity =
    config.qtyEnabled && config.qtyMinQuantity > 0 && quantity < config.qtyMinQuantity
      ? config.qtyMinQuantity - quantity
      : 0;
  const qtyDiscountCents = qtyApplies
    ? take(
        config.qtyType === "percent"
          ? percentOf(subtotal, config.qtyValue)
          : Math.round(config.qtyValue),
      )
    : 0;

  const afterQty = subtotal - qtyDiscountCents;
  const couponDiscountCents = input.coupon
    ? take(
        input.coupon.type === "percent"
          ? percentOf(afterQty, input.coupon.value)
          : Math.round(input.coupon.value),
      )
    : 0;

  const afterCoupon = afterQty - couponDiscountCents;
  const pixDiscountCents =
    config.pixEnabled && config.pixPercent > 0 && input.paymentChoice === "pix"
      ? take(percentOf(afterCoupon, config.pixPercent))
      : 0;

  const discountTotalCents = qtyDiscountCents + couponDiscountCents + pixDiscountCents;
  return {
    subtotalCents: subtotal,
    totalQuantity: quantity,
    missingQuantity,
    qtyDiscountCents,
    couponDiscountCents,
    pixDiscountCents,
    discountTotalCents,
    deliveryFeeCents: delivery,
    totalCents: subtotal - discountTotalCents + delivery,
  };
}

/** Rótulo curto do cupom para carrinho/painel (ex.: "10% OFF", "R$ 15,00 OFF" sem o R$). */
export function couponValueLabel(coupon: Pick<Coupon, "type" | "value">): string {
  return coupon.type === "percent"
    ? `${trimPercent(coupon.value)}% OFF`
    : `${(coupon.value / 100).toFixed(2).replace(".", ",")} OFF`;
}

export function trimPercent(value: number): string {
  return Number.isInteger(value)
    ? String(value)
    : value.toFixed(2).replace(/0+$/, "").replace(/\.$/, "").replace(".", ",");
}
