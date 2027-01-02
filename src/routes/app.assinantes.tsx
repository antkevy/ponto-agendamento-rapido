import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import {
  Ban,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  MessageCircle,
  Plus,
  Search,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/app-shell";
import { useConfirmDialog } from "@/components/use-confirm-dialog";
import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { SubscriptionCard } from "@/components/subscription-card";
import { supabase } from "@/integrations/supabase/client";
import { useMyProfessional } from "@/hooks/use-my-professional";
import { isMissingSchemaError, preparedRpc } from "@/lib/untyped-db";
import type { SubscriptionDashboard, SubscriptionView } from "@/lib/subscription-model";
import { cancelPlanSubscription } from "@/lib/stripe-api";
import { formatBRL } from "@/lib/booking";
import { whatsappDigitsBR } from "@/lib/phone";

export const Route = createFileRoute("/app/assinantes")({
  head: () => ({
    meta: [
      { title: "Assinantes e benefícios — Zodyn" },
      {
        name: "description",
        content:
          "Acompanhe assinantes, pagamentos, renovações e o consumo de benefícios dos planos do seu estabelecimento na Zodyn.",
      },
      { property: "og:title", content: "Assinantes e benefícios — Zodyn" },
      {
        property: "og:description",
        content: "Gestão de assinaturas e benefícios do estabelecimento na Zodyn.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex,nofollow" },
    ],
  }),
  component: Page,
});

const filters = [
  { id: "all", label: "Todas" },
  { id: "active", label: "Ativas" },
  { id: "past_due", label: "Atrasadas" },
  { id: "canceled", label: "Canceladas" },
] as const;
function Page() {
  const { data: pro, isLoading: loadingProfessional } = useMyProfessional();
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const { askConfirm, confirmDialog } = useConfirmDialog();
  // Debounce: sem isso cada tecla dispara uma RPC do dashboard.
  const [debouncedSearch, setDebouncedSearch] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(timer);
  }, [search]);
  const [page, setPage] = useState(0);
  const query = useQuery({
    queryKey: ["owner-subscription-dashboard", pro?.id, filter, debouncedSearch, page],
    enabled: !!pro?.id,
    queryFn: async () => {
      if (!pro) throw new Error("Estabelecimento não encontrado.");
      const result = await preparedRpc<SubscriptionDashboard>("owner_subscription_dashboard", {
        _professional_id: pro.id,
        _page: page,
        _filter: filter,
        _search: debouncedSearch,
      });
      if (result.error) {
        if (isMissingSchemaError(result.error)) return { missing: true as const };
        throw new Error("Não foi possível consultar os assinantes. Tente novamente.");
      }
      if (!result.data) throw new Error("Não foi possível consultar os assinantes.");
      return { missing: false as const, dashboard: result.data };
    },
    retry: false,
  });
  const dashboard = query.data && !query.data.missing ? query.data.dashboard : null;
  const qc = useQueryClient();

  // Códigos de acesso para o balcão reenviar ao cliente (o dono pode ler).
  const phones = (dashboard?.items ?? []).map((s) => s.client_phone).filter(Boolean);
  const accessCodes = useQuery({
    queryKey: ["client-access-codes", pro?.id, phones.join(",")],
    enabled: !!pro?.id && phones.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("clientes")
        .select("phone,access_code")
        .eq("professional_id", pro!.id)
        .in("phone", phones);
      if (error) throw error;
      return new Map((data ?? []).map((row) => [row.phone, row.access_code]));
    },
  });

  const cancel = useMutation({
    mutationFn: (subscriptionId: string) =>
      cancelPlanSubscription({ subscription_id: subscriptionId }),
    onSuccess: () => {
      toast.success("Cancelamento agendado para o fim do período.");
      qc.invalidateQueries({ queryKey: ["owner-subscription-dashboard"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <AppShell title="Assinantes" description="Clientes que pagam todo mês">
      <div className="min-w-0 space-y-3 pb-[calc(6.5rem+env(safe-area-inset-bottom))] lg:pb-0 sm:space-y-4">
        {loadingProfessional || (pro && query.isPending) ? (
          <div role="status" aria-label="Carregando assinantes" className="space-y-3 sm:space-y-4">
            <div className="skeleton h-[104px] w-full !rounded-[18px]" aria-hidden />
            <div className="skeleton h-11 w-full !rounded-full sm:w-96" aria-hidden />
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              <div className="skeleton h-56 !rounded-[18px]" aria-hidden />
              <div className="skeleton h-56 !rounded-[18px]" aria-hidden />
            </div>
          </div>
        ) : !pro ? (
          <EmptyState
            icon={Users}
            title="Cadastre seu estabelecimento"
            description="Depois do cadastro, os assinantes dos seus planos aparecem aqui."
          />
        ) : query.isError ? (
          <EmptyState
            variant="error"
            icon={Users}
            title="Não foi possível carregar os assinantes"
            description={query.error.message}
            action={
              <Button
                variant="outline"
                className="min-h-11 rounded-full px-5"
                onClick={() => query.refetch()}
              >
                Tentar novamente
              </Button>
            }
          />
        ) : query.data?.missing ? (
          <EmptyState
            icon={CreditCard}
            title="Assinaturas ainda não estão ativas"
            description="A configuração de assinaturas está pendente. Seus assinantes aparecerão aqui após a instalação."
          />
        ) : (
          dashboard && (
            <>
              {/* Resumo rosa único (conceito): total de assinantes e quanto
                  já entrou. Sem cards ao lado repetindo ativas/atrasadas.
                  Não há valor mensal (R$/mês) no dashboard: não inventar. */}
              <section
                aria-label="Resumo dos assinantes"
                className="min-w-0 rounded-3xl bg-secondary p-4 text-secondary-foreground shadow-[var(--shadow-card)] sm:p-5"
              >
                <div className="flex min-w-0 items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <span className="text-[24px] font-bold leading-none tracking-tight tabular-nums sm:text-[28px]">
                        {dashboard.active}
                      </span>
                      <span className="text-base font-semibold">
                        {dashboard.active === 1 ? "assinante ativo" : "assinantes ativos"}
                      </span>
                    </p>
                    <p className="mt-2 text-sm leading-snug">
                      <span className="font-bold tabular-nums text-accent [overflow-wrap:anywhere]">
                        {formatBRL(dashboard.received_cents)}
                      </span>{" "}
                      já recebido pelos planos
                      {dashboard.overdue > 0 && (
                        <>
                          {" · "}
                          <span className="font-semibold tabular-nums">
                            {dashboard.overdue} {dashboard.overdue === 1 ? "atrasado" : "atrasados"}
                          </span>
                        </>
                      )}
                    </p>
                  </div>
                  <span
                    aria-hidden
                    className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-card/70 text-accent"
                  >
                    <Users className="h-6 w-6" strokeWidth={2} />
                  </span>
                </div>
              </section>

              <Button
                asChild
                variant="outline"
                className="sticky top-[76px] z-20 lg:top-2 min-h-12 bg-card shadow-[var(--shadow-card)] w-full rounded-full border-accent/50 font-semibold text-accent hover:bg-accent/10 hover:text-accent sm:w-auto sm:px-6"
              >
                <Link to="/app/servicos" search={{ tab: "planos" } as never}>
                  <Plus className="h-4 w-4" /> Novo plano para clientes
                </Link>
              </Button>
              <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center">
                <label className="relative min-w-0 flex-1 sm:max-w-sm">
                  <Search className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <input
                    aria-label="Buscar assinantes"
                    value={search}
                    maxLength={120}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      setPage(0);
                    }}
                    placeholder="Buscar por nome, telefone ou plano"
                    className="h-[48px] w-full min-w-0 rounded-full border border-border bg-card pl-11 pr-4 text-base shadow-[var(--shadow-card)] outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring sm:h-[44px] sm:text-sm"
                  />
                </label>
                <div
                  className="flex min-w-0 items-center gap-0.5 rounded-full bg-secondary p-1 sm:gap-1"
                  role="group"
                  aria-label="Status das assinaturas"
                >
                  {filters.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      data-selected={filter === item.id}
                      aria-pressed={filter === item.id}
                      onClick={() => {
                        setFilter(item.id);
                        setPage(0);
                      }}
                      className="min-h-[44px] min-w-0 flex-1 whitespace-nowrap panel-btn px-1 text-[11px] font-semibold min-[360px]:text-xs min-[420px]:px-3 min-[420px]:text-sm text-muted-foreground transition-colors duration-150 hover:text-foreground sm:flex-none sm:px-4 data-[selected=true]:bg-medal data-[selected=true]:text-medal-foreground data-[selected=true]:hover:text-medal-foreground"
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              <p className="text-xs tabular-nums text-muted-foreground">
                {dashboard.total} {dashboard.total === 1 ? "assinatura" : "assinaturas"}
              </p>
              {dashboard.items.length === 0 ? (
                <EmptyState
                  icon={Users}
                  title="Nenhum assinante encontrado"
                  description={
                    search || filter !== "all"
                      ? "Nada bate com essa busca e filtro. Limpe para ver todos os assinantes."
                      : "Quando alguém assinar um plano pelo seu app, aparece aqui."
                  }
                  action={
                    search || filter !== "all" ? (
                      <Button
                        variant="outline"
                        className="min-h-11 rounded-full px-5"
                        onClick={() => {
                          setSearch("");
                          setFilter("all");
                          setPage(0);
                        }}
                      >
                        Limpar filtros
                      </Button>
                    ) : undefined
                  }
                />
              ) : (
                <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-2">
                  {dashboard.items.map((sub) => (
                    <SubscriptionCard
                      key={sub.id}
                      subscription={sub}
                      action={
                        <SubscriptionActions
                          subscription={sub}
                          accessCode={accessCodes.data?.get(sub.client_phone) ?? null}
                          accessCodeState={
                            accessCodes.isPending
                              ? "loading"
                              : accessCodes.isError
                                ? "error"
                                : "ready"
                          }
                          cancelPending={cancel.isPending}
                          onCancel={() =>
                            askConfirm({
                              title: `Cancelar o plano de ${sub.client_name}?`,
                              description: `${sub.plan_name}. O acesso continua até o fim do período pago.`,
                              confirmLabel: "Cancelar plano",
                              onConfirm: () => cancel.mutate(sub.id),
                            })
                          }
                        />
                      }
                    />
                  ))}
                </div>
              )}
              <div className="flex items-center justify-between gap-2">
                <Button
                  variant="outline"
                  className="min-h-11 rounded-full px-4 disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-0"
                  disabled={page === 0}
                  onClick={() => setPage(page - 1)}
                >
                  <ChevronLeft />
                  Anterior
                </Button>
                <span className="text-xs tabular-nums text-muted-foreground">
                  Página {page + 1}
                </span>
                <Button
                  variant="outline"
                  className="min-h-11 rounded-full px-4 disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-0"
                  disabled={(page + 1) * 20 >= dashboard.total}
                  onClick={() => setPage(page + 1)}
                >
                  Próxima
                  <ChevronRight />
                </Button>
              </div>
            </>
          )
        )}
      </div>
      {confirmDialog}
    </AppShell>
  );
}
/** Ações de balcão: reenviar o código e cancelar o plano do cliente. */
function SubscriptionActions({
  subscription,
  accessCode,
  accessCodeState,
  cancelPending,
  onCancel,
}: {
  subscription: SubscriptionView;
  accessCode: string | null;
  accessCodeState: "loading" | "error" | "ready";
  cancelPending: boolean;
  onCancel: () => void;
}) {
  const waPhone = whatsappDigitsBR(subscription.client_phone);
  const message = `Olá ${subscription.client_name}! Seu código de acesso da Zodyn é ${accessCode}. Use ele com seu WhatsApp para ver seus benefícios e agendamentos.`;
  // Dado real: client_phone da RPC é clientes.phone da mesma linha, e o
  // trigger trg_client_access_code gera código em INSERT/UPDATE OF
  // access_code — linha legada pode seguir NULL. Sem código confirmado,
  // não afirmar "não cadastrado" nem enviar WhatsApp com código inventado.
  const codeLabel =
    accessCode ??
    (accessCodeState === "loading"
      ? "carregando…"
      : accessCodeState === "error"
        ? "não foi possível consultar"
        : "não cadastrado");
  const alreadyScheduled = !!subscription.cancel_at || subscription.status === "canceled";

  return (
    <div className="border-t border-border pt-3 space-y-2">
      <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        Código de acesso do cliente
        <strong className="rounded-full bg-muted px-2.5 py-1 font-mono font-semibold tracking-widest text-foreground">
          {codeLabel}
        </strong>
      </p>
      <div className="flex flex-wrap gap-2">
        {accessCode ? (
          <Button
            asChild
            variant="outline"
            className="min-h-11 rounded-full px-4 disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-0"
          >
            <a
              href={`https://wa.me/${waPhone}?text=${encodeURIComponent(message)}`}
              target="_blank"
              rel="noreferrer"
            >
              <MessageCircle className="h-4 w-4" /> Enviar código no WhatsApp
            </a>
          </Button>
        ) : (
          <Button
            variant="outline"
            disabled
            className="min-h-11 rounded-full px-4 disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-0"
          >
            <MessageCircle className="h-4 w-4" /> Enviar código no WhatsApp
          </Button>
        )}
        <Button
          variant="outline"
          className="min-h-11 rounded-full px-4 text-destructive disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-0"
          disabled={alreadyScheduled || cancelPending}
          onClick={onCancel}
        >
          <Ban className="h-4 w-4" />
          {subscription.cancel_at ? "Cancelamento agendado" : "Cancelar plano"}
        </Button>
      </div>
    </div>
  );
}
