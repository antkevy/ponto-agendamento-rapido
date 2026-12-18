import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import {
  Ban,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  MessageCircle,
  Search,
  Users,
  CalendarClock,
} from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { SubscriptionCard } from "@/components/subscription-card";
import { supabase } from "@/integrations/supabase/client";
import { useMyProfessional } from "@/hooks/use-my-professional";
import { isMissingSchemaError, preparedRpc } from "@/lib/untyped-db";
import type { SubscriptionDashboard, SubscriptionView } from "@/lib/subscription-model";
import { cancelPlanSubscription } from "@/lib/stripe-api";
import { formatBRL } from "@/lib/booking";

export const Route = createFileRoute("/app/assinantes")({
  head: () => ({
    meta: [
      { title: "Assinantes e benefícios — Agendaí" },
      {
        name: "description",
        content:
          "Acompanhe assinantes, pagamentos, renovações e o consumo de benefícios dos planos do seu estabelecimento no Agendaí.",
      },
      { property: "og:title", content: "Assinantes e benefícios — Agendaí" },
      {
        property: "og:description",
        content: "Gestão de assinaturas e benefícios do estabelecimento no Agendaí.",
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
  { id: "past_due", label: "Inadimplentes" },
  { id: "canceled", label: "Canceladas" },
] as const;
function Page() {
  const { data: pro, isLoading: loadingProfessional } = useMyProfessional();
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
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
    <AppShell title="Assinantes">
      <div className="space-y-5">
        {loadingProfessional || (pro && query.isPending) ? (
          <div
            className="skeleton h-32 rounded-lg"
            role="status"
            aria-label="Carregando assinantes"
          />
        ) : !pro ? (
          <p className="text-sm text-muted-foreground">
            Cadastre seu estabelecimento para acompanhar assinantes.
          </p>
        ) : query.isError ? (
          <div role="alert" className="space-y-3">
            <p className="text-sm text-destructive">{query.error.message}</p>
            <Button variant="outline" className="min-h-11" onClick={() => query.refetch()}>
              Tentar novamente
            </Button>
          </div>
        ) : query.data?.missing ? (
          <div role="status" className="py-8 border-y border-border">
            <h2 className="font-semibold">Assinaturas ainda não estão ativas</h2>
            <p className="text-sm text-muted-foreground mt-2">
              A configuração de assinaturas está pendente. Seus assinantes aparecerão aqui após a
              instalação.
            </p>
          </div>
        ) : (
          dashboard && (
            <>
              <div className="grid grid-cols-1 min-[360px]:grid-cols-3 gap-3">
                <Stat icon={Users} label="Ativas" value={String(dashboard.active)} />
                <Stat
                  icon={CalendarClock}
                  label="Inadimplentes"
                  value={String(dashboard.overdue)}
                />
                <Stat
                  icon={CreditCard}
                  label="Recebido via Stripe"
                  value={formatBRL(dashboard.received_cents)}
                />
              </div>
              <div className="flex flex-col gap-3">
                <label className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <input
                    aria-label="Buscar assinantes"
                    value={search}
                    maxLength={120}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      setPage(0);
                    }}
                    placeholder="Cliente, telefone ou plano"
                    className="w-full min-h-11 rounded-md border border-input bg-background pl-9 pr-3 text-sm"
                  />
                </label>
                <div
                  className="flex flex-wrap gap-2"
                  role="group"
                  aria-label="Status das assinaturas"
                >
                  {filters.map((item) => (
                    <Button
                      key={item.id}
                      variant={filter === item.id ? "default" : "outline"}
                      aria-pressed={filter === item.id}
                      className="min-h-11"
                      onClick={() => {
                        setFilter(item.id);
                        setPage(0);
                      }}
                    >
                      {item.label}
                    </Button>
                  ))}
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                {dashboard.total} assinaturas encontradas
              </p>
              {dashboard.items.length === 0 ? (
                <p className="text-sm text-muted-foreground py-8">Nenhum assinante encontrado.</p>
              ) : (
                <div className="grid gap-4 lg:grid-cols-2">
                  {dashboard.items.map((sub) => (
                    <SubscriptionCard
                      key={sub.id}
                      subscription={sub}
                      action={
                        <SubscriptionActions
                          subscription={sub}
                          accessCode={accessCodes.data?.get(sub.client_phone) ?? null}
                          cancelPending={cancel.isPending}
                          onCancel={() => {
                            if (
                              confirm(
                                `Cancelar o plano de ${sub.client_name}? O acesso continua até o fim do período pago.`,
                              )
                            ) {
                              cancel.mutate(sub.id);
                            }
                          }}
                        />
                      }
                    />
                  ))}
                </div>
              )}
              <div className="flex items-center justify-between gap-2">
                <Button
                  variant="outline"
                  className="min-h-11"
                  disabled={page === 0}
                  onClick={() => setPage(page - 1)}
                >
                  <ChevronLeft />
                  Anterior
                </Button>
                <span className="text-xs text-muted-foreground">Página {page + 1}</span>
                <Button
                  variant="outline"
                  className="min-h-11"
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
    </AppShell>
  );
}
/** Ações de balcão: reenviar o código e cancelar o plano do cliente. */
function SubscriptionActions({
  subscription,
  accessCode,
  cancelPending,
  onCancel,
}: {
  subscription: SubscriptionView;
  accessCode: string | null;
  cancelPending: boolean;
  onCancel: () => void;
}) {
  const digits = subscription.client_phone.replace(/\D/g, "");
  const waPhone = digits.startsWith("55") ? digits : `55${digits}`;
  const message = `Olá ${subscription.client_name}! Seu código de acesso do Agendaí é ${
    accessCode ?? "(sem código)"
  }. Use ele com seu WhatsApp para ver seus benefícios e agendamentos.`;
  const alreadyScheduled = !!subscription.cancel_at || subscription.status === "canceled";

  return (
    <div className="border-t border-border pt-3 space-y-2">
      <p className="text-xs">
        Código de acesso do cliente:{" "}
        <strong className="font-mono tracking-widest">{accessCode ?? "não cadastrado"}</strong>
      </p>
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline" className="min-h-11">
          <a
            href={`https://wa.me/${waPhone}?text=${encodeURIComponent(message)}`}
            target="_blank"
            rel="noreferrer"
          >
            <MessageCircle className="h-4 w-4" /> Enviar código no WhatsApp
          </a>
        </Button>
        <Button
          variant="outline"
          className="min-h-11 text-destructive"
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

function Stat({ icon: Icon, label, value }: { icon: typeof Users; label: string; value: string }) {
  return (
    <div className="border border-border rounded-lg bg-card p-3 sm:p-4 min-w-0">
      <Icon className="h-4 w-4 text-primary" />
      <p className="text-base sm:text-xl font-bold mt-2 break-words">{value}</p>
      <p className="text-xs text-muted-foreground mt-1">{label}</p>
    </div>
  );
}
