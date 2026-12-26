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
  FileClock,
  ExternalLink,
  Eye,
  Loader2,
  Share2,
  ShieldCheck,
  Store,
  ShoppingBag,
  Tag,
  Users,
  type LucideIcon,
} from "lucide-react";
import { db } from "@/lib/db-tables";
import { untypedFrom } from "@/lib/untyped-db";
import { formatBRL } from "@/lib/booking";
import { parseDepositConfig } from "@/lib/deposit";
import { parseProductSaleConfig } from "@/lib/product-orders";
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
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);
      const tomorrowEnd = new Date(tomorrow);
      tomorrowEnd.setDate(tomorrowEnd.getDate() + 1);
      const [horariosRes, servicos, equipe, produtosRes, amanhaRes] = await Promise.all([
        untypedFrom<Array<{ weekday: number; end_time: string | null }>>(db.horarios)
          .select("weekday,end_time")
          .eq("professional_id", proId!),
        countRows(db.servicos, proId!, true),
        countRows(db.funcionarios, proId!, true),
        untypedFrom<
          Array<{ id: string; is_active: boolean | null; stock_quantity?: number | null }>
        >("produtos")
          .select("id,is_active,stock_quantity")
          .eq("professional_id", proId!),
        untypedFrom<Array<{ id: string }>>(db.agendamentos)
          .select("id")
          .eq("professional_id", proId!)
          .eq("status", "confirmed")
          .gte("starts_at", tomorrow.toISOString())
          .lt("starts_at", tomorrowEnd.toISOString())
          .limit(99),
      ]);
      const horariosRows = horariosRes.data ?? [];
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
        horarios: horariosRows.length,
        sabadoIncompleto: !horariosRows.some((h) => h.weekday === 6 && h.end_time),
        amanha: amanhaRes.data?.length ?? 0,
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
  const productSalesEnabled = parseProductSaleConfig(row).enabled;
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
        : "Receba na hora, sem maquininha.",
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
      done:
        productSalesEnabled && (c?.produtosAtivos ?? 0) > 0 && (c?.produtosSemEstoque ?? 0) === 0,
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
          : "Envie aviso no celular do cliente antes do horário.",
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
    sabadoIncompleto: c?.sabadoIncompleto ?? false,
    amanha: c?.amanha ?? 0,
    productSalesEnabled,
    pushEnabled,
    pushGate: gate,
  };
}

function ItemIcon({
  icon: Icon,
  square = false,
}: {
  icon: LucideIcon;
  done?: boolean;
  square?: boolean;
}) {
  return (
    <span
      aria-hidden
      className={`grid h-12 w-12 shrink-0 place-items-center bg-medal/10 text-medal ${
        square ? "rounded-2xl" : "rounded-full"
      }`}
    >
      <Icon className="h-[22px] w-[22px]" strokeWidth={2} />
    </span>
  );
}

/** Checklist "Configurar minha loja" (mobile e desktop). */
export function LojaChecklist() {
  const {
    pro,
    items,
    doneCount,
    loading,
    pushEnabled,
    productSalesEnabled,
    pushGate: gate,
  } = useLojaChecklist();
  const qc = useQueryClient();
  const [savingPush, setSavingPush] = useState(false);
  const [savingProducts, setSavingProducts] = useState(false);
  const firstPending = items.find((i) => !i.done)?.key;
  const total = items.length;
  const percent = Math.round((doneCount / total) * 100);
  const slug = (pro as unknown as ProRow | null)?.slug;

  async function toggleProducts(next: boolean) {
    if (!pro?.id) return;
    setSavingProducts(true);
    try {
      const { error } = await untypedFrom("profissionais")
        .update({ product_sales_enabled: next })
        .eq("id", pro.id);
      if (error) throw error;
      await qc.invalidateQueries({ queryKey: ["my-professional"] });
      await qc.invalidateQueries({ queryKey: ["public-store-config"] });
      toast.success(next ? "Venda de produtos ativada." : "Venda de produtos desativada.");
    } catch {
      toast.error("Não foi possível salvar. Tente de novo em instantes.");
    } finally {
      setSavingProducts(false);
    }
  }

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
      <h2 className="text-[34px] font-bold leading-[1.12] tracking-tight text-foreground lg:text-[38px]">
        Configurar minha loja
      </h2>
      <p className="mt-2 max-w-xl text-[15px] leading-relaxed text-muted-foreground">
        {doneCount === total
          ? "Tudo pronto para receber agendamentos."
          : `Faltam só ${total - doneCount} ${total - doneCount === 1 ? "passo" : "passos"} para começar a receber agendamentos.`}
      </p>

      <div className="mt-7 flex items-baseline justify-between gap-3">
        <p className="text-lg font-semibold">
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
        className="mt-2.5 h-2.5 overflow-hidden rounded-full bg-medal/15"
      >
        <div
          aria-hidden
          className="h-full rounded-full bg-medal transition-[width] duration-300"
          style={{ width: `${percent}%` }}
        />
      </div>

      <ul className="mt-6 space-y-3.5">
        {items.map((item) => {
          const isLembreteSwitch =
            item.key === "lembrete" &&
            gate &&
            gate.reason !== "essencial" &&
            gate.reason !== "inativo";
          return (
            <li
              key={item.key}
              className={`flex min-w-0 items-center gap-3.5 rounded-[18px] border p-4 shadow-[var(--shadow-card)] sm:gap-4 sm:p-5 ${
                !item.done && item.key === firstPending
                  ? "border-medal/50 bg-medal/[0.06]"
                  : "border-border bg-card"
              }`}
            >
              <ItemIcon icon={item.icon} done={item.done} />
              <div className="min-w-0 flex-1">
                <p className="text-[16px] font-semibold leading-snug text-foreground">
                  {item.title}
                </p>
                <p className="mt-0.5 text-sm leading-snug text-muted-foreground">{item.desc}</p>
              </div>
              {item.key === "produtos" ? (
                <span className="inline-flex shrink-0 items-center gap-2">
                  {savingProducts && (
                    <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                  )}
                  <Switch
                    checked={productSalesEnabled}
                    disabled={savingProducts || loading}
                    onCheckedChange={(v: boolean) => void toggleProducts(v)}
                    aria-label="Produtos para vender"
                    className="h-9 w-16 data-[state=checked]:bg-medal [&>span]:h-8 [&>span]:w-8 [&>span]:data-[state=checked]:translate-x-7"
                  />
                </span>
              ) : isLembreteSwitch ? (
                <span className="inline-flex shrink-0 items-center gap-2">
                  {savingPush && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
                  <Switch
                    checked={pushEnabled}
                    disabled={savingPush || loading}
                    onCheckedChange={(v: boolean) => void togglePush(v)}
                    aria-label="Lembrete automático pro cliente"
                    className="h-9 w-16 data-[state=checked]:bg-medal [&>span]:h-8 [&>span]:w-8 [&>span]:data-[state=checked]:translate-x-7"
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
                  className="panel-btn inline-flex min-h-[48px] shrink-0 items-center justify-center bg-medal px-5 text-[15px] font-semibold text-medal-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-6"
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
          className="panel-btn mt-6 flex min-h-[60px] w-full items-center justify-center gap-2 bg-medal px-6 text-[17px] font-semibold text-medal-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Ver minha página <ChevronRight className="h-5 w-5" />
        </a>
      )}
      <p className="mt-5 text-center text-sm text-muted-foreground">
        Precisa de ajuda?{" "}
        <Link
          to="/app/configuracoes"
          search={{ tab: "loja" } as never}
          className="font-semibold text-medal underline underline-offset-2"
        >
          Veja o que falta configurar
        </Link>
      </p>
    </section>
  );
}

/** Coluna/alerta "Para resolver": só pendência real detectada. */
export function ParaResolver() {
  const { items, loading, produtosSemEstoque, sabadoIncompleto, amanha } = useLojaChecklist();
  type Task = {
    key: string;
    title: string;
    desc: string;
    to: string;
    search?: Record<string, string>;
    action: string;
    icon: LucideIcon;
    tone: "warning" | "medal";
  };
  const tasks: Task[] = [];
  if (amanha > 0)
    tasks.push({
      key: "amanha",
      title: "Confirmar agendamentos de amanhã",
      desc: `${amanha} ${amanha === 1 ? "cliente agendado" : "clientes agendados"} para amanhã. Confira a agenda e confirme com cada um.`,
      to: "/app/agendamentos",
      action: "Confirmar agora",
      icon: Clock,
      tone: "warning",
    });
  if (produtosSemEstoque > 0)
    tasks.push({
      key: "estoque",
      title: `Falta preencher: estoque de ${produtosSemEstoque} ${produtosSemEstoque === 1 ? "produto" : "produtos"}`,
      desc: `Você tem ${produtosSemEstoque} ${produtosSemEstoque === 1 ? "produto" : "produtos"} sem quantidade em estoque.`,
      to: "/app/servicos",
      search: { tab: "produtos" },
      action: "Resolver",
      icon: AlertTriangle,
      tone: "warning",
    });
  if (sabadoIncompleto)
    tasks.push({
      key: "sabado",
      title: "Horário de sábado incompleto",
      desc: "Você ainda não definiu o horário de sábado. Se não atende nesse dia, pode ignorar.",
      to: "/app/disponibilidade",
      action: "Revisar agora",
      icon: FileClock,
      tone: "medal",
    });
  for (const item of items.filter((i) => !i.done && i.key !== "produtos" && i.key !== "horarios")) {
    tasks.push({
      key: item.key,
      title: item.title,
      desc: item.desc,
      to: item.to,
      search: item.search,
      action: item.action,
      icon: item.icon,
      tone: "medal",
    });
  }
  const shown = tasks.slice(0, 4);

  return (
    <section aria-label="Para resolver" className="min-w-0 lg:panel-card lg:p-6">
      <div className="hidden items-center gap-2.5 lg:flex">
        <h2 className="text-xl font-bold tracking-tight text-foreground">Para resolver</h2>
        {tasks.length > 0 && (
          <span className="inline-flex min-h-[24px] min-w-[24px] items-center justify-center rounded-full bg-medal px-1.5 text-xs font-bold tabular-nums text-medal-foreground">
            {tasks.length}
          </span>
        )}
      </div>
      <p className="mt-1.5 hidden text-sm text-muted-foreground lg:block">
        Tarefas rápidas para deixar seu dia tranquilo.
      </p>
      {loading ? (
        <div className="mt-4 space-y-3" role="status" aria-label="Verificando pendências">
          <div className="skeleton h-20 !rounded-[18px]" />
          <div className="skeleton h-20 !rounded-[18px]" />
        </div>
      ) : shown.length === 0 ? (
        <p className="mt-4 inline-flex items-center gap-2 rounded-2xl bg-success/10 px-3.5 py-3 text-sm font-medium text-success">
          <Check className="h-4 w-4" /> Tudo certo por aqui.
        </p>
      ) : (
        <ul className="space-y-3.5 lg:mt-5">
          {shown.map((task, idx) => (
            <li
              key={task.key}
              className={`rounded-[18px] border border-border bg-card p-4 shadow-[var(--shadow-card)] sm:p-5 lg:shadow-none ${idx > 0 ? "hidden lg:block" : ""}`}
            >
              <div className="flex items-start gap-3.5">
                <span
                  aria-hidden
                  className={`grid h-11 w-11 shrink-0 place-items-center rounded-full ${
                    task.tone === "warning"
                      ? "bg-warning/20 text-warning"
                      : "bg-medal/10 text-medal"
                  }`}
                >
                  <task.icon className="h-5 w-5" strokeWidth={2} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="font-semibold leading-snug text-foreground">{task.title}</p>
                  <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{task.desc}</p>
                </div>
                <Link
                  to={task.to as never}
                  search={task.search as never}
                  className="panel-btn inline-flex min-h-[44px] shrink-0 items-center justify-center border border-medal px-4 text-sm font-semibold text-medal transition-colors hover:bg-medal/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:hidden"
                >
                  {task.action === "Confirmar agora" || task.action === "Revisar agora"
                    ? "Resolver"
                    : task.action}
                </Link>
              </div>
              <Link
                to={task.to as never}
                search={task.search as never}
                className={`panel-btn mt-4 hidden min-h-[52px] w-full items-center justify-center gap-2 px-5 text-[15px] font-semibold transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:inline-flex ${
                  idx === 0
                    ? "bg-medal text-medal-foreground"
                    : "border border-medal text-medal hover:bg-medal/10"
                }`}
              >
                {task.action} <ChevronRight className="h-4 w-4" />
              </Link>
            </li>
          ))}
        </ul>
      )}
      <Link
        to="/app/configuracoes"
        search={{ tab: "loja" } as never}
        className="mt-4 hidden min-h-[44px] items-center gap-1 text-sm font-semibold text-medal hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:inline-flex"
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
      className="h-10 w-[72px] shrink-0 data-[state=checked]:bg-medal [&>span]:h-9 [&>span]:w-9 [&>span]:data-[state=checked]:translate-x-8"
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
  const [savedAt, setSavedAt] = useState<Date | null>(null);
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
      setSavedAt(new Date());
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
      <h2 className="text-[34px] font-bold leading-[1.12] tracking-tight text-foreground lg:text-[38px]">
        Pagamentos
      </h2>
      <p className="mt-2 text-[15px] text-muted-foreground">
        Escolha como seus clientes pagam pelos agendamentos.
      </p>

      <div className="mt-5 space-y-3">
        <div
          className={`rounded-[18px] border p-5 shadow-[var(--shadow-card)] sm:p-6 ${
            pixAtivo ? "border-medal/40 bg-card" : "border-border bg-card"
          }`}
        >
          <div className="flex min-w-0 items-start gap-3 sm:gap-4">
            <ItemIcon icon={CreditCard} square />
            <div className="min-w-0 flex-1">
              <p className="text-[17px] font-semibold leading-snug">Aceitar Pix e cartão</p>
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
                <span className="rounded-lg bg-muted px-2.5 py-1.5 text-xs font-semibold">Pix</span>
                <span className="rounded-lg bg-muted px-2.5 py-1.5 text-xs font-semibold">
                  Cartão de crédito
                </span>
                {pixAtivo && (
                  <span className="rounded-lg bg-success/10 px-2.5 py-1.5 text-xs font-semibold text-success">
                    Ativo
                  </span>
                )}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onboarding.mutate()}
              disabled={onboarding.isPending || connect.isLoading}
              className={`panel-btn inline-flex min-h-[48px] shrink-0 items-center justify-center gap-1.5 px-5 text-sm font-semibold transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 ${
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

        <div className="rounded-[18px] border border-border bg-card p-5 shadow-[var(--shadow-card)] sm:p-6">
          <div className="flex min-w-0 items-start gap-3 sm:gap-4">
            <ItemIcon icon={ShieldCheck} square />
            <div className="min-w-0 flex-1">
              <p className="text-[17px] font-semibold leading-snug">
                Cliente paga antes para confirmar
              </p>
              <p className="mt-0.5 text-sm leading-snug text-muted-foreground">
                {deposit.prepayEnabled
                  ? "O cliente paga o valor total no momento da reserva para confirmar o horário."
                  : "Exige o pagamento no momento da reserva para confirmar o horário."}
              </p>
            </div>
            <span className="inline-flex shrink-0 items-center gap-2">
              {saving === "prepay" && (
                <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
              )}
              <SimpleSwitch
                label="Cliente paga antes para confirmar"
                checked={deposit.prepayEnabled}
                disabled={saving !== null || !pro}
                onChange={(v) =>
                  void saveField(
                    "prepay",
                    { prepay_enabled: v },
                    v ? "Pagamento antecipado ativado." : "Pagamento antecipado desativado.",
                  )
                }
              />
            </span>
          </div>
        </div>

        <div className="rounded-[18px] border border-border bg-card p-5 shadow-[var(--shadow-card)] sm:p-6">
          <div className="flex min-w-0 items-start gap-3 sm:gap-4">
            <ItemIcon icon={Coins} square />
            <div className="min-w-0 flex-1">
              <p className="text-[17px] font-semibold leading-snug">Cashback para clientes</p>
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

      <p className="mt-5 flex items-center gap-2 text-sm text-muted-foreground">
        <ShieldCheck className="h-4 w-4 shrink-0" />
        Os pagamentos são processados com segurança pela Stripe.
      </p>
      <div
        aria-live="polite"
        className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-[18px] border border-border bg-card px-5 py-4 shadow-[var(--shadow-card)]"
      >
        <p className="inline-flex items-center gap-2.5 text-[15px] font-medium">
          <span className="grid h-8 w-8 place-items-center rounded-full bg-success/15 text-success">
            <Check className="h-4 w-4" strokeWidth={2.5} />
          </span>
          Alterações salvas automaticamente
        </p>
        <p className="text-sm text-muted-foreground">
          {savedAt
            ? `Última atualização: ${savedAt.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`
            : "Os interruptores salvam na hora"}
        </p>
      </div>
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
      <div className="rounded-[18px] bg-muted/60 p-4 sm:p-5">
        <p className="inline-flex items-center gap-2 font-semibold">
          <Eye className="h-4 w-4 text-muted-foreground" /> Pré-visualização
        </p>
        <p className="mt-0.5 text-xs text-muted-foreground">Página pública</p>
        <div className="mt-4 overflow-hidden rounded-[18px] border border-border bg-card shadow-[var(--shadow-card)]">
          <div className="flex items-center gap-3 border-b border-border p-4">
            <span
              aria-hidden
              className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-medal text-medal-foreground"
            >
              <Store className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <p className="truncate font-bold leading-tight">{name}</p>
              <p className="truncate text-xs text-muted-foreground">
                Agende online em poucos toques
              </p>
            </div>
            {slug && (
              <button
                type="button"
                aria-label="Compartilhar minha página"
                onClick={() => {
                  const url = `${window.location.origin}/p/${slug}`;
                  if (navigator.share)
                    void navigator.share({ title: name, url }).catch(() => undefined);
                  else
                    void navigator.clipboard
                      .writeText(url)
                      .then(() => toast.success("Link copiado."))
                      .catch(() => undefined);
                }}
                className="ml-auto grid h-10 w-10 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Share2 className="h-[18px] w-[18px]" />
              </button>
            )}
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
              <>
                <a
                  href={`/p/${slug}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="panel-btn flex min-h-[52px] w-full items-center justify-center bg-medal px-5 text-[16px] font-semibold text-medal-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  Agendar
                </a>
                <p className="text-center text-xs text-muted-foreground">
                  zodyn.lovable.app/p/{slug}
                </p>
              </>
            ) : (
              <p className="panel-btn bg-muted px-5 py-3.5 text-center text-sm font-semibold text-muted-foreground">
                Agendar
              </p>
            )}
          </div>
        </div>
      </div>
    </aside>
  );
}
