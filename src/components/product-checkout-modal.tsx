import { useEffect, useMemo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Bike,
  CreditCard,
  Mail,
  MapPin,
  MessageCircle,
  Minus,
  Plus,
  QrCode,
  ShoppingBag,
  Store,
  Ticket,
  User,
  X,
} from "lucide-react";
import { Modal } from "@/components/modal";
import { PhoneInput } from "@/components/phone-input";
import { Turnstile } from "@/components/turnstile";
import { UIButton, UIInput } from "@/components/ui-kit";
import { formatBRL } from "@/lib/booking";
import { isValidPhoneBR } from "@/lib/phone";
import { publicRuntimeEnv } from "@/lib/runtime-env";
import {
  clampQuantity,
  maxPurchasable,
  orderTotals,
  startProductOrderCheckout,
  stockLabel,
  stockShortageMessage,
  stockState,
  validateCouponPreview,
  type CouponPreviewResult,
  type FulfillmentMethod,
  type PaymentChoice,
  type ProductSaleConfig,
} from "@/lib/product-orders";
import { cashbackCheckoutUseCents } from "@/lib/cashback";
import {
  computeDiscounts,
  couponPreviewFingerprint,
  normalizeCouponCode,
  trimPercent,
  type Coupon,
} from "@/lib/discounts";
import { cn } from "@/lib/utils";

export type CheckoutProduct = {
  id: string;
  name: string;
  price_cents: number;
  image_url: string | null;
  /** null/ausente = sem controle de estoque (migração não aplicada). */
  stock_quantity?: number | null;
};

/**
 * Carrinho + checkout do pedido de produto (folha inferior no mobile).
 * O total exibido é prévia: o servidor recalcula preços e taxa do banco.
 */
export function ProductCheckoutModal({
  slug,
  businessName,
  businessAddress,
  products,
  initialProductId,
  config,
  onClose,
}: {
  slug: string;
  businessName: string;
  businessAddress: string | null;
  products: CheckoutProduct[];
  initialProductId: string;
  config: ProductSaleConfig;
  onClose: () => void;
}) {
  const [quantities, setQuantities] = useState<Record<string, number>>(() => {
    const initial = products.find((product) => product.id === initialProductId);
    return {
      [initialProductId]: initial ? clampQuantity(1, initial.stock_quantity) : 1,
    };
  });
  const [method, setMethod] = useState<FulfillmentMethod>("retirada");
  const pixDiscountActive = config.discounts.pixEnabled && config.discounts.pixPercent > 0;
  const [paymentChoice, setPaymentChoice] = useState<PaymentChoice>(
    pixDiscountActive ? "pix" : "outros",
  );
  const [couponText, setCouponText] = useState("");
  const [appliedCoupon, setAppliedCoupon] = useState<CouponPreviewResult | null>(null);
  // Contexto (carrinho + telefone/e-mail) em que a prévia foi validada.
  const [appliedCouponFingerprint, setAppliedCouponFingerprint] = useState<string | null>(null);
  const [couponError, setCouponError] = useState<string | null>(null);
  const [applyingCoupon, setApplyingCoupon] = useState(false);
  const [name, setName] = useState("");
  const [cashback, setCashback] = useState<{
    enabled: boolean;
    percent: number;
    balanceCents: number;
  } | null>(null);
  const [useCashback, setUseCashback] = useState(false);
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  useEffect(() => {
    if (!isValidPhoneBR(phone)) {
      setCashback(null);
      setUseCashback(false);
      return;
    }
    let active = true;
    const t = setTimeout(() => {
      fetch(
        `/api/cashback/balance?slug=${encodeURIComponent(slug)}&phone=${encodeURIComponent(phone)}`,
      )
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (active) setCashback(d);
        })
        .catch(() => {});
    }, 500);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [phone, slug]);
  const [address, setAddress] = useState({
    street: "",
    number: "",
    neighborhood: "",
    complement: "",
    reference: "",
    city: "",
    state: "",
  });

  const [remoteSiteKey, setRemoteSiteKey] = useState<string | undefined>();
  useEffect(() => {
    let active = true;
    fetch("/api/site-config")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { turnstileSiteKey?: string | null } | null) => {
        if (active && typeof data?.turnstileSiteKey === "string" && data.turnstileSiteKey) {
          setRemoteSiteKey(data.turnstileSiteKey);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  const captchaSiteKey =
    (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined) ||
    publicRuntimeEnv().TURNSTILE_SITE_KEY ||
    remoteSiteKey;
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaKey, setCaptchaKey] = useState(0);

  const cartItems = useMemo(
    () =>
      products
        .map((product) => ({ product, quantity: quantities[product.id] ?? 0 }))
        .filter((item) => item.quantity > 0),
    [products, quantities],
  );
  const totals = orderTotals(
    config,
    method,
    cartItems.map((item) => ({
      priceCents: item.product.price_cents,
      quantity: item.quantity,
    })),
  );
  // Cupom obsoleto: mudou carrinho/telefone/e-mail depois de aplicar,
  // a prévia não vale mais (subtotal mínimo/limite por cliente podem
  // ter mudado). Sai da conta e do checkout até reaplicar; o servidor
  // revalidaria e recusaria com total diferente do exibido.
  const currentCouponFingerprint = couponPreviewFingerprint({
    items: cartItems.map((item) => ({ productId: item.product.id, quantity: item.quantity })),
    clientPhone: phone,
    clientEmail: email,
  });
  const couponStale =
    appliedCoupon !== null && appliedCouponFingerprint !== currentCouponFingerprint;
  const effectiveCoupon = couponStale ? null : appliedCoupon;
  // Prévia dos descontos na ordem quantidade → cupom → Pix (o servidor
  // recalcula e revalida o cupom no checkout).
  const couponForMath: Coupon | null = effectiveCoupon
    ? {
        id: "",
        code: effectiveCoupon.code,
        type: effectiveCoupon.type,
        value: effectiveCoupon.value,
        startsAt: null,
        endsAt: null,
        usageLimit: null,
        perClientLimit: null,
        minSubtotalCents: 0,
        scope: "produtos",
        isActive: true,
      }
    : null;
  const totalQuantity = cartItems.reduce((sum, item) => sum + item.quantity, 0);
  const breakdownFor = (choice: PaymentChoice) =>
    computeDiscounts({
      subtotalCents: totals.subtotalCents,
      totalQuantity,
      deliveryFeeCents: totals.deliveryFeeCents,
      config: config.discounts,
      coupon: couponForMath,
      paymentChoice: choice,
    });
  const breakdown = breakdownFor(paymentChoice);
  const pixBreakdown = breakdownFor("pix");
  const otherBreakdown = breakdownFor("outros");
  // Total exibido já abatido do cashback (mesmo teto do servidor:
  // saldo, fora a entrega, piso R$ 0,50). Antes a tela mostrava o
  // total cheio e o Stripe cobrava menos — divergência visível.
  const cashbackUseFor = (totalCents: number) =>
    useCashback && cashback?.enabled
      ? cashbackCheckoutUseCents({
          balanceCents: cashback.balanceCents,
          totalCents,
          deliveryFeeCents: totals.deliveryFeeCents,
        })
      : 0;
  const cashbackUsedCents = cashbackUseFor(breakdown.totalCents);
  const displayTotalCents = breakdown.totalCents - cashbackUsedCents;
  const pixDisplayTotalCents = pixBreakdown.totalCents - cashbackUseFor(pixBreakdown.totalCents);
  const otherDisplayTotalCents =
    otherBreakdown.totalCents - cashbackUseFor(otherBreakdown.totalCents);

  async function applyCoupon() {
    const code = normalizeCouponCode(couponText);
    if (!code) {
      setCouponError("Informe o código do cupom.");
      return;
    }
    if (cartItems.length === 0) {
      setCouponError("Selecione pelo menos um produto.");
      return;
    }
    setApplyingCoupon(true);
    setCouponError(null);
    try {
      const result = await validateCouponPreview({
        slug,
        coupon_code: code,
        items: cartItems.map((item) => ({
          product_id: item.product.id,
          quantity: item.quantity,
        })),
        client_phone: phone || undefined,
        client_email: email.trim() || undefined,
      });
      setAppliedCoupon(result);
      setAppliedCouponFingerprint(
        couponPreviewFingerprint({
          items: cartItems.map((item) => ({
            productId: item.product.id,
            quantity: item.quantity,
          })),
          clientPhone: phone,
          clientEmail: email,
        }),
      );
      setCouponText(result.code);
      toast.success(`Cupom ${result.code} aplicado.`);
    } catch (error) {
      setAppliedCoupon(null);
      setAppliedCouponFingerprint(null);
      setCouponError(error instanceof Error ? error.message : "Cupom inválido.");
    } finally {
      setApplyingCoupon(false);
    }
  }

  function setQuantity(productId: string, quantity: number) {
    const product = products.find((item) => item.id === productId);
    setQuantities((prev) => ({
      ...prev,
      // Quantidade nunca passa do estoque disponível.
      [productId]: clampQuantity(quantity, product?.stock_quantity),
    }));
  }

  const checkout = useMutation({
    mutationFn: async () => {
      if (cartItems.length === 0) throw new Error("Selecione pelo menos um produto.");
      const shortage = stockShortageMessage(
        cartItems.map((item) => ({
          name: item.product.name,
          quantity: item.quantity,
          stock: item.product.stock_quantity,
        })),
      );
      if (shortage) throw new Error(shortage);
      if (name.trim().length < 2) throw new Error("Informe seu nome.");
      if (!isValidPhoneBR(phone)) throw new Error("Informe um WhatsApp válido.");
      if (email.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) {
        throw new Error("E-mail inválido.");
      }
      if (method === "entrega") {
        if (
          !address.street.trim() ||
          !address.number.trim() ||
          !address.neighborhood.trim() ||
          !address.city.trim()
        ) {
          throw new Error("Informe o endereço de entrega completo.");
        }
        if (!/^[A-Za-z]{2}$/.test(address.state.trim())) {
          throw new Error("Informe a UF do endereço (ex.: CE).");
        }
      }
      if (import.meta.env.PROD && captchaSiteKey && !captchaToken) {
        throw new Error("Conclua a verificação de segurança antes de continuar.");
      }
      const result = await startProductOrderCheckout({
        slug,
        items: cartItems.map((item) => ({
          product_id: item.product.id,
          quantity: item.quantity,
        })),
        method,
        client_name: name.trim(),
        client_phone: phone,
        client_email: email.trim() || undefined,
        address: method === "entrega" ? address : null,
        captchaToken,
        // Sem desconto Pix configurado, mantém o fluxo antigo (métodos
        // da conta, sem restrição).
        payment_method: pixDiscountActive ? paymentChoice : undefined,
        coupon_code: effectiveCoupon?.code,
        use_cashback: useCashback && (cashback?.balanceCents ?? 0) > 0,
      });
      window.location.href = result.url;
    },
    onError: (e: Error) => {
      toast.error(e.message);
      setCaptchaToken(null);
      setCaptchaKey((key) => key + 1);
    },
  });

  return (
    <Modal onClose={onClose} hideFooter variant="sheet" ariaLabel="Comprar produtos">
      <button
        type="button"
        onClick={onClose}
        aria-label="Fechar"
        className="absolute right-3 top-3 grid min-h-[44px] min-w-[44px] place-items-center rounded-full bg-secondary text-foreground"
      >
        <X className="h-5 w-5" />
      </button>
      <div className="space-y-5">
        <div className="pr-12">
          <h2 className="text-2xl font-bold tracking-tight text-foreground">Comprar produtos</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {businessName} · pague pelo Stripe. Seus dados de pagamento não passam por este site.
          </p>
        </div>

        <div className="space-y-2">
          {products.map((product) => {
            const quantity = quantities[product.id] ?? 0;
            const outOfStock = stockState(product.stock_quantity) === "out";
            const maxQuantity = maxPurchasable(product.stock_quantity);
            const label = stockLabel(product.stock_quantity);
            return (
              <div
                key={product.id}
                className={cn(
                  "flex min-w-0 items-center gap-3 rounded-2xl border border-border p-3",
                  outOfStock && "opacity-60",
                )}
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-foreground">{product.name}</p>
                  <p className="text-sm tabular-nums text-muted-foreground">
                    {formatBRL(product.price_cents)}
                    {label && stockState(product.stock_quantity) !== "ok" ? (
                      <span className="ml-2 text-xs font-semibold">{label}</span>
                    ) : null}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    aria-label={`Diminuir ${product.name}`}
                    disabled={quantity === 0}
                    onClick={() => setQuantity(product.id, quantity - 1)}
                    className="grid min-h-[44px] min-w-[44px] place-items-center rounded-full border border-border text-foreground disabled:opacity-40"
                  >
                    <Minus className="h-4 w-4" />
                  </button>
                  <span className="w-8 text-center text-sm font-bold tabular-nums">{quantity}</span>
                  <button
                    type="button"
                    aria-label={`Adicionar ${product.name}`}
                    disabled={quantity >= maxQuantity}
                    onClick={() => setQuantity(product.id, quantity + 1)}
                    className="grid min-h-[44px] min-w-[44px] place-items-center rounded-full border border-border text-foreground disabled:opacity-40"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        <div>
          <p className="mb-2 text-sm font-semibold text-foreground">Como você recebe?</p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              aria-pressed={method === "retirada"}
              onClick={() => setMethod("retirada")}
              className={cn(
                "min-h-[52px] rounded-2xl border px-3 py-2 text-left text-sm font-semibold transition-colors",
                method === "retirada"
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border text-foreground",
              )}
            >
              <Store className="mb-1 h-4 w-4" />
              Retirada no local
            </button>
            <button
              type="button"
              aria-pressed={method === "entrega"}
              disabled={!config.deliveryEnabled}
              onClick={() => setMethod("entrega")}
              className={cn(
                "min-h-[52px] rounded-2xl border px-3 py-2 text-left text-sm font-semibold transition-colors disabled:opacity-40",
                method === "entrega"
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border text-foreground",
              )}
            >
              <Bike className="mb-1 h-4 w-4" />
              Entrega
              {!config.deliveryEnabled && (
                <span className="block text-xs font-normal">Não disponível</span>
              )}
            </button>
          </div>
          {method === "retirada" && businessAddress && (
            <a
              href={`https://www.google.com/maps/search/${encodeURIComponent(businessAddress)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-2 inline-flex items-start gap-1.5 text-xs text-muted-foreground hover:text-accent transition-colors"
            >
              <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              Ver localização
            </a>
          )}
          {method === "entrega" && (config.deliveryEtaText || config.deliveryAreaText) && (
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
              {[config.deliveryEtaText, config.deliveryAreaText].filter(Boolean).join(" · ")}
            </p>
          )}
        </div>

        {method === "entrega" && (
          <div className="space-y-3">
            <div className="grid grid-cols-[1fr_96px] gap-3">
              <UIInput
                label="Rua"
                required
                value={address.street}
                onChange={(e) => setAddress({ ...address, street: e.target.value })}
                autoComplete="street-address"
                placeholder="Nome da rua"
              />
              <UIInput
                label="Número"
                required
                value={address.number}
                onChange={(e) => setAddress({ ...address, number: e.target.value })}
                placeholder="123"
              />
            </div>
            <UIInput
              label="Bairro"
              required
              value={address.neighborhood}
              onChange={(e) => setAddress({ ...address, neighborhood: e.target.value })}
              placeholder="Seu bairro"
            />
            <div className="grid grid-cols-2 gap-3">
              <UIInput
                label="Complemento"
                value={address.complement}
                onChange={(e) => setAddress({ ...address, complement: e.target.value })}
                placeholder="Apto, bloco..."
              />
              <UIInput
                label="Referência"
                value={address.reference}
                onChange={(e) => setAddress({ ...address, reference: e.target.value })}
                placeholder="Perto de..."
              />
            </div>
            <div className="grid grid-cols-[1fr_80px] gap-3">
              <UIInput
                label="Cidade"
                required
                value={address.city}
                onChange={(e) => setAddress({ ...address, city: e.target.value })}
                autoComplete="address-level2"
                placeholder="Sua cidade"
              />
              <UIInput
                label="UF"
                required
                value={address.state}
                onChange={(e) =>
                  setAddress({
                    ...address,
                    state: e.target.value.toUpperCase().slice(0, 2),
                  })
                }
                autoComplete="address-level1"
                placeholder="CE"
              />
            </div>
          </div>
        )}

        <div className="space-y-3">
          <UIInput
            label="Nome completo"
            icon={User}
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="name"
            placeholder="Seu nome completo"
          />
          <label className="block">
            <span className="mb-2 block text-sm font-semibold text-foreground">WhatsApp</span>
            <span className="ui-field">
              <MessageCircle className="ui-field-icon" />
              <PhoneInput value={phone} onChange={setPhone} className="ui-field-input pl-11" />
            </span>
          </label>
          <UIInput
            label="E-mail (opcional)"
            icon={Mail}
            type="email"
            inputMode="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="seu@email.com"
          />
        </div>

        <div className="space-y-2">
          <p className="inline-flex items-center gap-1.5 text-sm font-semibold text-foreground">
            <Ticket className="h-4 w-4" /> Cupom de desconto
          </p>
          {effectiveCoupon ? (
            <div className="flex min-h-[52px] items-center gap-2 rounded-2xl border border-foreground px-3 py-2">
              <span className="min-w-0 flex-1 truncate text-sm font-bold">
                {effectiveCoupon.code}
                <span className="ml-2 font-semibold text-muted-foreground">
                  {effectiveCoupon.label}
                </span>
              </span>
              <span className="shrink-0 text-sm font-bold tabular-nums">
                −{formatBRL(breakdown.couponDiscountCents)}
              </span>
              <button
                type="button"
                aria-label="Remover cupom"
                onClick={() => {
                  setAppliedCoupon(null);
                  setAppliedCouponFingerprint(null);
                  setCouponText("");
                  setCouponError(null);
                }}
                className="grid min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-full text-muted-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <div className="flex gap-2">
              <input
                value={couponText}
                onChange={(e) => setCouponText(e.target.value.toUpperCase())}
                placeholder="Código do cupom"
                autoCapitalize="characters"
                autoComplete="off"
                className="ui-field-input min-w-0 flex-1 uppercase"
                aria-label="Código do cupom"
              />
              <button
                type="button"
                disabled={applyingCoupon || !couponText.trim()}
                onClick={() => void applyCoupon()}
                className="min-h-[52px] shrink-0 rounded-full border border-border px-5 text-sm font-bold text-foreground disabled:opacity-50"
              >
                {applyingCoupon ? "Conferindo..." : "Aplicar"}
              </button>
            </div>
          )}
          {couponStale && !couponError && (
            <p className="text-sm font-semibold text-muted-foreground">
              O carrinho ou seus dados mudaram: aplique o cupom de novo para conferir o desconto.
            </p>
          )}
          {couponError && (
            <p role="alert" className="text-sm font-semibold text-destructive">
              {couponError}
            </p>
          )}
        </div>

        {pixDiscountActive && (
          <div>
            <p className="mb-2 text-sm font-semibold text-foreground">Como você paga?</p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                aria-pressed={paymentChoice === "pix"}
                onClick={() => setPaymentChoice("pix")}
                className={cn(
                  "min-h-[64px] rounded-2xl border px-3 py-2 text-left text-sm font-semibold transition-colors",
                  paymentChoice === "pix"
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border text-foreground",
                )}
              >
                <QrCode className="mb-1 h-4 w-4" />
                Pix · {trimPercent(config.discounts.pixPercent)}% OFF
                <span className="block text-base font-bold tabular-nums">
                  {formatBRL(pixDisplayTotalCents)}
                </span>
              </button>
              <button
                type="button"
                aria-pressed={paymentChoice === "outros"}
                onClick={() => setPaymentChoice("outros")}
                className={cn(
                  "min-h-[64px] rounded-2xl border px-3 py-2 text-left text-sm font-semibold transition-colors",
                  paymentChoice === "outros"
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border text-foreground",
                )}
              >
                <CreditCard className="mb-1 h-4 w-4" />
                Outros métodos
                <span className="block text-base font-bold tabular-nums">
                  {formatBRL(otherDisplayTotalCents)}
                </span>
              </button>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              No Pix o desconto já entra no total e a tela de pagamento abre só com Pix. Nos outros
              métodos vale o preço sem o desconto Pix.
            </p>
          </div>
        )}

        {cashback?.enabled && cashback.balanceCents > 0 && (
          <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-2xl border border-border p-4 text-sm">
            <span>
              Usar meu cashback de <strong>{formatBRL(cashback.balanceCents)}</strong>
            </span>
            <input
              type="checkbox"
              checked={useCashback}
              onChange={(e) => setUseCashback(e.target.checked)}
              className="h-5 w-5"
            />
          </label>
        )}
        {cashback?.enabled && cashback.percent > 0 && (
          <p className="text-xs text-muted-foreground">
            Você ganha {cashback.percent}% de cashback neste pedido.
          </p>
        )}
        <div className="space-y-1.5 rounded-2xl border border-border p-4 text-sm">
          <p className="flex items-center justify-between gap-3">
            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
              <ShoppingBag className="h-4 w-4" /> Produtos
            </span>
            <span className="tabular-nums">{formatBRL(totals.subtotalCents)}</span>
          </p>
          {breakdown.missingQuantity > 0 && (
            <p className="text-xs font-semibold text-muted-foreground">
              Faltam {breakdown.missingQuantity}{" "}
              {breakdown.missingQuantity === 1 ? "unidade" : "unidades"} para o desconto por
              quantidade
              {config.discounts.qtyType === "percent"
                ? ` de ${trimPercent(config.discounts.qtyValue)}%`
                : ` de ${formatBRL(config.discounts.qtyValue)}`}
              .
            </p>
          )}
          {breakdown.qtyDiscountCents > 0 && (
            <p className="flex items-center justify-between gap-3">
              <span className="text-muted-foreground">Desconto por quantidade</span>
              <span className="tabular-nums">−{formatBRL(breakdown.qtyDiscountCents)}</span>
            </p>
          )}
          {breakdown.couponDiscountCents > 0 && effectiveCoupon && (
            <p className="flex items-center justify-between gap-3">
              <span className="text-muted-foreground">Cupom {effectiveCoupon.code}</span>
              <span className="tabular-nums">−{formatBRL(breakdown.couponDiscountCents)}</span>
            </p>
          )}
          {breakdown.pixDiscountCents > 0 && (
            <p className="flex items-center justify-between gap-3">
              <span className="text-muted-foreground">
                Desconto Pix ({trimPercent(config.discounts.pixPercent)}%)
              </span>
              <span className="tabular-nums">−{formatBRL(breakdown.pixDiscountCents)}</span>
            </p>
          )}
          {cashbackUsedCents > 0 && (
            <p className="flex items-center justify-between gap-3">
              <span className="text-muted-foreground">Cashback</span>
              <span className="tabular-nums">−{formatBRL(cashbackUsedCents)}</span>
            </p>
          )}
          {method === "entrega" && (
            <p className="flex items-center justify-between gap-3">
              <span className="text-muted-foreground">Entrega</span>
              <span className="tabular-nums">
                {totals.deliveryFeeCents === 0 ? "Grátis" : formatBRL(totals.deliveryFeeCents)}
              </span>
            </p>
          )}
          <p className="flex items-center justify-between gap-3 border-t border-border pt-2 text-base font-bold">
            <span>Total</span>
            <span className="tabular-nums">{formatBRL(displayTotalCents)}</span>
          </p>
        </div>

        {captchaSiteKey && (
          <div className="rounded-2xl border border-border p-3">
            <p className="mb-2 text-center text-xs font-semibold text-muted-foreground">
              Verificação de segurança
            </p>
            <Turnstile key={captchaKey} siteKey={captchaSiteKey} onToken={setCaptchaToken} />
          </div>
        )}

        <UIButton
          type="button"
          size="lg"
          fullWidth
          icon={CreditCard}
          disabled={checkout.isPending || cartItems.length === 0}
          onClick={() => checkout.mutate()}
        >
          {checkout.isPending
            ? "Abrindo pagamento..."
            : pixDiscountActive
              ? paymentChoice === "pix"
                ? `Pagar ${formatBRL(displayTotalCents)} no Pix`
                : `Pagar ${formatBRL(displayTotalCents)}`
              : `Pagar ${formatBRL(displayTotalCents)} com Pix ou cartão`}
        </UIButton>
        <button
          type="button"
          onClick={onClose}
          className="min-h-[44px] w-full rounded-full text-sm font-semibold text-muted-foreground transition-colors hover:text-foreground"
        >
          Agora não
        </button>
      </div>
    </Modal>
  );
}
