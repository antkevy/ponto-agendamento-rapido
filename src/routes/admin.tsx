import { privatePageMetadata } from "@/lib/page-metadata";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { AlertTriangle, Building2, ExternalLink, Search, ShieldCheck } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { formatBRL } from "@/lib/booking";
import {
  fetchAdminAdmins,
  fetchAdminAudit,
  fetchAdminDetail,
  fetchAdminHealth,
  fetchAdminOverview,
  fetchAdminPayments,
  fetchAdminPlans,
  fetchAdminSubscriptions,
  fetchAdminUsers,
  PlatformAdminApiError,
  type AdminDetail,
  type AdminEstablishment,
} from "@/lib/platform-admin-api";

export const Route = createFileRoute("/admin")({
  head: () =>
    privatePageMetadata(
      "Admin da plataforma — Agendaí",
      "Visão somente leitura dos estabelecimentos do Agendaí.",
    ),
  component: Page,
});

const SAAS_LABEL: Record<string, string> = {
  pending: "Pendente",
  trialing: "Em teste",
  active: "Ativa",
  past_due: "Atrasada",
  canceled: "Cancelada",
  expired: "Expirada",
  sem_plano: "Sem plano",
};

const STRIPE_LABEL: Record<string, string> = {
  onboarding: "Configurando",
  active: "Ativo",
  disabled: "Desativado",
  restricted: "Restrito",
};

const TABS = [
  { id: "visao-geral", label: "Visão geral" },
  { id: "estabelecimentos", label: "Estabelecimentos" },
  { id: "usuarios", label: "Usuários" },
  { id: "assinaturas", label: "Assinaturas" },
  { id: "pagamentos", label: "Pagamentos" },
  { id: "planos", label: "Planos do Agendaí" },
  { id: "saude", label: "Saúde" },
  { id: "auditoria", label: "Auditoria" },
  { id: "admins", label: "Admins" },
] as const;

type TabId = (typeof TABS)[number]["id"];

const PAYMENT_LABEL: Record<string, string> = {
  pending: "Pendente",
  confirmed: "Confirmada",
  received: "Recebida",
  overdue: "Vencida",
  refunded: "Reembolsada",
  cancelled: "Cancelada",
};

function fmtDate(value: string | null): string {
  if (!value) return "—";
  return new Date(value).toLocaleDateString("pt-BR");
}

function Badge({
  children,
  tone = "muted",
}: {
  children: string;
  tone?: "muted" | "dark" | "warn";
}) {
  return (
    <span
      className={
        tone === "dark"
          ? "inline-flex max-w-full items-center whitespace-normal break-words rounded-full bg-foreground px-2.5 py-1 text-left text-[11px] font-bold leading-tight text-background"
          : tone === "warn"
            ? "inline-flex max-w-full items-center whitespace-normal break-words rounded-full border border-foreground px-2.5 py-1 text-left text-[11px] font-bold leading-tight text-foreground"
            : "inline-flex max-w-full items-center whitespace-normal break-words rounded-full bg-muted px-2.5 py-1 text-left text-[11px] font-semibold leading-tight text-muted-foreground"
      }
    >
      {children}
    </span>
  );
}

function Kpi({
  label,
  value,
  hint,
  compact = false,
}: {
  label: string;
  value: string;
  hint?: string;
  compact?: boolean;
}) {
  return (
    <div className="ui-card min-w-0 overflow-hidden rounded-[1.75rem] p-3.5 sm:p-4">
      <p className="text-[10px] font-semibold uppercase leading-tight tracking-[0.04em] text-muted-foreground sm:text-[11px] sm:tracking-wide">
        {label}
      </p>
      <p
        className={`mt-1 font-bold leading-tight tracking-tight text-foreground ${
          compact
            ? "text-sm min-[420px]:text-xl sm:text-2xl"
            : "text-lg min-[420px]:text-xl sm:text-2xl"
        }`}
      >
        {value}
      </p>
      {hint && <p className="mt-0.5 break-words text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function Page() {
  const [tab, setTab] = useState<TabId>("visao-geral");
  const [search, setSearch] = useState("");
  const [saasFilter, setSaasFilter] = useState("todos");
  const [stripeFilter, setStripeFilter] = useState("todos");
  const [onlyInactive, setOnlyInactive] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const overview = useQuery({
    queryKey: ["platform-admin-overview"],
    queryFn: fetchAdminOverview,
    retry: false,
  });
  const detail = useQuery({
    queryKey: ["platform-admin-detail", selectedId],
    queryFn: () => fetchAdminDetail(selectedId!),
    enabled: !!selectedId,
    retry: false,
  });

  const establishments = useMemo(() => {
    const list = overview.data?.establishments ?? [];
    const q = search.trim().toLowerCase();
    return list.filter((e) => {
      if (
        q &&
        !`${e.businessName} ${e.slug} ${e.ownerEmail ?? ""} ${e.ownerName ?? ""}`
          .toLowerCase()
          .includes(q)
      )
        return false;
      if (saasFilter !== "todos" && (e.saasStatus ?? "sem_plano") !== saasFilter) return false;
      if (stripeFilter !== "todos" && (e.stripeStatus ?? "sem_stripe") !== stripeFilter)
        return false;
      if (onlyInactive && e.active30) return false;
      return true;
    });
  }, [overview.data, search, saasFilter, stripeFilter, onlyInactive]);

  if (overview.isError) {
    const status = overview.error instanceof PlatformAdminApiError ? overview.error.status : 500;
    return (
      <AppShell title="Admin da plataforma">
        <div className="ui-card mx-auto max-w-md rounded-[1.75rem] p-6 text-center">
          <ShieldCheck className="mx-auto h-8 w-8 text-muted-foreground" />
          <h2 className="mt-3 text-lg font-bold text-foreground">
            {status === 403 || status === 401 ? "Sem acesso" : "Não foi possível carregar"}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {status === 403
              ? "Esta área é só do admin da plataforma. Sua conta administra o próprio estabelecimento pelo painel."
              : status === 401
                ? "Entre na sua conta para continuar."
                : "Tente novamente em instantes."}
          </p>
        </div>
      </AppShell>
    );
  }

  const data = overview.data;
  const alerts = data?.overview.alerts;
  const alertTotal = alerts
    ? alerts.stripeRestricted + alerts.webhookFailures + alerts.trialsEnding7d + alerts.pastDue
    : 0;

  return (
    <AppShell
      title="Admin da plataforma"
      description="Somente leitura: estabelecimentos, assinaturas do Agendaí e Stripe."
    >
      {overview.isLoading || !data ? (
        <div className="space-y-3" aria-label="Carregando admin">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="skeleton h-24" />
            ))}
          </div>
          <div className="skeleton h-48" />
        </div>
      ) : (
        <div className="space-y-6">
          <nav
            aria-label="Abas do admin da plataforma"
            className="-mx-4 flex snap-x gap-1.5 overflow-x-auto scroll-px-4 px-4 pb-1 [scrollbar-width:none] sm:-mx-1 sm:scroll-px-1 sm:px-1 [&::-webkit-scrollbar]:hidden"
          >
            {TABS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                aria-current={tab === item.id ? "page" : undefined}
                className={
                  tab === item.id
                    ? "min-h-[44px] shrink-0 snap-start rounded-full bg-foreground px-4 text-sm font-bold text-background"
                    : "min-h-[44px] shrink-0 snap-start rounded-full border border-border bg-card px-4 text-sm font-semibold text-muted-foreground"
                }
              >
                {item.label}
              </button>
            ))}
          </nav>

          {tab === "visao-geral" && (
            <>
              <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Kpi
                  label="Estabelecimentos"
                  value={String(data.overview.totalEstablishments)}
                  hint={`${data.overview.newThisMonth} novo(s) no mês`}
                />
                <Kpi
                  label="Ativos (30 dias)"
                  value={String(data.overview.active30)}
                  hint="com agendamento recente"
                />
                <Kpi
                  label="MRR estimado"
                  value={formatBRL(data.overview.mrrCents)}
                  hint="planos do Agendaí"
                />
                <Kpi
                  label="Alertas"
                  value={String(alertTotal)}
                  hint={
                    alerts
                      ? `${alerts.pastDue} atrasada(s) · ${alerts.stripeRestricted} Stripe restrito · ${alerts.webhookFailures} webhook(s)`
                      : undefined
                  }
                />
              </section>

              <section className="ui-card rounded-[1.75rem] p-4 sm:p-5">
                <h2 className="text-base font-bold tracking-tight text-foreground">
                  Assinaturas do Agendaí
                </h2>
                <div className="mt-3 flex flex-wrap gap-2">
                  {Object.entries(data.overview.subscriptionsByStatus).length === 0 ? (
                    <p className="text-sm text-muted-foreground">Nenhum estabelecimento ainda.</p>
                  ) : (
                    Object.entries(data.overview.subscriptionsByStatus).map(([status, count]) => (
                      <Badge key={status} tone={status === "past_due" ? "warn" : "muted"}>
                        {`${SAAS_LABEL[status] ?? status}: ${count}`}
                      </Badge>
                    ))
                  )}
                </div>
                {alertTotal > 0 && (
                  <p className="mt-3 inline-flex items-center gap-1.5 text-sm font-semibold text-foreground">
                    <AlertTriangle className="h-4 w-4" />
                    {alerts?.trialsEnding7d
                      ? `${alerts.trialsEnding7d} teste(s) vencendo em até 7 dias. `
                      : ""}
                    {alerts?.webhookFailures
                      ? `${alerts.webhookFailures} webhook(s) com falha recente.`
                      : ""}
                  </p>
                )}
              </section>
            </>
          )}

          {tab === "estabelecimentos" && (
            <>
              <section>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="relative min-w-0 flex-1 basis-full sm:basis-56">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <input
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Buscar nome, slug ou e-mail"
                      className="min-h-[44px] w-full rounded-full border border-border bg-card py-2 pl-9 pr-4 text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm"
                    />
                  </label>
                  <select
                    value={saasFilter}
                    onChange={(e) => setSaasFilter(e.target.value)}
                    aria-label="Filtrar por assinatura"
                    className="min-h-[44px] w-full rounded-full border border-border bg-card px-3 text-sm font-semibold text-foreground sm:w-auto"
                  >
                    <option value="todos">Assinatura: todas</option>
                    {Object.entries(SAAS_LABEL).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                  <select
                    value={stripeFilter}
                    onChange={(e) => setStripeFilter(e.target.value)}
                    aria-label="Filtrar por Stripe"
                    className="min-h-[44px] w-full rounded-full border border-border bg-card px-3 text-sm font-semibold text-foreground sm:w-auto"
                  >
                    <option value="todos">Stripe: todos</option>
                    <option value="active">Ativo</option>
                    <option value="onboarding">Configurando</option>
                    <option value="restricted">Restrito</option>
                    <option value="disabled">Desativado</option>
                    <option value="sem_stripe">Sem Stripe</option>
                  </select>
                  <label className="inline-flex min-h-[44px] w-full items-center gap-2 rounded-full border border-border bg-card px-3 text-sm font-semibold text-foreground sm:w-auto">
                    <input
                      type="checkbox"
                      checked={onlyInactive}
                      onChange={(e) => setOnlyInactive(e.target.checked)}
                      className="h-4 w-4"
                    />
                    Sem atividade
                  </label>
                </div>

                <div className="mt-3 space-y-3">
                  {establishments.length === 0 ? (
                    <div className="ui-card rounded-[1.75rem] p-6 text-center">
                      <Building2 className="mx-auto h-8 w-8 text-muted-foreground" />
                      <p className="mt-2 text-sm text-muted-foreground">
                        Nenhum estabelecimento neste filtro.
                      </p>
                    </div>
                  ) : (
                    establishments.map((e) => (
                      <EstablishmentRow
                        key={e.id}
                        e={e}
                        selected={selectedId === e.id}
                        onSelect={() => setSelectedId(selectedId === e.id ? null : e.id)}
                      />
                    ))
                  )}
                </div>
              </section>

              {selectedId && (
                <section className="ui-card rounded-[1.75rem] p-4 sm:p-5" aria-label="Detalhe">
                  {detail.isLoading ? (
                    <div className="skeleton h-40" />
                  ) : detail.isError || !detail.data ? (
                    <p className="text-sm text-muted-foreground">
                      Não foi possível carregar o detalhe.
                    </p>
                  ) : (
                    <DetailView detail={detail.data} />
                  )}
                </section>
              )}
            </>
          )}

          {tab === "usuarios" && <UsersTab />}
          {tab === "assinaturas" && <SubscriptionsTab />}
          {tab === "pagamentos" && <PaymentsTab />}
          {tab === "planos" && <PlansTab />}
          {tab === "saude" && <HealthTab />}
          {tab === "auditoria" && <AuditTab />}
          {tab === "admins" && <AdminsTab />}
        </div>
      )}
    </AppShell>
  );
}

function EstablishmentRow({
  e,
  selected,
  onSelect,
}: {
  e: AdminEstablishment;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-expanded={selected}
      data-selected={selected || undefined}
      className="ui-card w-full min-w-0 overflow-hidden rounded-[1.75rem] p-4 text-left transition-colors active:scale-[0.99] data-[selected]:border-foreground data-[selected]:ring-2 data-[selected]:ring-foreground"
    >
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-52">
          <p className="truncate font-bold text-foreground">{e.businessName}</p>
          <p className="truncate text-sm text-muted-foreground">
            /p/{e.slug}
            {e.ownerEmail ? ` · ${e.ownerEmail}` : ""}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Cadastro {fmtDate(e.createdAt)} · {e.appointmentsMonth} agendamento(s) no mês · último{" "}
            {fmtDate(e.lastAppointmentAt)}
          </p>
        </div>
        <div className="flex w-full min-w-0 flex-wrap gap-1.5 sm:w-auto sm:shrink-0">
          <Badge
            tone={
              e.saasStatus === "active" ? "dark" : e.saasStatus === "past_due" ? "warn" : "muted"
            }
          >
            {e.saasPlanName
              ? `${e.saasPlanName} · ${SAAS_LABEL[e.saasStatus ?? ""] ?? e.saasStatus}`
              : "Sem plano"}
          </Badge>
          <Badge
            tone={
              e.stripeStatus === "active"
                ? "dark"
                : e.stripeStatus === "restricted" || e.stripeStatus === "disabled"
                  ? "warn"
                  : "muted"
            }
          >
            {e.stripeStatus
              ? `Stripe ${STRIPE_LABEL[e.stripeStatus] ?? e.stripeStatus}`
              : "Sem Stripe"}
          </Badge>
        </div>
      </div>
    </button>
  );
}

function DetailView({ detail }: { detail: AdminDetail }) {
  const e = detail.establishment;
  const requirements = detail.stripe?.requirements ?? {};
  const pending = Array.isArray(requirements.currently_due)
    ? (requirements.currently_due as string[])
    : [];
  return (
    <div className="space-y-4">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-52">
          <h2 className="break-words text-lg font-bold tracking-tight text-foreground">
            {e.businessName}
          </h2>
          <p className="break-words text-sm text-muted-foreground">
            {e.ownerName ?? "Dono não informado"}
            {e.ownerEmail ? ` · ${e.ownerEmail}` : ""}
            {e.phone ? ` · ${e.phone}` : ""}
            {e.city ? ` · ${e.city}` : ""}
          </p>
        </div>
        <a
          href={`/p/${e.slug}`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full border border-border px-3 text-sm font-semibold text-foreground"
        >
          Página pública <ExternalLink className="h-3.5 w-3.5" />
        </a>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Serviços" value={String(detail.counters.services)} />
        <Kpi label="Equipe" value={String(detail.counters.employees)} />
        <Kpi label="Clientes" value={String(detail.counters.clients)} />
        <Kpi label="Agendamentos" value={String(detail.counters.appointments)} />
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="min-w-0 overflow-hidden rounded-3xl border border-border p-4">
          <h3 className="text-sm font-bold text-foreground">Assinatura do Agendaí</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            {e.saasPlanName
              ? `${e.saasPlanName} · ${SAAS_LABEL[e.saasStatus ?? ""] ?? e.saasStatus}`
              : "Sem plano contratado ainda."}
          </p>
          {e.trialEndsAt && (
            <p className="text-sm text-muted-foreground">Teste até {fmtDate(e.trialEndsAt)}</p>
          )}
          {e.currentPeriodEnd && (
            <p className="text-sm text-muted-foreground">
              Período até {fmtDate(e.currentPeriodEnd)}
            </p>
          )}
          {e.failureCount > 0 && (
            <p className="text-sm font-semibold text-foreground">
              {e.failureCount} falha(s) de pagamento
            </p>
          )}
        </div>
        <div className="min-w-0 overflow-hidden rounded-3xl border border-border p-4">
          <h3 className="text-sm font-bold text-foreground">Stripe Connect</h3>
          {detail.stripe ? (
            <>
              <p className="mt-1 text-sm text-muted-foreground">
                {STRIPE_LABEL[detail.stripe.status] ?? detail.stripe.status} · cobranças{" "}
                {detail.stripe.chargesEnabled ? "ativas" : "inativas"} · repasses{" "}
                {detail.stripe.payoutsEnabled ? "ativos" : "inativos"}
              </p>
              <p className="break-all text-xs text-muted-foreground">
                Conta {detail.stripe.accountId} · conectado em {fmtDate(detail.stripe.connectedAt)}
              </p>
              {pending.length > 0 && (
                <p className="mt-1 break-words text-sm text-muted-foreground">
                  Pendências: {pending.join(", ")}
                </p>
              )}
              <a
                href={`https://dashboard.stripe.com/connect/accounts/${detail.stripe.accountId}`}
                target="_blank"
                rel="noreferrer"
                className="mt-2 inline-flex min-h-[44px] items-center gap-1.5 text-sm font-semibold text-foreground"
              >
                Abrir no Stripe <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </>
          ) : (
            <p className="mt-1 text-sm text-muted-foreground">Ainda não conectou o Stripe.</p>
          )}
        </div>
      </div>
    </div>
  );
}

function TabState({
  loading,
  error,
  empty,
  emptyTitle,
  emptyText,
  children,
}: {
  loading: boolean;
  error: boolean;
  empty: boolean;
  emptyTitle: string;
  emptyText: string;
  children: React.ReactNode;
}) {
  if (loading) return <div className="skeleton h-48" aria-label="Carregando" />;
  if (error)
    return (
      <div className="ui-card rounded-[1.75rem] p-6 text-center">
        <p className="text-sm text-muted-foreground">
          Não foi possível carregar esta aba. Tente novamente em instantes.
        </p>
      </div>
    );
  if (empty)
    return (
      <div className="ui-card rounded-[1.75rem] p-6 text-center">
        <p className="font-bold text-foreground">{emptyTitle}</p>
        <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">{emptyText}</p>
      </div>
    );
  return <>{children}</>;
}

function RowCard({ children }: { children: React.ReactNode }) {
  return <div className="ui-card min-w-0 overflow-hidden rounded-[1.75rem] p-4">{children}</div>;
}

function UsersTab() {
  const [q, setQ] = useState("");
  const query = useQuery({
    queryKey: ["platform-admin-users"],
    queryFn: fetchAdminUsers,
    retry: false,
  });
  const users = (query.data?.users ?? []).filter((u) =>
    `${u.email ?? ""} ${u.businessName ?? ""} ${u.link}`.toLowerCase().includes(q.toLowerCase()),
  );
  return (
    <section className="space-y-3">
      <label className="relative block">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Buscar por e-mail ou estabelecimento"
          className="min-h-[44px] w-full rounded-full border border-border bg-card py-2 pl-9 pr-4 text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm"
        />
      </label>
      <TabState
        loading={query.isLoading}
        error={query.isError}
        empty={users.length === 0}
        emptyTitle="Nenhum usuário"
        emptyText="Nenhuma conta neste filtro."
      >
        <div className="space-y-3">
          {users.map((u) => (
            <RowCard key={u.id}>
              <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1 basis-52">
                  <p className="break-all font-bold leading-snug text-foreground">
                    {u.email ?? "Sem e-mail"}
                  </p>
                  <p className="truncate text-sm text-muted-foreground">
                    {u.link}
                    {u.businessName ? ` · ${u.businessName}` : ""}
                    {u.role ? ` · papel ${u.role}` : ""}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Cadastro {fmtDate(u.createdAt)} · último acesso {fmtDate(u.lastSignInAt)}
                  </p>
                </div>
                <div className="flex w-full min-w-0 flex-wrap gap-1.5 sm:w-auto sm:shrink-0">
                  {u.isPlatformAdmin && <Badge tone="dark">Admin da plataforma</Badge>}
                  <Badge tone={u.emailConfirmed ? "muted" : "warn"}>
                    {u.emailConfirmed ? "E-mail confirmado" : "Confirmação pendente"}
                  </Badge>
                </div>
              </div>
            </RowCard>
          ))}
        </div>
      </TabState>
    </section>
  );
}

function SubscriptionsTab() {
  const [filter, setFilter] = useState("todos");
  const query = useQuery({
    queryKey: ["platform-admin-subscriptions"],
    queryFn: fetchAdminSubscriptions,
    retry: false,
  });
  const rows = (query.data?.subscriptions ?? []).filter(
    (s) => filter === "todos" || s.status === filter,
  );
  const in7Days = Date.now() + 7 * 24 * 60 * 60 * 1000;
  return (
    <section className="space-y-3">
      <select
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        aria-label="Filtrar por status"
        className="min-h-[44px] w-full rounded-full border border-border bg-card px-3 text-sm font-semibold text-foreground sm:w-auto"
      >
        <option value="todos">Status: todos</option>
        {Object.entries(SAAS_LABEL)
          .filter(([value]) => value !== "sem_plano")
          .map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
      </select>
      <TabState
        loading={query.isLoading}
        error={query.isError}
        empty={rows.length === 0}
        emptyTitle="Nenhuma assinatura ainda"
        emptyText="A cobrança do SaaS ainda não está ativa: nenhum estabelecimento assina um plano do Agendaí por enquanto. Quando a cobrança ligar, as assinaturas aparecem aqui."
      >
        <div className="space-y-3">
          {rows.map((s) => (
            <RowCard key={s.id}>
              <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1 basis-52">
                  <p className="truncate font-bold text-foreground">{s.businessName}</p>
                  <p className="truncate text-sm text-muted-foreground">
                    {s.planName}
                    {s.monthlyPriceCents != null ? ` · ${formatBRL(s.monthlyPriceCents)}/mês` : ""}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Desde {fmtDate(s.createdAt)}
                    {s.trialEndsAt ? ` · teste até ${fmtDate(s.trialEndsAt)}` : ""}
                    {s.currentPeriodEnd ? ` · período até ${fmtDate(s.currentPeriodEnd)}` : ""}
                    {s.failureCount > 0 ? ` · ${s.failureCount} falha(s)` : ""}
                  </p>
                </div>
                <div className="flex w-full min-w-0 flex-wrap gap-1.5 sm:w-auto sm:shrink-0">
                  <Badge
                    tone={
                      s.status === "active" ? "dark" : s.status === "past_due" ? "warn" : "muted"
                    }
                  >
                    {SAAS_LABEL[s.status] ?? s.status}
                  </Badge>
                  {s.status === "trialing" &&
                    s.trialEndsAt &&
                    new Date(s.trialEndsAt).getTime() <= in7Days && (
                      <Badge tone="warn">Teste vencendo</Badge>
                    )}
                </div>
              </div>
            </RowCard>
          ))}
        </div>
      </TabState>
    </section>
  );
}

function PaymentsTab() {
  const query = useQuery({
    queryKey: ["platform-admin-payments"],
    queryFn: fetchAdminPayments,
    retry: false,
  });
  const rows = query.data?.payments ?? [];
  const totals = query.data?.totals;
  return (
    <section className="space-y-3">
      {totals && rows.length > 0 && (
        <div className="grid grid-cols-3 gap-3">
          <Kpi compact label="Recebido" value={formatBRL(totals.receivedCents)} />
          <Kpi compact label="Pendente" value={formatBRL(totals.pendingCents)} />
          <Kpi compact label="Vencido" value={formatBRL(totals.overdueCents)} />
        </div>
      )}
      <TabState
        loading={query.isLoading}
        error={query.isError}
        empty={rows.length === 0}
        emptyTitle="Nenhum pagamento ainda"
        emptyText="A cobrança do SaaS ainda não está ativa, então não há cobranças do Agendaí aos estabelecimentos. Os pagamentos que cada estabelecimento recebe dos clientes dele ficam no Stripe dele."
      >
        <div className="space-y-3">
          {rows.map((p) => (
            <RowCard key={p.id}>
              <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1 basis-52">
                  <p className="truncate font-bold text-foreground">
                    {p.businessName} · {formatBRL(p.amountCents)}
                  </p>
                  <p className="truncate text-sm text-muted-foreground">
                    {p.billingType ?? "Cobrança"} · vencimento {fmtDate(p.dueDate)}
                    {p.paidAt ? ` · pago em ${fmtDate(p.paidAt)}` : ""}
                  </p>
                  {p.invoiceUrl && (
                    <a
                      href={p.invoiceUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-1 inline-flex min-h-[44px] items-center gap-1.5 text-sm font-semibold text-foreground"
                    >
                      Fatura <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                </div>
                <Badge
                  tone={
                    p.status === "received" || p.status === "confirmed"
                      ? "dark"
                      : p.status === "overdue"
                        ? "warn"
                        : "muted"
                  }
                >
                  {PAYMENT_LABEL[p.status] ?? p.status}
                </Badge>
              </div>
            </RowCard>
          ))}
        </div>
      </TabState>
    </section>
  );
}

function PlansTab() {
  const query = useQuery({
    queryKey: ["platform-admin-plans"],
    queryFn: fetchAdminPlans,
    retry: false,
  });
  const rows = query.data?.plans ?? [];
  return (
    <TabState
      loading={query.isLoading}
      error={query.isError}
      empty={rows.length === 0}
      emptyTitle="Nenhum plano cadastrado"
      emptyText="Os planos do Agendaí ainda não foram definidos. Quando forem criados, aparecem aqui com preço, trial e assinantes."
    >
      <div className="space-y-3">
        {rows.map((p) => (
          <RowCard key={p.id}>
            <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1 basis-52">
                <p className="truncate font-bold text-foreground">{p.name}</p>
                <p className="text-sm text-muted-foreground">
                  {formatBRL(p.monthlyPriceCents)}/mês
                  {p.annualPriceCents > 0 ? ` · ${formatBRL(p.annualPriceCents)}/ano` : ""}
                  {p.trialDays > 0 ? ` · ${p.trialDays} dia(s) de teste` : ""}
                </p>
                {p.description && (
                  <p className="mt-1 text-xs text-muted-foreground">{p.description}</p>
                )}
              </div>
              <div className="flex w-full min-w-0 flex-wrap gap-1.5 sm:w-auto sm:shrink-0">
                <Badge tone={p.isActive ? "dark" : "muted"}>
                  {p.isActive ? "Ativo" : "Inativo"}
                </Badge>
                <Badge>{`${p.subscribers} assinante(s)`}</Badge>
              </div>
            </div>
          </RowCard>
        ))}
      </div>
    </TabState>
  );
}

function HealthTab() {
  const query = useQuery({
    queryKey: ["platform-admin-health"],
    queryFn: fetchAdminHealth,
    retry: false,
  });
  const accounts = query.data?.stripeAccounts ?? [];
  const failures = query.data?.webhookFailures ?? [];
  return (
    <section className="space-y-6">
      <div className="space-y-3">
        <h2 className="text-base font-bold tracking-tight text-foreground">Stripe Connect</h2>
        <TabState
          loading={query.isLoading}
          error={query.isError}
          empty={accounts.length === 0}
          emptyTitle="Nenhuma conta Stripe conectada"
          emptyText="Nenhum estabelecimento conectou o Stripe ainda."
        >
          <div className="space-y-3">
            {accounts.map((a) => (
              <RowCard key={a.accountId}>
                <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 basis-52">
                    <p className="truncate font-bold text-foreground">{a.businessName}</p>
                    <p className="text-sm text-muted-foreground">
                      Cobranças {a.chargesEnabled ? "ativas" : "inativas"} · repasses{" "}
                      {a.payoutsEnabled ? "ativos" : "inativos"} · dados{" "}
                      {a.detailsSubmitted ? "enviados" : "pendentes"}
                    </p>
                    <p className="mt-1 break-all text-xs text-muted-foreground">
                      Conta {a.accountId} · conectado em {fmtDate(a.connectedAt)}
                    </p>
                    {a.pendingRequirements.length > 0 && (
                      <p className="mt-1 break-words text-xs text-muted-foreground">
                        Pendências: {a.pendingRequirements.join(", ")}
                      </p>
                    )}
                  </div>
                  <Badge
                    tone={
                      a.status === "active"
                        ? "dark"
                        : a.status === "restricted" || a.status === "disabled"
                          ? "warn"
                          : "muted"
                    }
                  >
                    {STRIPE_LABEL[a.status] ?? a.status}
                  </Badge>
                </div>
              </RowCard>
            ))}
          </div>
        </TabState>
      </div>
      <div className="space-y-3">
        <h2 className="text-base font-bold tracking-tight text-foreground">Webhooks com falha</h2>
        <TabState
          loading={query.isLoading}
          error={query.isError}
          empty={failures.length === 0}
          emptyTitle="Nenhum webhook com falha"
          emptyText="Todas as entregas recentes foram processadas."
        >
          <div className="space-y-3">
            {failures.map((w) => (
              <RowCard key={w.id}>
                <p className="min-w-0 break-words font-bold text-foreground">{w.type}</p>
                <p className="text-sm font-semibold text-muted-foreground">
                  {w.provider} · {w.status} · {w.attempts} tentativa(s) · {fmtDate(w.createdAt)}
                </p>
                {w.lastError && (
                  <p className="mt-1 break-words text-xs text-muted-foreground [overflow-wrap:anywhere]">
                    {w.lastError}
                  </p>
                )}
              </RowCard>
            ))}
          </div>
        </TabState>
      </div>
    </section>
  );
}

function AuditTab() {
  const query = useQuery({
    queryKey: ["platform-admin-audit"],
    queryFn: fetchAdminAudit,
    retry: false,
  });
  const rows = query.data?.entries ?? [];
  return (
    <TabState
      loading={query.isLoading}
      error={query.isError}
      empty={rows.length === 0}
      emptyTitle="Nenhuma ação registrada"
      emptyText="Quando existirem ações no admin (suspender, estender teste, editar plano), cada uma fica registrada aqui: quem fez, o quê, onde e quando."
    >
      <div className="space-y-3">
        {rows.map((e) => (
          <RowCard key={e.id}>
            <p className="min-w-0 break-words font-bold text-foreground">{e.action}</p>
            <p className="break-words text-sm text-muted-foreground">
              {e.adminEmail ?? "Admin"}
              {e.businessName ? ` · ${e.businessName}` : ""} · {fmtDate(e.createdAt)}
            </p>
            {Object.keys(e.details).length > 0 && (
              <p className="mt-1 break-all text-xs text-muted-foreground">
                {JSON.stringify(e.details).slice(0, 200)}
              </p>
            )}
          </RowCard>
        ))}
      </div>
    </TabState>
  );
}

function AdminsTab() {
  const query = useQuery({
    queryKey: ["platform-admin-admins"],
    queryFn: fetchAdminAdmins,
    retry: false,
  });
  const rows = query.data?.admins ?? [];
  return (
    <TabState
      loading={query.isLoading}
      error={query.isError}
      empty={rows.length === 0}
      emptyTitle="Nenhum admin registrado"
      emptyText="Nenhuma conta na tabela de admins da plataforma."
    >
      <div className="space-y-3">
        {rows.map((a, i) => (
          <RowCard key={`${a.email ?? "admin"}-${i}`}>
            <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1 basis-52">
                <p className="break-all font-bold leading-snug text-foreground">
                  {a.email ?? "Sem e-mail"}
                </p>
                <p className="text-sm text-muted-foreground">
                  Admin desde {fmtDate(a.createdAt)}
                  {a.createdBy ? ` · concedido por ${a.createdBy}` : ""}
                </p>
              </div>
              <Badge tone="dark">Admin da plataforma</Badge>
            </div>
          </RowCard>
        ))}
      </div>
    </TabState>
  );
}
