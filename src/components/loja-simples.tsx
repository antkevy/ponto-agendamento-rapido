import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  BellRing,
  Check,
  ChevronRight,
  Clock,
  Coins,
  CreditCard,
  ExternalLink,
  Eye,
  Loader2,
  ShieldCheck,
  ShoppingBag,
  Tag,
  Users,
  type LucideIcon,
} from "lucide-react";
import { db } from "@/lib/db-tables";
import { untypedFrom } from "@/lib/untyped-db";
import { formatBRL } from "@/lib/booking";
import { parseDepositConfig, depositRuleLabel } from "@/lib/deposit";
import { parseCashbackConfig } from "@/lib/cashback";
import { pushGate } from "@/lib/push";
import { getStripeConnectStatus, startStripeOnboarding } from "@/lib/stripe-api";
import { useMyProfessional } from "@/hooks/use-my-professional";
import { useSaasStatus } from "@/hooks/use-saas-status";
import { Switch } from "@/components/ui/switch";

/*
 * Painel simples (conceito aprovado): "Configurar minha loja",
 * "Para resolver" e Pagamentos em linguagem simples. Nada aqui é
 * decorativo: cada item lê o estado real (horários, serviços, equipe,
 * Connect, produtos/estoque, lembrete push) e cada interruptor grava
 * na mesma coluna que as telas detalhadas usam. Onde não existe
 * liga/desliga real (receber Pix/cartão depende da conta Stripe),
 * o botão leva à configuração real em vez de fingir salvamento.
 */

type ProRow = Record<string, unknown> & {
  id: string;
  business_name?: string | null;
  slug?: string | null;
};

export type LojaItem = {
  key: string;
  title: string;
  desc: string;
  done: boolean;
  icon: LucideIcon;
  to: string;
  search?: Record<string, string>;
  action: string;
};

async function countRows(table: string, proId: string, activeOnly = false) {
  let q = untypedFrom<Array<{ id: string }>>(table)
    .select("id")
    .eq("professional_id", proId)
    .limit(1000);
  if (activeOnly) q = q.eq("is_active", true);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return data?.length ?? 0;
}

export function useLojaChecklist() {
  const { data: pro } = useMyProfessional();
  const { data: saas } = useSaasStatus();
  const proId = pro?.id;

  const counts = useQuery({
    queryKey: ["loja-checklist", proId],
    enabled: !!proId,
    staleTime: 60_000,
    retry: false,
    queryFn: async () => {
      const [horarios, servicos, equipe, produtosRes] = await Promise.all([
        countRows(db.horarios, proId!),
        countRows(db.servicos, proId!, true),
        countRows(db.funcionarios, proId!, true),
        untypedFrom<
          Array<{ id: string; is_active: boolean | null; stock_quantity?: number | null }>
        >("produtos")
          .select("id,is_active,stock_quantity")
          .eq("professional_id", proId!),
      ]);
      let produtos = produtosRes.data ?? [];
      if (produtosRes.error) {
        const fallback = await untypedFrom<
          Array<{ id: string; is_active: boolean | null; stock_quantity?: number | null }>
        >("produtos")
          .select("id,is_active")
          .eq("professional_id", proId!);
        produtos = fallback.data ?? [];
      }
      const produtosAtivos = produtos.filter((p) => p.is_active !== false);
      return {
        horarios,
        servicos,
        equipe,
        produtosAtivos: produtosAtivos.length,
        produtosSemEstoque: produtosAtivos.filter((p) => p.stock_quantity === 0).length,
      };
    },
  });

  const connect = useQuery({
    queryKey: ["stripe-connect-status"],
    queryFn: getStripeConnectStatus,
    enabled: !!proId,
    staleTime: 60_000,
    retry: false,
  });

  const row = (pro ?? {}) as unknown as ProRow;
  const pushEnabled = row.push_reminders_enabled !== false;
  const gate = saas
    ? pushGate({
        planSlug: saas.subscription.planSlug,
        subscription: {
          status: saas.subscription.status,
          trial_ends_at: saas.subscription.trialEndsAt,
          current_period_end: saas.subscription.currentPeriodEnd,
          cancel_at: saas.subscription.cancelAt,
        },
        ownerEnabled: pushEnabled,
      })
    : null;
  const lembretePronto = !!gate?.allowed && pushEnabled;
  const c = counts.data;

  const items: LojaItem[] = [
    {
      key: "horarios",
      title: "Horários de funcionamento",
      desc: "Defina quando sua loja atende.",
      done: (c?.horarios ?? 0) > 0,
      icon: Clock,
      to: "/app/disponibilidade",
      action: "Configurar",
    },
    {
      key: "servicos",
      title: "Serviços e preços",
      desc: "Cadastre o que você oferece e quanto custa.",
      done: (c?.servicos ?? 0) > 0,
      icon: Tag,
      to: "/app/servicos",
      action: "Configurar",
    },
    {
      key: "equipe",
      title: "Equipe",
      desc: "Adicione quem atende seus clientes.",
      done: (c?.equipe ?? 0) > 0,
      icon: Users,
      to: "/app/equipe",
      action: "Configurar",
    },
    {
      key: "pagamentos",
      title: "Receber pagamentos Pix e cartão",
      desc: connect.data?.chargesEnabled
        ? "Sua conta está ativa para receber."
        : "Receba na hora, direto na sua conta.",
      done: !!connect.data?.chargesEnabled,
      icon: CreditCard,
      to: "/app/configuracoes",
      search: { tab: "pagamentos" },
      action: "Ativar",
    },
    {
      key: "produtos",
      title: "Produtos para vender",
      desc:
        (c?.produtosSemEstoque ?? 0) > 0
          ? `${c!.produtosSemEstoque} produto(s) sem estoque.`
          : "Venda produtos junto com o agendamento.",
      done: (c?.produtosAtivos ?? 0) > 0 && (c?.produtosSemEstoque ?? 0) === 0,
      icon: ShoppingBag,
      to: "/app/servicos",
      search: { tab: "produtos" },
      action: (c?.produtosAtivos ?? 0) > 0 ? "Revisar" : "Adicionar",
    },
    {
      key: "lembrete",
      title: "Lembrete automático pro cliente",
      desc:
        gate && !gate.allowed && gate.reason === "essencial"
          ? "Notificação no celular, recurso do plano Profissional."
          : "Confirmação e lembrete por notificação no celular, 1h antes.",
      done: lembretePronto,
      icon: BellRing,
      to: "/app/configuracoes",
      search: { tab: gate && !gate.allowed && gate.reason === "essencial" ? "plano" : "mensagens" },
      action: gate && !gate.allowed && gate.reason === "essencial" ? "Ver plano" : "Ativar",
    },
  ];

  return {
    pro,
    items,
    doneCount: items.filter((i) => i.done).length,
    loading: counts.isLoading || connect.isLoading,
    produtosSemEstoque: c?.produtosSemEstoque ?? 0,
    pushEnabled,
    pushGate: gate,
  };
}

function ItemIcon({ icon: Icon, done }: { icon: LucideIcon; done: boolean }) {
  return (
    <span
      aria-hidden
      className={`grid h-11 w-11 shrink-0 place-items-center rounded-full ${
        done ? "bg-medal/10 text-medal" : "bg-muted text-muted-foreground"
      }`}
    >
      <Icon className="h-5 w-5" strokeWidth={2} />
    </span>
  );
}

/** Checklist "Configurar minha loja" (mobile e desktop). */
export function LojaChecklist() {
  const { pro, items, doneCount, loading, pushEnabled, pushGate: gate } = useLojaChecklist();
  const qc = useQueryClient();
  const [savingPush, setSavingPush] = useState(false);
  const total = items.length;
  const percent = Math.round((doneCount / total) * 100);
  const slug = (pro as unknown as ProRow | null)?.slug;

  async function togglePush(next: boolean) {
    if (!pro?.id) return;
    setSavingPush(true);
    try {
      const { error } = await untypedFrom("profissionais")
        .update({ push_reminders_enabled: next })
        .eq("id", pro.id);
      if (error) throw error;
      await qc.invalidateQueries({ queryKey: ["my-professional"] });
      toast.success(next ? "Lembretes ativados." : "Lembretes desativados.");
    } catch {
      toast.error("Não foi possível salvar. Tente de novo em instantes.");
    } finally {
      setSavingPush(false);
    }
  }

  return (
    <section aria-label="Configurar minha loja" className="min-w-0">
      <h2 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
        Configurar minha loja
      </h2>
      <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
        {doneCount === total
          ? "Tudo pronto para receber agendamentos."
          : `Faltam só ${total - doneCount} passo(s) para deixar sua loja completa.`}
      </p>

      <div className="mt-5 flex items-baseline justify-between gap-3">
        <p className="text-base font-semibold">
          <span className="text-medal">
            {doneCount} de {total}
          </span>{" "}
          prontos
        </p>
        <p className="text-sm font-medium tabular-nums text-muted-foreground">{percent}%</p>
      </div>
      <div
        role="progressbar"
        aria-label="Progresso da configuração da loja"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="mt-2 h-2.5 overflow-hidden rounded-full bg-muted"
      >
        <div
          aria-hidden
          className="h-full rounded-full bg-medal transition-[width] duration-300"
          style={{ width: `${percent}%` }}
        />
      </div>

      <ul className="mt-5 space-y-3">
        {items.map((item) => {
          const isLembreteSwitch =
            item.key === "lembrete" &&
            gate &&
            gate.reason !== "essencial" &&
            gate.reason !== "inativo";
          return (
            <li
              key={item.key}
              className={`flex min-w-0 items-center gap-3 rounded-3xl border p-4 shadow-[var(--shadow-card)] sm:gap-4 sm:p-5 ${
                item.done ? "border-border bg-card" : "border-medal/30 bg-card"
              }`}
            >
              <ItemIcon icon={item.icon} done={item.done} />
              <div className="min-w-0 flex-1">
                <p className="font-semibold leading-snug text-foreground">{item.title}</p>
                <p className="mt-0.5 text-sm leading-snug text-muted-foreground">{item.desc}</p>
              </div>
              {isLembreteSwitch ? (
                <span className="inline-flex shrink-0 items-center gap-2">
                  {savingPush && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
                  <Switch
                    checked={pushEnabled}
                    disabled={savingPush || loading}
                    onCheckedChange={(v: boolean) => void togglePush(v)}
                    aria-label="Lembrete automático pro cliente"
                    className="h-7 w-12 data-[state=checked]:bg-medal [&>span]:h-6 [&>span]:w-6 [&>span]:data-[state=checked]:translate-x-5"
                  />
                </span>
              ) : item.done ? (
                <Link
                  to={item.to as never}
                  search={item.search as never}
                  aria-label={`${item.title}: pronto. Abrir`}
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-medal text-medal-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Check className="h-5 w-5" strokeWidth={2.5} />
                </Link>
              ) : (
                <Link
                  to={item.to as never}
                  search={item.search as never}
                  className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-full bg-medal px-4 text-sm font-semibold text-medal-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-5"
                >
                  {item.action}
                </Link>
              )}
            </li>
          );
        })}
      </ul>

      {slug && (
        <a
          href={`/p/${slug}`}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-5 flex min-h-[56px] w-full items-center justify-center gap-2 rounded-full bg-medal px-6 text-base font-semibold text-medal-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Ver minha página <ChevronRight className="h-5 w-5" />
        </a>
      )}
    </section>
  );
}

/** Coluna/alerta "Para resolver": só pendência real detectada. */
export function ParaResolver() {
  const { items, loading, produtosSemEstoque } = useLojaChecklist();
  const pendencias = items.filter((i) => !i.done);
  const estoqueAlerta =
    produtosSemEstoque > 0
      ? {
          key: "estoque",
          title: `Falta preencher: estoque de ${produtosSemEstoque} produto(s)`,
          desc: "Produto sem estoque aparece como esgotado na sua página.",
          to: "/app/servicos",
          search: { tab: "produtos" } as Record<string, string> | undefined,
        }
      : null;
  const total = pendencias.length + (estoqueAlerta ? 1 : 0);

  return (
    <section aria-label="Para resolver" className="stat-card min-w-0 rounded-3xl p-4 sm:p-5">
      <div className="flex items-center gap-2">
        <h2 className="text-base font-semibold tracking-tight text-foreground">Para resolver</h2>
        {total > 0 && (
          <span className="inline-flex min-h-[22px] min-w-[22px] items-center justify-center rounded-full bg-medal px-1.5 text-[11px] font-bold tabular-nums text-medal-foreground">
            {total}
          </span>
        )}
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        Tarefas rápidas para deixar seu dia tranquilo.
      </p>
      {loading ? (
        <div className="mt-4 space-y-3" role="status" aria-label="Verificando pendências">
          <div className="skeleton h-16 !rounded-2xl" />
          <div className="skeleton h-16 !rounded-2xl" />
        </div>
      ) : total === 0 ? (
        <p className="mt-4 inline-flex items-center gap-2 rounded-2xl bg-success/10 px-3 py-2.5 text-sm font-medium text-success">
          <Check className="h-4 w-4" /> Tudo certo por aqui.
        </p>
      ) : (
        <ul className="mt-4 space-y-3">
          {estoqueAlerta && (
            <li className="rounded-2xl border border-border p-3.5">
              <p className="flex items-start gap-2 font-semibold leading-snug">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
                {estoqueAlerta.title}
              </p>
              <p className="mt-1 text-sm leading-snug text-muted-foreground">
                {estoqueAlerta.desc}
              </p>
              <Link
                to={estoqueAlerta.to as never}
                search={estoqueAlerta.search as never}
                className="mt-3 inline-flex min-h-[44px] items-center justify-center rounded-full border border-medal px-5 text-sm font-semibold text-medal transition-colors hover:bg-medal/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Resolver
              </Link>
            </li>
          )}
          {pendencias.map((item) => (
            <li key={item.key} className="rounded-2xl border border-border p-3.5">
              <p className="font-semibold leading-snug">{item.title}</p>
              <p className="mt-1 text-sm leading-snug text-muted-foreground">{item.desc}</p>
              <Link
                to={item.to as never}
                search={item.search as never}
                className="mt-3 inline-flex min-h-[44px] items-center justify-center gap-1 rounded-full bg-medal px-5 text-sm font-semibold text-medal-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {item.action} <ChevronRight className="h-4 w-4" />
              </Link>
            </li>
          ))}
        </ul>
      )}
      <Link
        to="/app/configuracoes"
        search={{ tab: "loja" } as never}
        className="mt-4 inline-flex min-h-[44px] items-center gap-1 text-sm font-semibold text-medal hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        Configurar minha loja <ChevronRight className="h-4 w-4" />
      </Link>
    </section>
  );
}

function SimpleSwitch({
  checked,
  disabled,
  onChange,
  label,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  return (
    <Switch
      checked={checked}
      disabled={disabled}
      onCheckedChange={onChange}
      aria-label={label}
      className="h-8 w-[52px] shrink-0 data-[state=checked]:bg-medal [&>span]:h-7 [&>span]:w-7 [&>span]:data-[state=checked]:translate-x-5"
    />
  );
}

/**
 * Pagamentos em linguagem simples, com salvamento automático nos
 * toggles reais (sinal/prepay e cashback). Pix/cartão depende da
 * conta Stripe: o botão abre o onboarding/painel real.
 */
export function PagamentosSimples() {
  const { data: pro } = useMyProfessional();
  const qc = useQueryClient();
  const [saving, setSaving] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState(false);
  const row = (pro ?? {}) as unknown as ProRow;
  const deposit = parseDepositConfig(row);
  const cashback = parseCashbackConfig(row);

  const connect = useQuery({
    queryKey: ["stripe-connect-status"],
    queryFn: getStripeConnectStatus,
    staleTime: 60_000,
    retry: false,
  });
  const onboarding = useMutation({
    mutationFn: () => startStripeOnboarding({ entity_type: "individual" }),
    onSuccess: ({ url }) => {
      window.location.href = url;
    },
    onError: (error: Error) => toast.error(error.message),
  });
  const pixAtivo = !!connect.data?.chargesEnabled;

  async function saveField(key: string, patch: Record<string, unknown>, okMsg: string) {
    if (!pro?.id) return false;
    setSaving(key);
    try {
      const { error } = await untypedFrom("profissionais").update(patch).eq("id", pro.id);
      if (error) throw error;
      await qc.invalidateQueries({ queryKey: ["my-professional"] });
      await qc.invalidateQueries({ queryKey: ["public-store-config"] });
      setSavedAt(true);
      toast.success(okMsg);
      return true;
    } catch {
      toast.error("Não foi possível salvar. Tente de novo em instantes.");
      return false;
    } finally {
      setSaving(null);
    }
  }

  return (
    <section aria-label="Pagamentos" className="min-w-0">
      <h2 className="text-2xl font-bold tracking-tight text-foreground">Pagamentos</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Escolha como seus clientes pagam pelos agendamentos.
      </p>

      <div className="mt-5 space-y-3">
        <div
          className={`rounded-3xl border p-4 shadow-[var(--shadow-card)] sm:p-5 ${
            pixAtivo ? "border-medal/40 bg-card" : "border-border bg-card"
          }`}
        >
          <div className="flex min-w-0 items-start gap-3 sm:gap-4">
            <ItemIcon icon={CreditCard} done={pixAtivo} />
            <div className="min-w-0 flex-1">
              <p className="font-semibold leading-snug">Aceitar Pix e cartão</p>
              <p className="mt-0.5 text-sm leading-snug text-muted-foreground">
                {connect.isLoading
                  ? "Consultando sua conta…"
                  : pixAtivo
                    ? "Seus clientes já podem pagar com Pix ou cartão de crédito."
                    : connect.data?.connected
                      ? "Falta concluir o cadastro para começar a receber."
                      : "Seus clientes podem pagar com Pix ou cartão de crédito."}
              </p>
              <p className="mt-2 flex flex-wrap gap-1.5">
                <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-semibold">Pix</span>
                <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-semibold">
                  Cartão de crédito
                </span>
                {pixAtivo && (
                  <span className="rounded-full bg-success/10 px-2.5 py-1 text-xs font-semibold text-success">
                    Ativo
                  </span>
                )}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onboarding.mutate()}
              disabled={onboarding.isPending || connect.isLoading}
              className={`inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-full px-4 text-sm font-semibold transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 ${
                pixAtivo ? "border border-border text-foreground" : "bg-medal text-medal-foreground"
              }`}
            >
              {onboarding.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ExternalLink className="h-4 w-4" />
              )}
              {pixAtivo ? "Conta Stripe" : connect.data?.connected ? "Continuar" : "Ativar"}
            </button>
          </div>
        </div>

        <div className="rounded-3xl border border-border bg-card p-4 shadow-[var(--shadow-card)] sm:p-5">
          <div className="flex min-w-0 items-start gap-3 sm:gap-4">
            <ItemIcon icon={ShieldCheck} done={deposit.enabled} />
            <div className="min-w-0 flex-1">
              <p className="font-semibold leading-snug">Cliente paga antes para confirmar</p>
              <p className="mt-0.5 text-sm leading-snug text-muted-foreground">
                {deposit.enabled
                  ? `Sinal de ${depositRuleLabel(deposit)} no momento da reserva. Ajuste o valor nos detalhes abaixo.`
                  : "Exige um sinal no momento da reserva para confirmar o horário."}
              </p>
            </div>
            <span className="inline-flex shrink-0 items-center gap-2">
              {saving === "deposit" && (
                <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
              )}
              <SimpleSwitch
                label="Cliente paga antes para confirmar"
                checked={deposit.enabled}
                disabled={saving !== null || !pro}
                onChange={(v) =>
                  void saveField(
                    "deposit",
                    { deposit_enabled: v },
                    v ? "Pagamento antecipado ativado." : "Pagamento antecipado desativado.",
                  )
                }
              />
            </span>
          </div>
        </div>

        <div className="rounded-3xl border border-border bg-card p-4 shadow-[var(--shadow-card)] sm:p-5">
          <div className="flex min-w-0 items-start gap-3 sm:gap-4">
            <ItemIcon icon={Coins} done={cashback.enabled} />
            <div className="min-w-0 flex-1">
              <p className="font-semibold leading-snug">Cashback para clientes</p>
              <p className="mt-0.5 text-sm leading-snug text-muted-foreground">
                {cashback.enabled && cashback.percent > 0
                  ? `Devolve ${String(cashback.percent).replace(".", ",")}% para o cliente usar em próximos agendamentos.`
                  : "Devolva parte do valor para o cliente usar em próximos agendamentos."}
              </p>
            </div>
            <span className="inline-flex shrink-0 items-center gap-2">
              {saving === "cashback" && (
                <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
              )}
              <SimpleSwitch
                label="Cashback para clientes"
                checked={cashback.enabled}
                disabled={saving !== null || !pro}
                onChange={(v) => {
                  if (v && cashback.percent <= 0) {
                    toast.error("Informe o percentual de cashback nos detalhes abaixo primeiro.");
                    document
                      .getElementById("config-cashback")
                      ?.scrollIntoView({ behavior: "smooth", block: "start" });
                    return;
                  }
                  void saveField(
                    "cashback",
                    { cashback_enabled: v },
                    v ? "Cashback ativado." : "Cashback desativado.",
                  );
                }}
              />
            </span>
          </div>
        </div>
      </div>

      <p className="mt-4 flex items-center gap-2 text-sm text-muted-foreground" aria-live="polite">
        <Check className="h-4 w-4 shrink-0 text-success" />
        {savedAt
          ? "Alterações salvas automaticamente."
          : "Os interruptores salvam automaticamente."}
      </p>
    </section>
  );
}

/** Prévia fiel da página pública (dados reais), ao lado no desktop. */
export function PublicPagePreview() {
  const { data: pro } = useMyProfessional();
  const row = (pro ?? {}) as unknown as ProRow;
  const slug = row.slug ?? "";
  const name = row.business_name || "Sua loja";
  const { data: services } = useQuery({
    queryKey: ["loja-preview-servicos", pro?.id],
    enabled: !!pro?.id,
    staleTime: 60_000,
    retry: false,
    queryFn: async () => {
      const { data, error } = await untypedFrom<
        Array<{ id: string; name: string; price_cents: number; duration_minutes?: number | null }>
      >("servicos")
        .select("id,name,price_cents,duration_minutes")
        .eq("professional_id", pro!.id)
        .eq("is_active", true)
        .order("name")
        .limit(3);
      if (error) return [];
      return data ?? [];
    },
  });

  return (
    <aside aria-label="Pré-visualização da página pública" className="min-w-0">
      <div className="rounded-3xl bg-muted/60 p-4 sm:p-5">
        <p className="inline-flex items-center gap-2 font-semibold">
          <Eye className="h-4 w-4 text-muted-foreground" /> Pré-visualização
        </p>
        <p className="mt-0.5 text-xs text-muted-foreground">Página pública</p>
        <div className="mt-4 overflow-hidden rounded-3xl border border-border bg-card shadow-[var(--shadow-card)]">
          <div className="flex items-center gap-3 border-b border-border p-4">
            <span
              aria-hidden
              className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-medal text-sm font-bold text-medal-foreground"
            >
              {name.trim().slice(0, 2).toUpperCase()}
            </span>
            <div className="min-w-0">
              <p className="truncate font-bold leading-tight">{name}</p>
              <p className="truncate text-xs text-muted-foreground">
                zodyn.lovable.app/p/{slug || "sua-loja"}
              </p>
            </div>
          </div>
          <div className="space-y-3 p-4">
            <p className="text-sm font-semibold">Serviços</p>
            {(services ?? []).length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Seus serviços ativos aparecem aqui para o cliente agendar.
              </p>
            ) : (
              <ul className="space-y-2.5">
                {services!.map((s) => (
                  <li key={s.id} className="flex min-w-0 items-baseline justify-between gap-3">
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">{s.name}</span>
                      {s.duration_minutes ? (
                        <span className="text-xs text-muted-foreground">
                          {s.duration_minutes} min
                        </span>
                      ) : null}
                    </span>
                    <span className="shrink-0 text-sm font-semibold tabular-nums">
                      {formatBRL(s.price_cents)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {slug ? (
              <a
                href={`/p/${slug}`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-h-[48px] w-full items-center justify-center rounded-full bg-medal px-5 font-semibold text-medal-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Agendar
              </a>
            ) : (
              <p className="rounded-full bg-muted px-5 py-3 text-center text-sm font-semibold text-muted-foreground">
                Agendar
              </p>
            )}
          </div>
        </div>
      </div>
    </aside>
  );
}
