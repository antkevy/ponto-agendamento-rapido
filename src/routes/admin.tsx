import { privatePageMetadata } from "@/lib/page-metadata";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { AlertTriangle, Building2, ExternalLink, Search, ShieldCheck } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { formatBRL } from "@/lib/booking";
import {
  fetchAdminDetail,
  fetchAdminOverview,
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
          ? "inline-flex items-center rounded-full bg-foreground px-2.5 py-1 text-[11px] font-bold text-background"
          : tone === "warn"
            ? "inline-flex items-center rounded-full border border-foreground px-2.5 py-1 text-[11px] font-bold text-foreground"
            : "inline-flex items-center rounded-full bg-muted px-2.5 py-1 text-[11px] font-semibold text-muted-foreground"
      }
    >
      {children}
    </span>
  );
}

function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="ui-card rounded-[1.75rem] p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-bold tracking-tight text-foreground">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function Page() {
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

          <section>
            <div className="flex flex-wrap items-center gap-2">
              <label className="relative min-w-0 flex-1 basis-56">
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
                className="min-h-[44px] rounded-full border border-border bg-card px-3 text-sm font-semibold text-foreground"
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
                className="min-h-[44px] rounded-full border border-border bg-card px-3 text-sm font-semibold text-foreground"
              >
                <option value="todos">Stripe: todos</option>
                <option value="active">Ativo</option>
                <option value="onboarding">Configurando</option>
                <option value="restricted">Restrito</option>
                <option value="disabled">Desativado</option>
                <option value="sem_stripe">Sem Stripe</option>
              </select>
              <label className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-border bg-card px-3 text-sm font-semibold text-foreground">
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

          {data.webhookFailures.length > 0 && (
            <section className="ui-card rounded-[1.75rem] p-4 sm:p-5">
              <h2 className="text-base font-bold tracking-tight text-foreground">
                Webhooks com falha
              </h2>
              <ul className="mt-3 space-y-2">
                {data.webhookFailures.slice(0, 10).map((w) => (
                  <li key={w.id} className="min-w-0 text-sm">
                    <span className="font-semibold text-foreground">{w.type}</span>{" "}
                    <span className="text-muted-foreground">
                      · {w.status} · {w.attempts} tentativa(s) · {fmtDate(w.createdAt)}
                    </span>
                    {w.lastError && (
                      <span className="block truncate text-xs text-muted-foreground">
                        {w.lastError}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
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
      className="ui-card w-full rounded-[1.75rem] p-4 text-left transition-colors active:scale-[0.99] data-[selected]:border-foreground data-[selected]:ring-2 data-[selected]:ring-foreground"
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
        <div className="flex shrink-0 flex-wrap gap-1.5">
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
        <div className="min-w-0">
          <h2 className="truncate text-lg font-bold tracking-tight text-foreground">
            {e.businessName}
          </h2>
          <p className="truncate text-sm text-muted-foreground">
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
        <div className="rounded-3xl border border-border p-4">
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
        <div className="rounded-3xl border border-border p-4">
          <h3 className="text-sm font-bold text-foreground">Stripe Connect</h3>
          {detail.stripe ? (
            <>
              <p className="mt-1 text-sm text-muted-foreground">
                {STRIPE_LABEL[detail.stripe.status] ?? detail.stripe.status} · cobranças{" "}
                {detail.stripe.chargesEnabled ? "ativas" : "inativas"} · repasses{" "}
                {detail.stripe.payoutsEnabled ? "ativos" : "inativos"}
              </p>
              <p className="truncate text-xs text-muted-foreground">
                Conta {detail.stripe.accountId} · conectado em {fmtDate(detail.stripe.connectedAt)}
              </p>
              {pending.length > 0 && (
                <p className="mt-1 text-sm text-muted-foreground">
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
