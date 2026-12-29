import { createFileRoute } from "@tanstack/react-router";
import { SheetSelect } from "@/components/sheet-select";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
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
import { formatPriceOnBlur, maskPercentInput, maskPriceInput } from "@/lib/money-input";

export const Route = createFileRoute("/app/cupons")({
  head: () => ({
    meta: [
      { title: "Cupons — Zodyn" },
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
  if (coupon.endsAt && now > new Date(coupon.endsAt).getTime()) return "Expirado";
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
  const formRef = useRef<HTMLFormElement>(null);
  const codeInputRef = useRef<HTMLInputElement>(null);
  /* Abrir o formulário (criar/editar) rola até ele e foca o código:
     no mobile o botão fica no fim da lista e o form nasce no topo,
     fora da tela. */
  function openForm(next: CouponForm) {
    setForm(next);
    requestAnimationFrame(() => {
      formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      codeInputRef.current?.focus({ preventScroll: true });
    });
  }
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
        ? await untypedFrom("cupons").update(row).eq("id", form.id).select("id")
        : await untypedFrom("cupons").insert(row).select("id");
      if (result.error) {
        if (/duplicate|23505|unique/i.test(result.error.message ?? "")) {
          throw new Error(`Já existe um cupom com o código ${code}.`);
        }
        throw new Error("Não foi possível salvar o cupom. Tente novamente.");
      }
      if (!Array.isArray(result.data) || result.data.length !== 1) {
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
      const result = await untypedFrom("cupons")
        .update({ is_active: !coupon.isActive })
        .eq("id", coupon.id)
        .select("id");
      if (result.error || !Array.isArray(result.data) || result.data.length !== 1) {
        throw new Error("Não foi possível atualizar o cupom.");
      }
    },
    // Otimista seguro: selo Ativo/Inativo na hora, rollback + toast no erro.
    onMutate: async (coupon: Coupon) => {
      await qc.cancelQueries({ queryKey: ["cupons", pro?.id] });
      const previous = qc.getQueryData(["cupons", pro?.id]);
      qc.setQueryData(["cupons", pro?.id], (old: typeof query.data) =>
        old
          ? {
              ...old,
              coupons: old.coupons.map((x) =>
                x.id === coupon.id ? { ...x, isActive: !coupon.isActive } : x,
              ),
            }
          : old,
      );
      return { previous };
    },
    onError: (e: Error, _coupon, context) => {
      if (context?.previous) qc.setQueryData(["cupons", pro?.id], context.previous);
      toast.error(e.message);
    },
    onSettled: invalidate,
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
    <AppShell title="Cupons" description="Desconto para trazer cliente de volta">
      <div className="min-w-0 space-y-3 pb-[calc(6.5rem+env(safe-area-inset-bottom))] lg:pb-0 sm:space-y-4">
        {loadingProfessional || (pro && query.isPending) ? (
          <div role="status" aria-label="Carregando cupons" className="space-y-3">
            <div
              className="skeleton h-11 w-full !rounded-full lg:w-[calc(50%-0.375rem)]"
              aria-hidden
            />
            <div className="skeleton h-44 !rounded-[18px]" aria-hidden />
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
            {!form && (
              <button
                type="button"
                onClick={() => openForm({ ...EMPTY_FORM })}
                className="btn-brand sticky top-[76px] z-20 lg:top-2 flex shadow-[var(--shadow-card)] min-h-[52px] w-full items-center justify-center gap-2 panel-btn px-5 text-base font-bold lg:w-[calc(50%-0.375rem)]"
              >
                <Plus className="h-5 w-5" /> Criar cupom
              </button>
            )}
            {form && (
              <form
                ref={formRef}
                className="card-elevated scroll-mt-24 space-y-4 p-5 sm:p-6"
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
                      ref={codeInputRef}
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
                                ? "bg-medal text-medal-foreground"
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
                        onChange={(e) =>
                          setForm({
                            ...form,
                            valueText:
                              form.type === "percent"
                                ? maskPercentInput(e.target.value)
                                : maskPriceInput(e.target.value),
                          })
                        }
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
                      onChange={(e) =>
                        setForm({ ...form, minSubtotalText: maskPriceInput(e.target.value) })
                      }
                      onBlur={(e) =>
                        setForm({ ...form, minSubtotalText: formatPriceOnBlur(e.target.value) })
                      }
                      inputMode="decimal"
                      placeholder="Sem mínimo"
                      className="ui-field-input"
                    />
                  </label>
                  <div className="block">
                    <span className="mb-1.5 block text-sm font-semibold">Vale para</span>
                    <SheetSelect
                      title="Vale para"
                      value={form.scope}
                      onChange={(v) => setForm({ ...form, scope: v as CouponScope })}
                      options={[
                        { value: "produtos", label: "Produtos" },
                        { value: "servicos", label: "Serviços" },
                        { value: "tudo", label: "Tudo" },
                      ]}
                    />
                    <span className="mt-1 block text-xs text-muted-foreground">
                      Hoje o cupom é aplicado na compra de produtos; “Serviços” fica guardado para o
                      agendamento e não vale no carrinho de produtos.
                    </span>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-3 rounded-2xl border border-border p-4">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">Cupom ativo</p>
                    {form.endsAt && new Date(form.endsAt).getTime() < Date.now() && (
                      <p className="mt-0.5 text-xs font-semibold text-muted-foreground">
                        Validade vencida: ajuste “Termina em” para o cupom voltar a valer.
                      </p>
                    )}
                  </div>
                  <Switch
                    checked={
                      form.isActive &&
                      !(form.endsAt && new Date(form.endsAt).getTime() < Date.now())
                    }
                    disabled={!!form.endsAt && new Date(form.endsAt).getTime() < Date.now()}
                    onCheckedChange={(checked: boolean) => setForm({ ...form, isActive: checked })}
                    aria-label="Cupom ativo"
                    className="shrink-0 disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-0"
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="submit"
                    disabled={save.isPending}
                    className="btn-brand inline-flex min-h-[48px] items-center gap-2 panel-btn px-6 text-sm font-bold disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-0"
                  >
                    {save.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                    {form.id ? "Salvar cupom" : "Criar cupom"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setForm(null)}
                    className="min-h-[48px] panel-btn border border-border px-6 text-sm font-semibold text-foreground"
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
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                {coupons.map((coupon) => {
                  const used = uses.get(coupon.id) ?? 0;
                  const status = couponStatus(coupon, used);
                  const validity = [
                    coupon.startsAt ? `de ${formatDateTime(coupon.startsAt)}` : null,
                    coupon.endsAt ? `até ${formatDateTime(coupon.endsAt)}` : null,
                  ]
                    .filter(Boolean)
                    .join(" ");
                  const active = status === "Ativo";
                  const usesLabel =
                    used === 0
                      ? "ainda não usado"
                      : `usado ${used}${coupon.usageLimit !== null ? ` de ${coupon.usageLimit}` : ""} ${used === 1 ? "vez" : "vezes"}`;
                  const extras = [
                    coupon.perClientLimit !== null
                      ? `Até ${coupon.perClientLimit} por cliente`
                      : null,
                    coupon.minSubtotalCents > 0
                      ? `Pedido mínimo de ${formatBRL(coupon.minSubtotalCents)} em produtos`
                      : null,
                    validity ? `Validade: ${validity}` : null,
                  ].filter(Boolean) as string[];
                  return (
                    <article
                      key={coupon.id}
                      className={cn(
                        "flex h-full min-w-0 flex-col gap-3 rounded-3xl border border-dashed bg-card p-4 text-card-foreground shadow-[var(--shadow-card)] sm:p-5",
                        active ? "border-medal/60" : "border-border saturate-50",
                      )}
                    >
                      <div className="flex min-w-0 items-start gap-3">
                        <span
                          className={cn(
                            "grid h-11 w-11 shrink-0 place-items-center rounded-2xl",
                            active ? "bg-medal/10 text-primary" : "bg-muted text-muted-foreground",
                          )}
                        >
                          <Ticket aria-hidden className="h-5 w-5" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <h3
                            className={cn(
                              "line-clamp-2 break-all font-bold tracking-wide",
                              active ? "text-foreground" : "text-muted-foreground",
                            )}
                          >
                            {coupon.code}
                          </h3>
                          <p className="break-words text-sm text-muted-foreground">
                            {coupon.type === "percent"
                              ? couponValueLabel(coupon)
                              : `${formatBRL(coupon.value)} OFF`}{" "}
                            · {SCOPE_LABEL[coupon.scope]} · {usesLabel}
                          </p>
                        </div>
                        <span
                          className={cn(
                            "inline-flex min-h-[28px] shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-bold",
                            active
                              ? "bg-success/15 text-success"
                              : status === "Agendado"
                                ? "bg-warning/20 text-warning"
                                : "bg-muted text-muted-foreground",
                          )}
                        >
                          {active && (
                            <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-success" />
                          )}
                          {status}
                        </span>
                      </div>
                      {extras.length > 0 && (
                        <ul className="space-y-1 text-sm text-muted-foreground">
                          {extras.map((line) => (
                            <li key={line}>{line}</li>
                          ))}
                        </ul>
                      )}
                      <div className="mt-auto flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            openForm(formFromCoupon(coupon));
                            setConfirmDeleteId(null);
                          }}
                          className="inline-flex min-h-[44px] items-center gap-1.5 panel-btn border border-border px-4 text-sm font-semibold text-foreground"
                        >
                          <Pencil className="h-4 w-4" /> Editar
                        </button>
                        <span
                          className={cn(
                            "inline-flex min-h-[44px] items-center gap-2 panel-btn border border-border px-3",
                            (status === "Expirado" || status === "Esgotado") &&
                              "bg-muted text-muted-foreground",
                          )}
                        >
                          <Switch
                            checked={active || status === "Agendado"}
                            disabled={
                              toggleActive.isPending ||
                              status === "Expirado" ||
                              status === "Esgotado"
                            }
                            onCheckedChange={() => toggleActive.mutate(coupon)}
                            aria-label={
                              status === "Expirado"
                                ? `Cupom ${coupon.code} expirado. Edite a validade para reativar`
                                : status === "Esgotado"
                                  ? `Cupom ${coupon.code} esgotado. Edite o limite para reativar`
                                  : `Ativar ou desativar cupom ${coupon.code}`
                            }
                            className="shrink-0 disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-0"
                          />
                          {(status === "Expirado" || status === "Esgotado") && (
                            <span className="text-xs font-semibold">{status}</span>
                          )}
                        </span>
                        {confirmDeleteId === coupon.id ? (
                          <>
                            <button
                              type="button"
                              disabled={remove.isPending}
                              onClick={() => remove.mutate(coupon)}
                              className="inline-flex min-h-[44px] items-center gap-1.5 panel-btn bg-destructive px-4 text-sm font-bold text-destructive-foreground disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-0"
                            >
                              <Trash2 className="h-4 w-4" /> Excluir mesmo
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="min-h-[44px] panel-btn px-3 text-sm font-semibold text-muted-foreground"
                            >
                              Voltar
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(coupon.id)}
                            className="inline-flex min-h-[44px] items-center gap-1.5 panel-btn px-3 text-sm font-semibold text-muted-foreground"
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
