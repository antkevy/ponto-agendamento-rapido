import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Loader2, Pencil, Plus, Ticket, Trash2, XCircle } from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/app-shell";
import { EmptyState } from "@/components/empty-state";
import { Switch } from "@/components/ui/switch";
import { useMyProfessional } from "@/hooks/use-my-professional";
import { isMissingSchemaError, untypedFrom } from "@/lib/untyped-db";
import { formatBRL } from "@/lib/booking";
import { parsePriceBRL } from "@/lib/deposit";
import {
  couponValueLabel,
  isValidCouponCode,
  normalizeCouponCode,
  parseCoupon,
  trimPercent,
  type Coupon,
  type CouponScope,
  type DiscountType,
} from "@/lib/discounts";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/app/cupons")({
  head: () => ({
    meta: [
      { title: "Cupons — Agendaí" },
      {
        name: "description",
        content: "Crie cupons de desconto para a compra de produtos na sua página pública.",
      },
      { name: "robots", content: "noindex,nofollow" },
    ],
  }),
  component: Page,
});

const SCOPE_LABEL: Record<CouponScope, string> = {
  produtos: "Produtos",
  servicos: "Serviços",
  tudo: "Tudo",
};

type CouponForm = {
  id: string | null;
  code: string;
  type: DiscountType;
  valueText: string;
  startsAt: string;
  endsAt: string;
  usageLimitText: string;
  perClientLimitText: string;
  minSubtotalText: string;
  scope: CouponScope;
  isActive: boolean;
};

const EMPTY_FORM: CouponForm = {
  id: null,
  code: "",
  type: "percent",
  valueText: "",
  startsAt: "",
  endsAt: "",
  usageLimitText: "",
  perClientLimitText: "",
  minSubtotalText: "",
  scope: "produtos",
  isActive: true,
};

function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function formFromCoupon(coupon: Coupon): CouponForm {
  return {
    id: coupon.id,
    code: coupon.code,
    type: coupon.type,
    valueText:
      coupon.type === "percent"
        ? trimPercent(coupon.value)
        : (coupon.value / 100).toFixed(2).replace(".", ","),
    startsAt: toLocalInput(coupon.startsAt),
    endsAt: toLocalInput(coupon.endsAt),
    usageLimitText: coupon.usageLimit ? String(coupon.usageLimit) : "",
    perClientLimitText: coupon.perClientLimit ? String(coupon.perClientLimit) : "",
    minSubtotalText: coupon.minSubtotalCents
      ? (coupon.minSubtotalCents / 100).toFixed(2).replace(".", ",")
      : "",
    scope: coupon.scope,
    isActive: coupon.isActive,
  };
}

function couponStatus(coupon: Coupon, uses: number): string {
  const now = Date.now();
  if (!coupon.isActive) return "Inativo";
  if (coupon.startsAt && now < new Date(coupon.startsAt).getTime()) return "Agendado";
  if (coupon.endsAt && now > new Date(coupon.endsAt).getTime()) return "Vencido";
  if (coupon.usageLimit !== null && uses >= coupon.usageLimit) return "Esgotado";
  return "Ativo";
}

function formatDateTime(iso: string | null): string | null {
  if (!iso) return null;
  return new Date(iso).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function Page() {
  const { data: pro, isLoading: loadingProfessional } = useMyProfessional();
  const qc = useQueryClient();
  const [form, setForm] = useState<CouponForm | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ["cupons", pro?.id],
    enabled: !!pro?.id,
    retry: false,
    queryFn: async () => {
      const { data, error } = await untypedFrom<Record<string, unknown>[]>("cupons")
        .select("*")
        .eq("professional_id", pro!.id)
        .order("created_at", { ascending: false })
        .limit(200);
      if (error) {
        if (isMissingSchemaError(error)) {
          return {
            missing: true as const,
            coupons: [] as Coupon[],
            uses: new Map<string, number>(),
          };
        }
        throw new Error("Não foi possível consultar os cupons. Tente novamente.");
      }
      const coupons = (data ?? [])
        .map((row) => parseCoupon(row))
        .filter((coupon): coupon is Coupon => coupon !== null);
      const uses = new Map<string, number>();
      if (coupons.length > 0) {
        const result = await untypedFrom<Array<{ coupon_id: string }>>("cupom_usos")
          .select("coupon_id")
          .eq("professional_id", pro!.id)
          .limit(5000);
        for (const row of result.data ?? []) {
          uses.set(row.coupon_id, (uses.get(row.coupon_id) ?? 0) + 1);
        }
      }
      return { missing: false as const, coupons, uses };
    },
  });

  const invalidate = () => void qc.invalidateQueries({ queryKey: ["cupons"] });

  const save = useMutation({
    mutationFn: async () => {
      if (!pro?.id || !form) return;
      const code = normalizeCouponCode(form.code);
      if (!isValidCouponCode(code)) {
        throw new Error("Código inválido: use letras, números, hífen ou underline (2 a 40).");
      }
      let value: number;
      if (form.type === "percent") {
        const clean = form.valueText.trim().replace(",", ".");
        if (!/^\d{1,3}(\.\d{1,2})?$/.test(clean)) {
          throw new Error("Informe o desconto em %, por exemplo 10 ou 7,5.");
        }
        value = Number(clean);
        if (value <= 0 || value > 100) throw new Error("O percentual precisa ser de 1 a 100%.");
      } else {
        const parsed = parsePriceBRL(form.valueText);
        if (parsed === null || parsed <= 0) {
          throw new Error("Informe o desconto em reais, por exemplo 15,00.");
        }
        value = parsed;
      }
      const parseLimit = (text: string, label: string): number | null => {
        if (!text.trim()) return null;
        if (!/^\d{1,7}$/.test(text.trim()) || Number(text) <= 0) {
          throw new Error(`${label} precisa ser um número inteiro maior que zero, ou vazio.`);
        }
        return Number(text);
      };
      const startsAt = form.startsAt ? new Date(form.startsAt) : null;
      const endsAt = form.endsAt ? new Date(form.endsAt) : null;
      if (startsAt && Number.isNaN(startsAt.getTime())) throw new Error("Data de início inválida.");
      if (endsAt && Number.isNaN(endsAt.getTime())) throw new Error("Data de fim inválida.");
      if (startsAt && endsAt && endsAt <= startsAt) {
        throw new Error("O fim precisa ser depois do início.");
      }
      const minSubtotal = form.minSubtotalText.trim() ? parsePriceBRL(form.minSubtotalText) : 0;
      if (minSubtotal === null) {
        throw new Error("Informe o valor mínimo em reais, por exemplo 50,00, ou deixe vazio.");
      }
      const row = {
        professional_id: pro.id,
        code,
        discount_type: form.type,
        discount_value: value,
        starts_at: startsAt?.toISOString() ?? null,
        ends_at: endsAt?.toISOString() ?? null,
        usage_limit: parseLimit(form.usageLimitText, "O limite total"),
        per_client_limit: parseLimit(form.perClientLimitText, "O limite por cliente"),
        min_subtotal_cents: minSubtotal,
        scope: form.scope,
        is_active: form.isActive,
      };
      const result = form.id
        ? await untypedFrom("cupons").update(row).eq("id", form.id)
        : await untypedFrom("cupons").insert(row);
      if (result.error) {
        if (/duplicate|23505|unique/i.test(result.error.message ?? "")) {
          throw new Error(`Já existe um cupom com o código ${code}.`);
        }
        throw new Error("Não foi possível salvar o cupom. Tente novamente.");
      }
    },
    onSuccess: () => {
      toast.success(form?.id ? "Cupom atualizado." : "Cupom criado.");
      setForm(null);
      invalidate();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const toggleActive = useMutation({
    mutationFn: async (coupon: Coupon) => {
      const { error } = await untypedFrom("cupons")
        .update({ is_active: !coupon.isActive })
        .eq("id", coupon.id);
      if (error) throw new Error("Não foi possível atualizar o cupom.");
    },
    onSuccess: invalidate,
    onError: (e: Error) => toast.error(e.message),
  });

  const remove = useMutation({
    mutationFn: async (coupon: Coupon) => {
      const { error } = await untypedFrom("cupons").delete().eq("id", coupon.id);
      if (error) throw new Error("Não foi possível excluir o cupom.");
    },
    onSuccess: () => {
      toast.success("Cupom excluído.");
      setConfirmDeleteId(null);
      invalidate();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const coupons = query.data?.coupons ?? [];
  const uses = query.data?.uses ?? new Map<string, number>();

  return (
    <AppShell
      title="Cupons"
      description="Códigos de desconto para a compra de produtos na sua página pública."
    >
      <div className="min-w-0 space-y-3 sm:space-y-4">
        {loadingProfessional || (pro && query.isPending) ? (
          <div role="status" aria-label="Carregando cupons" className="space-y-3">
            <div className="skeleton h-11 w-full !rounded-full sm:w-96" aria-hidden />
            <div className="skeleton h-44 !rounded-3xl" aria-hidden />
          </div>
        ) : !pro ? (
          <EmptyState
            icon={Ticket}
            title="Cadastre seu estabelecimento"
            description="Depois do cadastro, os cupons aparecem aqui."
          />
        ) : query.data?.missing ? (
          <EmptyState
            icon={Ticket}
            title="Cupons ainda não instalados"
            description="A migração de descontos e cupons ainda não foi aplicada no banco. Assim que for, você cria cupons aqui."
          />
        ) : query.isError ? (
          <EmptyState
            icon={XCircle}
            title="Não foi possível carregar"
            description="Tente novamente em instantes."
          />
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-muted-foreground">
                {coupons.length === 0
                  ? "Nenhum cupom ainda."
                  : `${coupons.length} ${coupons.length === 1 ? "cupom" : "cupons"}`}
              </p>
              {!form && (
                <button
                  type="button"
                  onClick={() => setForm({ ...EMPTY_FORM })}
                  className="btn-brand inline-flex min-h-[48px] items-center gap-2 rounded-full px-5 text-sm font-bold"
                >
                  <Plus className="h-4 w-4" /> Novo cupom
                </button>
              )}
            </div>

            {form && (
              <form
                className="card-elevated space-y-4 p-5 sm:p-6"
                onSubmit={(e) => {
                  e.preventDefault();
                  save.mutate();
                }}
              >
                <p className="font-bold">{form.id ? "Editar cupom" : "Novo cupom"}</p>
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="block">
                    <span className="mb-1.5 block text-sm font-semibold">Código</span>
                    <input
                      value={form.code}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          code: e.target.value.toUpperCase().replace(/\s/g, ""),
                        })
                      }
                      placeholder="BEMVINDO10"
                      autoCapitalize="characters"
                      autoComplete="off"
                      maxLength={40}
                      className="ui-field-input uppercase"
                    />
                    <span className="mt-1 block text-xs text-muted-foreground">
                      O cliente digita no carrinho; maiúsculas e minúsculas tanto faz.
                    </span>
                  </label>
                  <div className="grid grid-cols-[auto_1fr] items-end gap-3">
                    <div>
                      <span className="mb-1.5 block text-sm font-semibold">Tipo</span>
                      <div className="grid grid-cols-2 gap-1 rounded-full border border-border p-1">
                        {(
                          [
                            { id: "percent", label: "%" },
                            { id: "fixed", label: "R$" },
                          ] as const
                        ).map((option) => (
                          <button
                            key={option.id}
                            type="button"
                            aria-pressed={form.type === option.id}
                            onClick={() =>
                              setForm({
                                ...form,
                                type: option.id,
                                valueText: "",
                              })
                            }
                            className={cn(
                              "min-h-[40px] min-w-[52px] rounded-full px-3 text-sm font-semibold",
                              form.type === option.id
                                ? "bg-foreground text-background"
                                : "text-muted-foreground",
                            )}
                          >
                            {option.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <label className="block">
                      <span className="mb-1.5 block text-sm font-semibold">
                        {form.type === "percent" ? "Desconto (%)" : "Desconto (R$)"}
                      </span>
                      <input
                        value={form.valueText}
                        onChange={(e) => setForm({ ...form, valueText: e.target.value })}
                        inputMode="decimal"
                        placeholder={form.type === "percent" ? "10" : "15,00"}
                        className="ui-field-input"
                      />
                    </label>
                  </div>
                  <label className="block">
                    <span className="mb-1.5 block text-sm font-semibold">Começa em (opcional)</span>
                    <input
                      type="datetime-local"
                      value={form.startsAt}
                      onChange={(e) => setForm({ ...form, startsAt: e.target.value })}
                      className="ui-field-input"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1.5 block text-sm font-semibold">
                      Termina em (opcional)
                    </span>
                    <input
                      type="datetime-local"
                      value={form.endsAt}
                      onChange={(e) => setForm({ ...form, endsAt: e.target.value })}
                      className="ui-field-input"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1.5 block text-sm font-semibold">
                      Limite total de usos (opcional)
                    </span>
                    <input
                      value={form.usageLimitText}
                      onChange={(e) => setForm({ ...form, usageLimitText: e.target.value })}
                      inputMode="numeric"
                      placeholder="Sem limite"
                      className="ui-field-input"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1.5 block text-sm font-semibold">
                      Limite por cliente (opcional)
                    </span>
                    <input
                      value={form.perClientLimitText}
                      onChange={(e) => setForm({ ...form, perClientLimitText: e.target.value })}
                      inputMode="numeric"
                      placeholder="Sem limite"
                      className="ui-field-input"
                    />
                    <span className="mt-1 block text-xs text-muted-foreground">
                      Conferido pelo WhatsApp ou e-mail do pedido.
                    </span>
                  </label>
                  <label className="block">
                    <span className="mb-1.5 block text-sm font-semibold">
                      Valor mínimo do pedido (R$, opcional)
                    </span>
                    <input
                      value={form.minSubtotalText}
                      onChange={(e) => setForm({ ...form, minSubtotalText: e.target.value })}
                      inputMode="decimal"
                      placeholder="Sem mínimo"
                      className="ui-field-input"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1.5 block text-sm font-semibold">Vale para</span>
                    <select
                      value={form.scope}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          scope: e.target.value as CouponScope,
                        })
                      }
                      className="ui-field-input"
                    >
                      <option value="produtos">Produtos</option>
                      <option value="servicos">Serviços</option>
                      <option value="tudo">Tudo</option>
                    </select>
                    <span className="mt-1 block text-xs text-muted-foreground">
                      Hoje o cupom é aplicado na compra de produtos; “Serviços” fica guardado para o
                      agendamento e não vale no carrinho de produtos.
                    </span>
                  </label>
                </div>
                <div className="flex items-center justify-between gap-3 rounded-2xl border border-border p-4">
                  <p className="text-sm font-semibold">Cupom ativo</p>
                  <Switch
                    checked={form.isActive}
                    onCheckedChange={(checked: boolean) => setForm({ ...form, isActive: checked })}
                    aria-label="Cupom ativo"
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="submit"
                    disabled={save.isPending}
                    className="btn-brand inline-flex min-h-[48px] items-center gap-2 rounded-full px-6 text-sm font-bold disabled:opacity-60"
                  >
                    {save.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                    {form.id ? "Salvar cupom" : "Criar cupom"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setForm(null)}
                    className="min-h-[48px] rounded-full border border-border px-6 text-sm font-semibold text-foreground"
                  >
                    Cancelar
                  </button>
                </div>
              </form>
            )}

            {coupons.length === 0 && !form ? (
              <EmptyState
                icon={Ticket}
                title="Nenhum cupom aqui"
                description="Crie um código como BEMVINDO10 e compartilhe com seus clientes. Ele entra no carrinho de produtos, depois do desconto por quantidade e antes do desconto Pix."
              />
            ) : (
              <div className="grid gap-3 lg:grid-cols-2">
                {coupons.map((coupon) => {
                  const used = uses.get(coupon.id) ?? 0;
                  const status = couponStatus(coupon, used);
                  const validity = [
                    coupon.startsAt ? `de ${formatDateTime(coupon.startsAt)}` : null,
                    coupon.endsAt ? `até ${formatDateTime(coupon.endsAt)}` : null,
                  ]
                    .filter(Boolean)
                    .join(" ");
                  return (
                    <article key={coupon.id} className="card-elevated min-w-0 space-y-3 p-4 sm:p-5">
                      <div className="flex min-w-0 items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h3 className="truncate font-bold tracking-wide text-foreground">
                            {coupon.code}
                          </h3>
                          <p className="text-sm text-muted-foreground">
                            {coupon.type === "percent"
                              ? couponValueLabel(coupon)
                              : `${formatBRL(coupon.value)} OFF`}{" "}
                            · {SCOPE_LABEL[coupon.scope]}
                          </p>
                        </div>
                        <span
                          className={cn(
                            "inline-flex min-h-[28px] shrink-0 items-center rounded-full px-2.5 text-xs font-bold",
                            status === "Ativo"
                              ? "bg-foreground text-background"
                              : "border border-border text-muted-foreground",
                          )}
                        >
                          {status}
                        </span>
                      </div>
                      <ul className="space-y-1 text-sm text-muted-foreground">
                        <li>
                          Usos pagos: <strong className="text-foreground">{used}</strong>
                          {coupon.usageLimit !== null ? ` de ${coupon.usageLimit}` : ""}
                          {coupon.perClientLimit !== null
                            ? ` · até ${coupon.perClientLimit} por cliente`
                            : ""}
                        </li>
                        {coupon.minSubtotalCents > 0 && (
                          <li>Pedido mínimo de {formatBRL(coupon.minSubtotalCents)} em produtos</li>
                        )}
                        {validity && <li>Validade: {validity}</li>}
                      </ul>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setForm(formFromCoupon(coupon));
                            setConfirmDeleteId(null);
                          }}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-border px-4 text-sm font-semibold text-foreground"
                        >
                          <Pencil className="h-4 w-4" /> Editar
                        </button>
                        <span className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-border px-3 text-sm font-semibold">
                          Ativo
                          <Switch
                            checked={coupon.isActive}
                            disabled={toggleActive.isPending}
                            onCheckedChange={() => toggleActive.mutate(coupon)}
                            aria-label={`Ativar ou desativar cupom ${coupon.code}`}
                          />
                        </span>
                        {confirmDeleteId === coupon.id ? (
                          <>
                            <button
                              type="button"
                              disabled={remove.isPending}
                              onClick={() => remove.mutate(coupon)}
                              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-destructive px-4 text-sm font-bold text-destructive-foreground disabled:opacity-60"
                            >
                              <Trash2 className="h-4 w-4" /> Excluir mesmo
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="min-h-[44px] rounded-full px-3 text-sm font-semibold text-muted-foreground"
                            >
                              Voltar
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(coupon.id)}
                            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-3 text-sm font-semibold text-muted-foreground"
                          >
                            <Trash2 className="h-4 w-4" /> Excluir
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>
    </AppShell>
  );
}
