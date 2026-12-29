import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  AlertTriangle,
  Bike,
  CheckCircle2,
  Clock,
  MapPin,
  MessageCircle,
  ShoppingBag,
  Store,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/app-shell";
import { EmptyState } from "@/components/empty-state";
import { useMyProfessional } from "@/hooks/use-my-professional";
import { assertRowsAffected, isMissingSchemaError, untypedFrom } from "@/lib/untyped-db";
import { formatBRL } from "@/lib/booking";
import {
  nextOrderStatuses,
  ORDER_STATUS_LABEL,
  type FulfillmentMethod,
  type OrderStatus,
} from "@/lib/product-orders";
import { cn } from "@/lib/utils";
import { whatsappDigitsBR } from "@/lib/phone";

export const Route = createFileRoute("/app/pedidos")({
  head: () => ({
    meta: [
      { title: "Pedidos de produtos — Zodyn" },
      {
        name: "description",
        content:
          "Acompanhe os pedidos de produtos da sua página pública: pagamento, entrega ou retirada.",
      },
      { name: "robots", content: "noindex,nofollow" },
    ],
  }),
  component: Page,
});

type Pedido = {
  id: string;
  client_name: string;
  client_phone: string;
  client_email: string | null;
  method: FulfillmentMethod;
  address_street: string | null;
  address_number: string | null;
  address_neighborhood: string | null;
  address_complement: string | null;
  address_reference: string | null;
  address_city: string | null;
  address_state: string | null;
  subtotal_cents: number;
  delivery_fee_cents: number;
  total_cents: number;
  payment_status: string;
  status: OrderStatus;
  created_at: string;
  /** Pago mas sem estoque para baixar: repor ou reembolsar. */
  stock_attention?: boolean;
  /** Snapshot dos descontos (migração de descontos/cupons). */
  qty_discount_cents?: number;
  coupon_code?: string | null;
  coupon_discount_cents?: number;
  pix_discount_cents?: number;
  discount_total_cents?: number;
  payment_choice?: string | null;
  /** Pago além do limite do cupom: honrar ou reembolsar. */
  coupon_attention?: boolean;
};

type PedidoItem = {
  id: string;
  pedido_id: string;
  name: string;
  price_cents: number;
  quantity: number;
};

const PAYMENT_LABEL: Record<string, string> = {
  pending: "Aguardando pagamento",
  paid: "Pago",
  failed: "Pagamento falhou",
  expired: "Pagamento expirado",
  refunded: "Reembolsado",
};

/*
 * Um chip só por pedido: o estado que importa agora. Entregue/retirado e
 * Pago em verde, Aguardando pagamento em âmbar, cancelado/falha em cinza.
 * O método (retirar/entrega) vai em chip próprio só enquanto faz sentido.
 */
function orderChip(pedido: Pedido): { label: string; cls: string; check: boolean } {
  if (pedido.status === "entregue" || pedido.status === "retirado")
    return {
      label: ORDER_STATUS_LABEL[pedido.status],
      cls: "bg-success/15 text-success",
      check: true,
    };
  if (pedido.status === "cancelado")
    return { label: "Cancelado", cls: "bg-muted text-muted-foreground", check: false };
  if (pedido.payment_status === "pending")
    return { label: "Aguardando pagamento", cls: "bg-warning/20 text-warning", check: false };
  if (pedido.payment_status !== "paid")
    return {
      label: PAYMENT_LABEL[pedido.payment_status] ?? pedido.payment_status,
      cls: "bg-muted text-muted-foreground",
      check: false,
    };
  if (pedido.status !== "novo")
    return {
      label: ORDER_STATUS_LABEL[pedido.status],
      cls: "bg-medal/10 text-primary",
      check: false,
    };
  return { label: "Pago no Pix", cls: "bg-success/15 text-success", check: true };
}

const FILTERS = [
  { id: "ativos", label: "Em aberto" },
  { id: "todos", label: "Todos" },
  { id: "concluidos", label: "Concluídos" },
] as const;

function whatsappUrl(phone: string, text: string): string {
  const full = whatsappDigitsBR(phone);
  return `https://wa.me/${full}?text=${encodeURIComponent(text)}`;
}

function addressLine(pedido: Pedido): string {
  return [
    [pedido.address_street, pedido.address_number].filter(Boolean).join(", "),
    pedido.address_neighborhood,
    pedido.address_complement,
    pedido.address_reference ? `Ref.: ${pedido.address_reference}` : null,
    [pedido.address_city, pedido.address_state].filter(Boolean).join("/"),
  ]
    .filter(Boolean)
    .join(" · ");
}

function Page() {
  const { data: pro, isLoading: loadingProfessional } = useMyProfessional();
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["id"]>("ativos");
  /* Paginação por limite crescente: busca 1 a mais que o limite para
     saber se há próxima página sem inventar total. */
  const [limit, setLimit] = useState(100);
  const qc = useQueryClient();

  const query = useQuery({
    queryKey: ["pedidos", pro?.id, limit],
    enabled: !!pro?.id,
    queryFn: async () => {
      const baseCols =
        "id,client_name,client_phone,client_email,method,address_street,address_number,address_neighborhood,address_complement,address_reference,address_city,address_state,subtotal_cents,delivery_fee_cents,total_cents,payment_status,status,created_at";
      const discountCols =
        "qty_discount_cents,coupon_code,coupon_discount_cents,pix_discount_cents,discount_total_cents,payment_choice,coupon_attention";
      let result = await untypedFrom<Pedido[]>("pedidos")
        .select(`${baseCols},stock_attention,${discountCols}`)
        .eq("professional_id", pro!.id)
        .order("created_at", { ascending: false })
        .limit(limit + 1);
      if (result.error && isMissingSchemaError(result.error)) {
        // Migração de descontos ainda não aplicada.
        result = await untypedFrom<Pedido[]>("pedidos")
          .select(`${baseCols},stock_attention`)
          .eq("professional_id", pro!.id)
          .order("created_at", { ascending: false })
          .limit(limit + 1);
      }
      if (result.error && isMissingSchemaError(result.error)) {
        // Migração de estoque ainda não aplicada.
        result = await untypedFrom<Pedido[]>("pedidos")
          .select(baseCols)
          .eq("professional_id", pro!.id)
          .order("created_at", { ascending: false })
          .limit(limit + 1);
      }
      const { data, error } = result;
      if (error) {
        if (isMissingSchemaError(error))
          return {
            missing: true as const,
            pedidos: [] as Pedido[],
            itens: [] as PedidoItem[],
            hasMore: false,
          };
        throw new Error("Não foi possível consultar os pedidos. Tente novamente.");
      }
      const pedidos = data ?? [];
      let itens: PedidoItem[] = [];
      if (pedidos.length > 0) {
        const result = await untypedFrom<PedidoItem[]>("pedido_itens")
          .select("id,pedido_id,name,price_cents,quantity")
          .in(
            "pedido_id",
            pedidos.map((p) => p.id),
          )
          .limit(Math.max(1000, pedidos.length * 20));
        if (!result.error) itens = result.data ?? [];
      }
      return {
        missing: false as const,
        pedidos: pedidos.slice(0, limit),
        itens,
        hasMore: pedidos.length > limit,
      };
    },
    retry: false,
  });

  const advance = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: OrderStatus }) => {
      try {
        assertRowsAffected(
          await untypedFrom("pedidos")
            .update({ status })
            .eq("id", id)
            .eq("professional_id", pro!.id)
            .select("id"),
        );
      } catch {
        throw new Error("Não foi possível atualizar o pedido.");
      }
    },
    onSuccess: () => {
      toast.success("Pedido atualizado.");
      void qc.invalidateQueries({ queryKey: ["pedidos"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const pedidos = (query.data?.pedidos ?? []).filter((pedido) => {
    const done = ["entregue", "retirado", "cancelado"].includes(pedido.status);
    if (filter === "ativos") return !done;
    if (filter === "concluidos") return done;
    return true;
  });
  const newPaid = (query.data?.pedidos ?? []).filter(
    (p) => p.status === "novo" && p.payment_status === "paid",
  ).length;

  return (
    <AppShell title="Pedidos" description="Produtos que seus clientes compraram">
      <div className="min-w-0 space-y-3 pb-[calc(6.5rem+env(safe-area-inset-bottom))] lg:pb-0 sm:space-y-4">
        {loadingProfessional || (pro && query.isPending) ? (
          <div role="status" aria-label="Carregando pedidos" className="space-y-3">
            <div className="skeleton h-11 w-full !rounded-full sm:w-96" aria-hidden />
            <div className="skeleton h-36 !rounded-[18px]" aria-hidden />
            <div className="skeleton h-36 !rounded-[18px]" aria-hidden />
          </div>
        ) : !pro ? (
          <EmptyState
            icon={ShoppingBag}
            title="Cadastre seu estabelecimento"
            description="Depois do cadastro, os pedidos de produtos aparecem aqui."
          />
        ) : query.data?.missing ? (
          <EmptyState
            icon={ShoppingBag}
            title="Pedidos ainda não instalados"
            description="A migração de pedidos de produto ainda não foi aplicada no banco. Assim que for, os pedidos aparecem aqui."
          />
        ) : query.isError ? (
          <EmptyState
            icon={XCircle}
            title="Não foi possível carregar"
            description="Tente novamente em instantes."
          />
        ) : (
          <>
            <div className="flex w-full max-w-full items-center gap-0.5 rounded-full border border-border bg-card p-1 shadow-[var(--shadow-card)] sm:w-fit sm:gap-1">
              {FILTERS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  data-selected={filter === option.id}
                  onClick={() => setFilter(option.id)}
                  className="inline-flex min-h-[44px] min-w-0 flex-1 items-center justify-center gap-1.5 panel-btn px-2 text-sm font-semibold text-muted-foreground transition-colors hover:text-foreground sm:flex-none sm:px-4 data-[selected=true]:bg-medal data-[selected=true]:text-medal-foreground"
                >
                  <span className="whitespace-nowrap">{option.label}</span>
                  {option.id === "ativos" && newPaid > 0 && (
                    <span
                      aria-label={`${newPaid} novo${newPaid > 1 ? "s" : ""} pago${newPaid > 1 ? "s" : ""}`}
                      className="inline-flex min-h-[20px] min-w-[20px] shrink-0 items-center justify-center rounded-full bg-success/15 px-1 text-[11px] font-bold tabular-nums text-success"
                    >
                      {newPaid}
                    </span>
                  )}
                </button>
              ))}
            </div>

            {pedidos.length === 0 ? (
              <EmptyState
                icon={ShoppingBag}
                title="Nenhum pedido aqui"
                description="Ative a venda de produtos em Configurações > Pagamentos para receber pedidos na página pública."
              />
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {pedidos.map((pedido) => {
                  const itens = (query.data?.itens ?? []).filter(
                    (item) => item.pedido_id === pedido.id,
                  );
                  const paid = pedido.payment_status === "paid";
                  const next = paid ? nextOrderStatuses(pedido.status, pedido.method) : [];
                  const chip = orderChip(pedido);
                  const done = ["entregue", "retirado", "cancelado"].includes(pedido.status);
                  const summary =
                    itens.length === 0
                      ? pedido.client_name
                      : itens.length === 1
                        ? `${itens[0].quantity > 1 ? `${itens[0].quantity}× ` : ""}${itens[0].name}`
                        : `${itens[0].name} +${itens.length - 1} ${itens.length - 1 === 1 ? "item" : "itens"}`;
                  const hasDetail =
                    itens.length > 1 ||
                    (pedido.qty_discount_cents ?? 0) > 0 ||
                    (pedido.coupon_discount_cents ?? 0) > 0 ||
                    (pedido.pix_discount_cents ?? 0) > 0 ||
                    pedido.delivery_fee_cents > 0;
                  return (
                    <article key={pedido.id} className="card-elevated min-w-0 space-y-3 p-4 sm:p-5">
                      <div className="flex min-w-0 items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h3
                            className="line-clamp-2 break-words font-bold text-foreground"
                            title={summary}
                          >
                            {summary}
                          </h3>
                          <p className="mt-0.5 break-words text-xs leading-snug text-muted-foreground">
                            {pedido.client_name} ·{" "}
                            {new Date(pedido.created_at).toLocaleString("pt-BR", {
                              day: "2-digit",
                              month: "2-digit",
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </p>
                        </div>
                        <span className="shrink-0 whitespace-nowrap text-base font-bold tabular-nums text-foreground">
                          {formatBRL(pedido.total_cents)}
                        </span>
                      </div>

                      <div className="flex flex-wrap gap-1.5 text-xs font-semibold">
                        <span
                          className={cn(
                            "inline-flex min-h-[28px] items-center gap-1 rounded-full px-2.5",
                            chip.cls,
                          )}
                        >
                          {chip.check ? (
                            <CheckCircle2 className="h-3.5 w-3.5" />
                          ) : (
                            <Clock className="h-3.5 w-3.5" />
                          )}
                          {chip.label}
                        </span>
                        {!done && (
                          <span className="inline-flex min-h-[28px] items-center gap-1 rounded-full border border-border px-2.5 text-foreground">
                            {pedido.method === "entrega" ? (
                              <Bike className="h-3.5 w-3.5" />
                            ) : (
                              <Store className="h-3.5 w-3.5" />
                            )}
                            {pedido.method === "entrega" ? "Entrega" : "Retirar na loja"}
                          </span>
                        )}
                        {pedido.coupon_attention && (
                          <span className="inline-flex min-h-[28px] items-center gap-1 rounded-full bg-destructive px-2.5 text-destructive-foreground">
                            <AlertTriangle className="h-3.5 w-3.5" />
                            Cupom além do limite — honrar ou reembolsar
                          </span>
                        )}
                        {pedido.stock_attention && (
                          <span className="inline-flex min-h-[28px] items-center gap-1 rounded-full bg-destructive px-2.5 text-destructive-foreground">
                            <AlertTriangle className="h-3.5 w-3.5" />
                            Pago sem estoque — repor ou reembolsar
                          </span>
                        )}
                      </div>

                      {hasDetail && (
                        <ul className="space-y-1 text-sm">
                          {itens.map((item) => (
                            <li key={item.id} className="flex items-baseline justify-between gap-3">
                              <span className="min-w-0 flex-1 break-words text-foreground">
                                {item.quantity}× {item.name}
                              </span>
                              <span className="shrink-0 tabular-nums text-muted-foreground">
                                {formatBRL(item.price_cents * item.quantity)}
                              </span>
                            </li>
                          ))}
                          {(pedido.qty_discount_cents ?? 0) > 0 && (
                            <li className="flex items-baseline justify-between gap-3">
                              <span className="text-muted-foreground">Desconto por quantidade</span>
                              <span className="tabular-nums text-muted-foreground">
                                −{formatBRL(pedido.qty_discount_cents ?? 0)}
                              </span>
                            </li>
                          )}
                          {(pedido.coupon_discount_cents ?? 0) > 0 && (
                            <li className="flex items-baseline justify-between gap-3">
                              <span className="text-muted-foreground">
                                Cupom {pedido.coupon_code ?? ""}
                              </span>
                              <span className="tabular-nums text-muted-foreground">
                                −{formatBRL(pedido.coupon_discount_cents ?? 0)}
                              </span>
                            </li>
                          )}
                          {(pedido.pix_discount_cents ?? 0) > 0 && (
                            <li className="flex items-baseline justify-between gap-3">
                              <span className="text-muted-foreground">Desconto Pix</span>
                              <span className="tabular-nums text-muted-foreground">
                                −{formatBRL(pedido.pix_discount_cents ?? 0)}
                              </span>
                            </li>
                          )}
                          {pedido.delivery_fee_cents > 0 && (
                            <li className="flex items-baseline justify-between gap-3">
                              <span className="text-muted-foreground">Entrega</span>
                              <span className="tabular-nums text-muted-foreground">
                                {formatBRL(pedido.delivery_fee_cents)}
                              </span>
                            </li>
                          )}
                        </ul>
                      )}

                      {pedido.method === "entrega" && addressLine(pedido) && (
                        <p className="inline-flex items-start gap-1.5 text-xs leading-relaxed text-muted-foreground">
                          <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                          {addressLine(pedido)}
                        </p>
                      )}

                      <div className="flex flex-wrap gap-2">
                        <a
                          href={whatsappUrl(
                            pedido.client_phone,
                            `Olá, ${pedido.client_name}! Sobre seu pedido de produtos: `,
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex min-h-[44px] items-center gap-1.5 panel-btn border border-border px-4 text-sm font-semibold text-foreground"
                        >
                          <MessageCircle className="h-4 w-4" /> WhatsApp
                        </a>
                        {next.map((status) => (
                          <button
                            key={status}
                            type="button"
                            disabled={advance.isPending}
                            onClick={() => advance.mutate({ id: pedido.id, status })}
                            className={cn(
                              "inline-flex min-h-[44px] items-center panel-btn px-4 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-0",
                              status === "cancelado"
                                ? "border border-border text-muted-foreground"
                                : "bg-medal text-medal-foreground",
                            )}
                          >
                            {status === "cancelado"
                              ? "Cancelar pedido"
                              : ORDER_STATUS_LABEL[status]}
                          </button>
                        ))}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
            {query.data?.hasMore && (
              <button
                type="button"
                disabled={query.isFetching}
                onClick={() => setLimit((current) => current + 100)}
                className="btn-brand flex min-h-[52px] w-full items-center justify-center panel-btn px-5 text-base font-bold disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-0"
              >
                {query.isFetching
                  ? "Carregando..."
                  : `Carregar mais pedidos (${query.data.pedidos.length} carregados)`}
              </button>
            )}
          </>
        )}
      </div>
    </AppShell>
  );
}
