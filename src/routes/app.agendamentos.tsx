import { privatePageMetadata } from "@/lib/page-metadata";
import { createFileRoute } from "@tanstack/react-router";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { AppShell } from "@/components/app-shell";
import { OnboardingCard } from "@/components/onboarding-card";
import { useMyProfessional } from "@/hooks/use-my-professional";
import { supabase } from "@/integrations/supabase/client";
import { db } from "@/lib/db-tables";
import {
  formatBRL,
  formatLongDate,
  formatTime,
  hourInTimeZone,
  weekdayInTimeZone,
  computeSlots,
  WEEKDAYS_PT_SHORT,
  zonedDateKey,
  zonedDayBounds,
  zonedTodayKey,
} from "@/lib/booking";
import type { AvailabilityRow, Block, BusySlot } from "@/lib/booking";
import { cn } from "@/lib/utils";
import {
  X,
  CheckCheck,
  Search,
  CalendarClock,
  CircleCheck,
  Phone,
  Mail,
  MessageSquare,
  Plus,
  RefreshCw,
  CalendarPlus,
  Tag,
  User,
  Users,
  MessageCircle,
  Pencil,
  Calendar,
  Info,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  StickyNote,
  Check,
  SlidersHorizontal,
  CalendarRange,
  Rows3,
} from "lucide-react";
import { displayPhoneBR, isValidPhoneBR } from "@/lib/phone";
import { ViewToggle } from "@/components/view-toggle";
import { useIsMobile } from "@/hooks/use-mobile";
import { APPOINTMENT_VIEWS, type ViewMode } from "@/lib/view-modes";
import {
  ApptDetailModal,
  STATUSES,
  StatusBadge,
  WeekCalendar,
  whatsAppMsg,
  whatsAppUrl,
  type Appt,
  type StatusFilter,
} from "@/components/appointments";
import { PhoneInput } from "@/components/phone-input";
import { Modal } from "@/components/modal";
import { EmptyState } from "@/components/empty-state";
import { StatCard } from "@/components/ui/stat-card";
import {
  UIButton,
  UIIconBubble,
  UIInput,
  UITextarea,
  UINotice,
  UISummaryRow,
} from "@/components/ui-kit";

export const Route = createFileRoute("/app/agendamentos")({
  head: () =>
    privatePageMetadata(
      "Agendamentos — Agendaí",
      "Consulte e gerencie os agendamentos e clientes do seu estabelecimento no Agendaí.",
    ),
  component: Page,
});

type Filter = "today" | "week" | "month" | "all";

const RANGES: { key: Filter; label: string }[] = [
  { key: "today", label: "Hoje" },
  { key: "week", label: "7 dias" },
  { key: "month", label: "30 dias" },
  { key: "all", label: "Todos" },
];

function Page() {
  const { data: pro, isLoading } = useMyProfessional();
  const [range, setRange] = useState<Filter>("week");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [search, setSearch] = useState("");
  // Filtragem/lista usam o valor adiado: digitar não re-renderiza a página
  // inteira (lista + calendário) a cada tecla.
  const deferredSearch = useDeferredValue(search);
  const [view, setView] = useState<ViewMode>("list");
  // Mobile: cards padrão + ícone calendário (semana). Sem lista/grade.
  // Desktop mantém as três visualizações.
  const isMobile = useIsMobile();
  const [mobileView, setMobileView] = useState<"grid" | "calendar">("grid");
  const effectiveView: ViewMode = isMobile ? mobileView : view;
  const [employeeFilter, setEmployeeFilter] = useState("all");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const { data: filterEmployees } = useQuery({
    queryKey: ["appt-new-employees", pro?.id],
    enabled: !!pro?.id,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from(db.funcionarios)
        .select("id, name")
        .eq("professional_id", pro!.id)
        .eq("is_active", true)
        .order("name");
      if (error) throw error;
      return data as { id: string; name: string }[];
    },
  });
  const activeFilters =
    (employeeFilter !== "all" ? 1 : 0) +
    (status !== "all" ? 1 : 0) +
    (range !== "week" ? 1 : 0);
  const [creating, setCreating] = useState(false);
  const [detail, setDetail] = useState<Appt | null>(null);
  const qc = useQueryClient();

  const timeZone = pro?.timezone ?? null;
  const {
    data: appts,
    refetch,
    isFetching,
    isLoading: apptsLoading,
    isError,
  } = useQuery({
    queryKey: ["appointments", pro?.id, range, timeZone],
    enabled: !!pro?.id,
    // Trocar período mantém dados anteriores até os novos chegarem.
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const todayKey = zonedTodayKey(timeZone);
      const [year, month, day] = todayKey.split("-").map(Number);
      // Intervalos calculados no fuso do profissional, não no do navegador.
      // "Todos" cobre 1 ano para trás e 1 ano para frente (paginação abaixo).
      const days =
        range === "today"
          ? 1
          : range === "week"
            ? 7
            : range === "month"
              ? 30
              : 730;
      const first =
        range === "all"
          ? new Date(Date.now() - 365 * 86400000)
          : zonedDayBounds(year, month, day, timeZone).start;
      const last = new Date(first.getTime() + days * 86400000);

      // Colunas explícitas e paginação evitam payload gigante/truncamento.
      const all: Appt[] = [];
      const PAGE = 1000;
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase
          .from(db.agendamentos)
          .select(
            "id, starts_at, ends_at, client_name, client_phone, client_email, service_snapshot_name, service_snapshot_price_cents, status, notes, employee_id",
          )
          .eq("professional_id", pro!.id)
          .gte("starts_at", first.toISOString())
          .lt("starts_at", last.toISOString())
          .order("starts_at", { ascending: range !== "all" })
          .range(from, from + PAGE - 1);
        if (error) throw error;
        const page = (data ?? []) as Appt[];
        all.push(...page);
        if (page.length < PAGE) break;
      }
      return all;
    },
  });

  const filtered = useMemo(() => {
    const list = (appts ?? []).filter(
      (a) =>
        (status === "all" || a.status === status) &&
        (employeeFilter === "all" || a.employee_id === employeeFilter),
    );
    const q = deferredSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (a) =>
        a.client_name.toLowerCase().includes(q) ||
        a.service_snapshot_name.toLowerCase().includes(q) ||
        (a.client_phone ?? "").includes(q) ||
        (a.client_email ?? "").toLowerCase().includes(q),
    );
  }, [appts, deferredSearch, status, employeeFilter]);

  const counts = useMemo(() => {
    const c = {
      all: filtered.length,
      confirmed: 0,
      completed: 0,
      cancelled: 0,
    };
    for (const a of filtered) {
      if (a.status === "confirmed") c.confirmed += 1;
      else if (a.status === "completed") c.completed += 1;
      else if (a.status === "cancelled") c.cancelled += 1;
    }
    return c;
  }, [filtered]);

  const periodLabel = RANGES.find((r) => r.key === range)?.label ?? "Período";

  const summary = useMemo(() => {
    const list = appts ?? [];
    // Limites do dia uma vez + comparação numérica, em vez de zonedDateKey
    // (Intl) por agendamento a cada mudança da lista.
    const [y, m, d] = zonedTodayKey(timeZone).split("-").map(Number);
    const { start, end } = zonedDayBounds(y, m, d, timeZone);
    const from = start.getTime();
    const until = end.getTime();
    const s = { today: 0, confirmed: 0, completed: 0, cancelled: 0 };
    for (const a of list) {
      const ts = new Date(a.starts_at).getTime();
      if (ts >= from && ts < until) s.today += 1;
      if (a.status === "confirmed") s.confirmed += 1;
      else if (a.status === "completed") s.completed += 1;
      else if (a.status === "cancelled") s.cancelled += 1;
    }
    return s;
  }, [appts, timeZone]);

  const update = useMutation({
    mutationFn: async ({
      id,
      ...patch
    }: { id: string } & Partial<Pick<Appt, "status" | "notes">>) => {
      const { error } = await supabase
        .from(db.agendamentos)
        .update(patch)
        .eq("id", id)
        .eq("professional_id", pro!.id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["appointments"] });
      qc.invalidateQueries({ queryKey: ["appt-calendar-week"] });
      qc.invalidateQueries({ queryKey: ["dashboard-stats"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const create = useMutation({
    mutationFn: async (v: NewAppointmentPayload) => {
      const { error, data } = await supabase
        .from(db.agendamentos)
        .insert({
          professional_id: pro!.id,
          service_id: v.service_id,
          employee_id: v.employee_id,
          itens_snapshot: v.itens_snapshot,
          starts_at: v.starts_at,
          ends_at: v.ends_at,
          client_name: v.client_name,
          client_phone: v.client_phone,
          client_email: v.client_email,
          notes: v.notes,
          status: "confirmed",
          service_snapshot_name: v.service_name,
          service_snapshot_price_cents: v.service_price_cents,
        })
        .select("starts_at")
        .single();
      if (error) throw error;
      return { starts_at: data?.starts_at ?? v.starts_at };
    },
    onSuccess: (result) => {
      const created = new Date(result.starts_at);
      const [year, month, day] = zonedTodayKey(timeZone).split("-").map(Number);
      const start = zonedDayBounds(year, month, day, timeZone).start;
      const days =
        range === "today"
          ? 1
          : range === "week"
            ? 7
            : range === "month"
              ? 30
              : 730;
      const rangeStart =
        range === "all" ? new Date(start.getTime() - 365 * 86400000) : start;
      const end = new Date(rangeStart.getTime() + days * 86400000);

      const insideCurrentRange = created >= rangeStart && created < end;
      if (!insideCurrentRange) {
        const monthEnd = new Date(start.getTime() + 30 * 86400000);
        if (created >= start && created < monthEnd) setRange("month");
        else setRange("all");
        setView("list");
      }
      if (status !== "all") setStatus("all");

      qc.invalidateQueries({ queryKey: ["appointments"] });
      qc.invalidateQueries({ queryKey: ["appt-calendar-week"] });
      qc.invalidateQueries({ queryKey: ["dashboard-stats"] });
      qc.invalidateQueries({ queryKey: ["appt-existing-clients"] });
      qc.invalidateQueries({ queryKey: ["appt-existing-fallback"] });
      setCreating(false);
      toast.success("Agendamento criado!");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const refresh = () => {
    void refetch();
    void qc.invalidateQueries({ queryKey: ["appointments"] });
    void qc.invalidateQueries({ queryKey: ["appt-calendar-week"] });
    void qc.invalidateQueries({ queryKey: ["dashboard-stats"] });
  };

  return (
    <AppShell
      title="Agendamentos"
      description="Agenda do período, próximos atendimentos e status de cada cliente."
    >
      {isLoading ? (
        <AgendamentosSkeleton />
      ) : !pro ? (
        <OnboardingCard />
      ) : (
        <>
          <div className="mb-3 flex items-center justify-end gap-2 lg:mb-4">
            <button
              type="button"
              onClick={refresh}
              disabled={isFetching}
              aria-busy={isFetching || undefined}
              aria-label="Atualizar agendamentos"
              title="Atualizar"
              className={cn(
                "grid min-h-[44px] min-w-[44px] place-items-center rounded-full border bg-card transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                isFetching
                  ? "border-border text-foreground disabled:opacity-100"
                  : "border-border text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-60",
              )}
            >
              <RefreshCw
                className={cn("h-4 w-4", isFetching && "animate-spin")}
              />
            </button>
            <button
              type="button"
              onClick={() => setCreating(true)}
              className="btn-brand inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 !rounded-full sm:flex-none"
            >
              <Plus className="h-4 w-4" /> Novo agendamento
            </button>
          </div>

          {/* KPIs: "Hoje" é o único destaque (petróleo); os demais são
              neutros, sem uma cor por status. */}
          <div className="mb-3 grid grid-cols-2 gap-3 lg:mb-4 lg:grid-cols-4">
            <div className="min-w-0 rounded-3xl bg-medal p-4 text-medal-foreground shadow-[var(--shadow-card)] sm:p-5">
              <div className="flex items-start justify-between gap-2">
                <span className="truncate text-xs font-medium text-medal-foreground/80 sm:text-[13px]">
                  Hoje
                </span>
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-medal-foreground/15 sm:h-9 sm:w-9">
                  <CalendarClock
                    className="h-[18px] w-[18px]"
                    strokeWidth={2}
                  />
                </span>
              </div>
              <p className="mt-1 truncate text-lg font-bold leading-tight tracking-tight tabular-nums min-[420px]:text-xl sm:mt-1.5 sm:text-2xl lg:text-[28px]">
                {summary.today}
              </p>
              <p className="mt-0.5 truncate text-[11px] text-medal-foreground/80 sm:mt-1 sm:text-xs">
                agendamentos hoje
              </p>
            </div>
            <StatCard
              icon={CheckCheck}
              label="Agendados"
              value={String(summary.confirmed)}
              hint={`no período (${periodLabel})`}
              tone="accent"
              className="rounded-3xl"
            />
            <StatCard
              icon={CircleCheck}
              label="Concluídos"
              value={String(summary.completed)}
              hint="atendimentos finalizados"
              tone="accent"
              className="rounded-3xl"
            />
            <StatCard
              icon={X}
              label="Cancelados"
              value={String(summary.cancelled)}
              hint={`no período (${periodLabel})`}
              tone="accent"
              className="rounded-3xl"
            />
          </div>

          <div className="stat-card mb-3 min-w-0 rounded-3xl p-3 sm:p-4 lg:mb-4">
            <div
              className="flex min-w-0 items-center gap-0.5 rounded-full border border-border bg-card p-1 sm:max-w-md sm:gap-1"
              role="group"
              aria-label="Período"
            >
              {RANGES.map((r) => (
                <button
                  key={r.key}
                  type="button"
                  onClick={() => setRange(r.key)}
                  aria-pressed={range === r.key}
                  data-selected={range === r.key}
                  className="min-h-[44px] min-w-0 flex-1 truncate rounded-full px-2 text-sm font-semibold text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[selected=true]:bg-medal data-[selected=true]:text-medal-foreground data-[selected=true]:hover:text-medal-foreground"
                >
                  {r.label}
                </button>
              ))}
            </div>

            <div className="mt-3 flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  aria-label="Buscar agendamentos"
                  placeholder="Buscar por cliente, serviço, telefone ou email..."
                  className="h-[44px] w-full min-w-0 rounded-full border border-border bg-background pl-10 pr-11 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch("")}
                    aria-label="Limpar busca"
                    className="absolute right-0.5 top-1/2 grid min-h-[44px] min-w-[44px] -translate-y-1/2 place-items-center rounded-full text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>

              <div className="flex min-w-0 items-center gap-2">
                <div className="relative hidden min-w-0 flex-1 sm:flex-none lg:block">
                  <span
                    aria-hidden="true"
                    className={`pointer-events-none absolute left-3.5 top-1/2 h-2 w-2 -translate-y-1/2 rounded-full ${STATUSES.find((st) => st.key === status)?.dotCls}`}
                  />
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as StatusFilter)}
                    aria-label="Filtrar por status"
                    className="h-[44px] w-full min-w-0 cursor-pointer appearance-none truncate rounded-full border border-border bg-background pl-8 pr-9 text-sm font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-ring sm:w-auto"
                  >
                    {STATUSES.map((st) => (
                      <option key={st.key} value={st.key}>
                        {st.label} ({counts[st.key]})
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                </div>
                <button
                  type="button"
                  onClick={() => setFiltersOpen((o) => !o)}
                  aria-expanded={filtersOpen}
                  className="relative inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-full border border-border bg-background px-4 text-sm font-semibold text-foreground lg:flex-none"
                >
                  <SlidersHorizontal className="h-4 w-4" /> Filtros
                  {activeFilters > 0 && (
                    <span className="grid h-5 min-w-5 place-items-center rounded-full bg-primary px-1 text-[11px] font-bold text-primary-foreground">
                      {activeFilters}
                    </span>
                  )}
                </button>
                <span className="flex shrink-0 items-center gap-0.5 rounded-full border border-border bg-card p-1 lg:hidden">
                  <button
                    type="button"
                    onClick={() => setMobileView("grid")}
                    aria-label="Visualizar em cards"
                    aria-pressed={mobileView === "grid"}
                    data-selected={mobileView === "grid" || undefined}
                    className="grid min-h-[40px] min-w-[40px] place-items-center rounded-full text-muted-foreground data-[selected]:bg-medal data-[selected]:text-medal-foreground"
                  >
                    <Rows3 className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setMobileView("calendar")}
                    aria-label="Visualizar em calendário"
                    aria-pressed={mobileView === "calendar"}
                    data-selected={mobileView === "calendar" || undefined}
                    className="grid min-h-[40px] min-w-[40px] place-items-center rounded-full text-muted-foreground data-[selected]:bg-medal data-[selected]:text-medal-foreground"
                  >
                    <CalendarRange className="h-4 w-4" />
                  </button>
                </span>
                <span className="hidden shrink-0 lg:block">
                  <ViewToggle
                    value={view}
                    onChange={setView}
                    availableViews={APPOINTMENT_VIEWS}
                  />
                </span>
              </div>
            </div>
          </div>

          {filtersOpen && (
            <div className="mt-3 grid min-w-0 grid-cols-1 gap-3 rounded-3xl border border-border bg-card p-4 sm:grid-cols-3">
              <label className="min-w-0 text-sm font-semibold text-foreground">
                Profissional
                <select
                  value={employeeFilter}
                  onChange={(e) => setEmployeeFilter(e.target.value)}
                  aria-label="Filtrar por profissional"
                  className="mt-1.5 h-[44px] w-full min-w-0 cursor-pointer truncate rounded-full border border-border bg-background px-3 text-sm font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                >
                  <option value="all">Todos os profissionais</option>
                  {(filterEmployees ?? []).map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="min-w-0 text-sm font-semibold text-foreground">
                Status
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as StatusFilter)}
                  aria-label="Filtrar por status"
                  className="mt-1.5 h-[44px] w-full min-w-0 cursor-pointer truncate rounded-full border border-border bg-background px-3 text-sm font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                >
                  {STATUSES.map((st) => (
                    <option key={st.key} value={st.key}>
                      {st.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="min-w-0 text-sm font-semibold text-foreground">
                Período
                <select
                  value={range}
                  onChange={(e) => setRange(e.target.value as Filter)}
                  aria-label="Filtrar por período"
                  className="mt-1.5 h-[44px] w-full min-w-0 cursor-pointer truncate rounded-full border border-border bg-background px-3 text-sm font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                >
                  {RANGES.map((r) => (
                    <option key={r.key} value={r.key}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </label>
              {activeFilters > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setEmployeeFilter("all");
                    setStatus("all");
                    setRange("week");
                  }}
                  className="min-h-[44px] justify-self-start px-2 text-sm font-semibold text-foreground hover:underline"
                >
                  Limpar filtros
                </button>
              )}
            </div>
          )}

          {isError && (
            <EmptyState
              variant="error"
              icon={CalendarClock}
              title="Não foi possível carregar os agendamentos"
              description="Os dados não vieram do servidor. Isso não significa agenda vazia."
              className="mb-3 rounded-3xl lg:mb-4"
              action={
                <button
                  type="button"
                  onClick={refresh}
                  className="min-h-[44px] rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground transition-opacity duration-150 hover:opacity-90"
                >
                  Tentar novamente
                </button>
              }
            />
          )}

          <div className="mb-3 flex items-center justify-between gap-3">
            <p className="min-w-0 truncate text-sm text-muted-foreground">
              {isError
                ? "—"
                : apptsLoading && !appts
                  ? "Carregando..."
                  : `${filtered.length} resultado${filtered.length === 1 ? "" : "s"} · ${periodLabel}`}
            </p>
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="min-h-[44px] shrink-0 px-2 text-sm font-medium text-foreground hover:underline"
              >
                Limpar busca
              </button>
            )}
          </div>

          {effectiveView === "calendar" ? (
            // Sem Reveal/animação de entrada: grade alta abaixo da dobra
            // armava opacity-0 + transição de 700ms a cada troca.
            <WeekCalendar
              proId={pro.id}
              status={status}
              employeeId={employeeFilter}
              search={deferredSearch}
              timeZone={timeZone}
              onSelect={setDetail}
            />
          ) : apptsLoading && !appts ? (
            <ApptsListSkeleton />
          ) : filtered.length === 0 ? (
            <EmptyState
              icon={CalendarClock}
              title={
                isError
                  ? "Erro ao carregar agendamentos"
                  : "Nenhum agendamento encontrado"
              }
              description={
                isError
                  ? "Não foi possível consultar seus agendamentos. Tente novamente."
                  : search || status !== "all"
                    ? "Nenhum resultado para a busca e os filtros atuais. Ajuste os filtros para ver mais."
                    : "Você ainda não tem agendamentos neste período. Crie o primeiro em poucos segundos."
              }
              variant={isError ? "error" : "default"}
              className="rounded-3xl"
              action={
                search || status !== "all" ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSearch("");
                      setStatus("all");
                    }}
                    className="btn-outline-brand inline-flex items-center gap-1 !rounded-full text-sm"
                  >
                    <X className="h-4 w-4" /> Limpar filtros
                  </button>
                ) : (
                  <div className="flex flex-col items-center justify-center gap-2 sm:flex-row">
                    <button
                      type="button"
                      onClick={() => setCreating(true)}
                      className="btn-brand inline-flex items-center gap-2 !rounded-full"
                    >
                      <Plus className="h-4 w-4" /> Criar agendamento
                    </button>
                    <button
                      type="button"
                      onClick={refresh}
                      disabled={isFetching}
                      className="btn-outline-brand inline-flex items-center gap-1 !rounded-full text-sm"
                    >
                      <RefreshCw className="h-4 w-4" /> Atualizar
                    </button>
                  </div>
                )
              }
            />
          ) : effectiveView === "list" ? (
            <ApptsList
              appts={filtered}
              businessName={pro.business_name}
              timeZone={timeZone}
              msgConfirmed={pro.msg_confirmed}
              msgCancelled={pro.msg_cancelled}
              onUpdateById={(id, st) => update.mutate({ id, status: st })}
              onDetail={setDetail}
            />
          ) : (
            <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {filtered.map((a) => (
                <ApptCard
                  key={a.id}
                  a={a}
                  businessName={pro.business_name}
                  timeZone={timeZone}
                  msgConfirmed={pro.msg_confirmed}
                  msgCancelled={pro.msg_cancelled}
                  onUpdate={(st) => update.mutate({ id: a.id, status: st })}
                  onDetail={() => setDetail(a)}
                />
              ))}
            </div>
          )}

          {creating && (
            <Modal onClose={() => setCreating(false)} size="xl" hideFooter>
              <NewAppointmentForm
                proId={pro.id}
                timeZone={pro.timezone}
                saving={create.isPending}
                onSubmit={(v) => create.mutate(v)}
                onClose={() => setCreating(false)}
              />
            </Modal>
          )}

          {detail && (
            <ApptDetailModal
              key={detail.id}
              a={detail}
              businessName={pro.business_name}
              msgConfirmed={pro.msg_confirmed}
              msgCancelled={pro.msg_cancelled}
              onClose={() => setDetail(null)}
              onUpdate={(st) => {
                update.mutate({ id: detail.id, status: st });
                setDetail(null);
              }}
              onSaveNotes={(notes) => {
                update.mutate({ id: detail.id, notes });
                setDetail((d) => (d ? { ...d, notes } : d));
              }}
            />
          )}
        </>
      )}
    </AppShell>
  );
}

function AgendamentosSkeleton() {
  return (
    <div role="status" aria-label="Carregando agendamentos" className="min-w-0">
      <div className="mb-3 flex justify-end gap-2 lg:mb-4">
        <div className="skeleton h-11 w-11 rounded-full" />
        <div className="skeleton h-11 w-44 rounded-full" />
      </div>
      <div className="mb-3 grid grid-cols-2 gap-3 lg:mb-4 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="stat-card min-w-0 rounded-3xl p-4 sm:p-5">
            <div className="skeleton h-4 w-20" />
            <div className="skeleton mt-2 h-7 w-16 sm:h-8" />
            <div className="skeleton mt-2 h-3 w-24" />
          </div>
        ))}
      </div>
      <div className="stat-card mb-3 min-w-0 rounded-3xl p-3 sm:p-4 lg:mb-4">
        <div className="skeleton h-11 w-full rounded-full sm:max-w-md" />
        <div className="skeleton mt-3 h-11 w-full rounded-full" />
      </div>
      <ApptsListSkeleton />
    </div>
  );
}

function ApptsListSkeleton() {
  return (
    <div
      className="stat-card min-w-0 rounded-3xl p-3 sm:p-4"
      aria-hidden="true"
    >
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className="flex items-center gap-3 py-3">
          <div className="skeleton h-10 w-10 shrink-0 rounded-full" />
          <div className="min-w-0 flex-1">
            <div className="skeleton h-4 w-36 max-w-full" />
            <div className="skeleton mt-2 h-3 w-48 max-w-full" />
          </div>
          <div className="skeleton h-6 w-16 shrink-0 rounded-full" />
        </div>
      ))}
    </div>
  );
}

function ApptsList({
  appts,
  businessName,
  timeZone,
  msgConfirmed,
  msgCancelled,
  onUpdateById,
  onDetail,
}: {
  appts: Appt[];
  businessName: string;
  timeZone?: string | null;
  msgConfirmed: string | null;
  msgCancelled: string | null;
  onUpdateById: (id: string, s: Appt["status"]) => void;
  onDetail: (a: Appt) => void;
}) {
  // Agrupamento por dia no fuso do estabelecimento, uma passagem só.
  const groups = useMemo(() => {
    const todayKey = zonedTodayKey(timeZone);
    const [y, m, d] = todayKey.split("-").map(Number);
    const tomorrowKey = zonedDateKey(
      new Date(zonedDayBounds(y, m, d, timeZone).end.getTime() + 12 * 3600000),
      timeZone,
    );
    const byDay = new Map<string, Appt[]>();
    for (const a of appts) {
      const key = zonedDateKey(new Date(a.starts_at), timeZone);
      const list = byDay.get(key);
      if (list) list.push(a);
      else byDay.set(key, [a]);
    }
    return [...byDay.entries()].map(([key, items]) => ({
      key,
      items,
      label:
        key === todayKey
          ? "Hoje"
          : key === tomorrowKey
            ? "Amanhã"
            : formatLongDate(new Date(items[0].starts_at), timeZone),
    }));
  }, [appts, timeZone]);

  return (
    <div className="min-w-0 space-y-3 lg:space-y-4">
      {groups.map((group) => (
        <section
          key={group.key}
          aria-label={`Agendamentos de ${group.label}`}
          className="stat-card min-w-0 overflow-hidden rounded-3xl"
        >
          <header className="flex items-center justify-between gap-3 px-3 pb-1 pt-3 sm:px-4 sm:pt-4">
            <h2 className="min-w-0 truncate text-sm font-semibold capitalize text-foreground">
              {group.label}
            </h2>
            <span className="shrink-0 rounded-full bg-muted px-2.5 py-1 text-[11px] font-semibold tabular-nums text-muted-foreground">
              {group.items.length}{" "}
              {group.items.length === 1 ? "horário" : "horários"}
            </span>
          </header>
          <ul className="divide-y divide-border">
            {group.items.map((a) => (
              <ApptRow
                key={a.id}
                a={a}
                businessName={businessName}
                timeZone={timeZone}
                msgConfirmed={msgConfirmed}
                msgCancelled={msgCancelled}
                onUpdate={(st) => onUpdateById(a.id, st)}
                onDetail={() => onDetail(a)}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function ApptRow({
  a,
  businessName,
  timeZone,
  msgConfirmed,
  msgCancelled,
  onUpdate,
  onDetail,
}: {
  a: Appt;
  businessName: string;
  timeZone?: string | null;
  msgConfirmed: string | null;
  msgCancelled: string | null;
  onUpdate: (s: Appt["status"]) => void;
  onDetail: () => void;
}) {
  const starts = new Date(a.starts_at).getTime();
  const confirmed = a.status === "confirmed";
  return (
    <li
      className={cn(
        "flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 sm:flex-nowrap sm:px-4",
        a.status === "cancelled" && "opacity-70",
      )}
    >
      <button
        type="button"
        onClick={onDetail}
        title="Ver detalhes"
        className="flex min-h-[44px] min-w-0 flex-1 items-center gap-3 rounded-2xl text-left transition-colors duration-150 hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span
          aria-hidden="true"
          className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-muted text-sm font-bold text-foreground"
        >
          {a.client_name ? a.client_name.charAt(0).toUpperCase() : "?"}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate text-sm font-semibold text-foreground">
              {a.client_name}
            </span>
            {a.notes && (
              <StickyNote
                className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                aria-label="Tem observação"
              />
            )}
          </span>
          <span className="mt-0.5 block truncate text-xs text-muted-foreground">
            {a.service_snapshot_name}
            {a.client_phone ? ` · ${displayPhoneBR(a.client_phone)}` : ""}
          </span>
          <span className="mt-1.5 block sm:hidden">
            <StatusBadge status={a.status} />
          </span>
        </span>
      </button>

      <div className="flex shrink-0 flex-col items-end gap-1">
        <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-semibold tabular-nums text-foreground">
          {formatTime(new Date(a.starts_at), timeZone)}
        </span>
        <span className="text-sm font-semibold tabular-nums text-foreground">
          {formatBRL(a.service_snapshot_price_cents)}
        </span>
      </div>

      <span className="hidden shrink-0 sm:block">
        <StatusBadge status={a.status} />
      </span>

      <div className="flex w-full shrink-0 items-center justify-end gap-1 sm:w-auto">
        <button
          type="button"
          onClick={() => {
            const msg = whatsAppMsg(
              a,
              businessName,
              a.status,
              msgConfirmed,
              msgCancelled,
            );
            window.open(
              `${whatsAppUrl(a.client_phone)}${msg ? `?text=${encodeURIComponent(msg)}` : ""}`,
              "_blank",
            );
          }}
          aria-label={`Enviar mensagem para ${a.client_name}`}
          title="Mensagem"
          className="grid min-h-[44px] min-w-[44px] place-items-center rounded-full text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <MessageSquare className="h-4 w-4" />
        </button>
        {confirmed && starts <= Date.now() && (
          <button
            type="button"
            onClick={() => onUpdate("completed")}
            aria-label={`Concluir agendamento de ${a.client_name}`}
            title="Concluir"
            className="grid min-h-[44px] min-w-[44px] place-items-center rounded-full text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <CheckCheck className="h-4 w-4" />
          </button>
        )}
        {confirmed && starts > Date.now() && (
          <button
            type="button"
            onClick={() => {
              if (confirm("Cancelar este agendamento?")) onUpdate("cancelled");
            }}
            aria-label={`Cancelar agendamento de ${a.client_name}`}
            title="Cancelar"
            className="grid min-h-[44px] min-w-[44px] place-items-center rounded-full text-muted-foreground transition-colors duration-150 hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
    </li>
  );
}

function ApptCard({
  a,
  businessName,
  timeZone,
  msgConfirmed,
  msgCancelled,
  onUpdate,
  onDetail,
}: {
  a: Appt;
  businessName: string;
  timeZone?: string | null;
  msgConfirmed: string | null;
  msgCancelled: string | null;
  onUpdate: (s: Appt["status"]) => void;
  onDetail: () => void;
}) {
  return (
    <div
      className={cn(
        "stat-card flex min-w-0 flex-col gap-2 rounded-3xl p-4",
        a.status === "cancelled" && "opacity-70",
      )}
    >
      <div className="flex min-w-0 items-start gap-3">
        <span
          aria-hidden="true"
          className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-muted text-sm font-bold text-foreground"
        >
          {a.client_name ? a.client_name.charAt(0).toUpperCase() : "?"}
        </span>
        <button
          type="button"
          onClick={onDetail}
          title="Ver detalhes"
          className="min-w-0 flex-1 rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="block truncate text-sm font-semibold text-foreground sm:text-base">
            {a.client_name}
          </span>
          <span className="mt-0.5 block truncate text-xs text-muted-foreground sm:text-sm">
            {a.service_snapshot_name}
          </span>
        </button>
        <StatusBadge status={a.status} />
      </div>

      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-semibold tabular-nums text-foreground">
          {new Date(a.starts_at).toLocaleDateString("pt-BR", {
            weekday: "short",
            day: "2-digit",
            month: "short",
          })}{" "}
          · {formatTime(new Date(a.starts_at), timeZone)}
        </span>
        <span className="text-sm font-semibold tabular-nums text-foreground">
          {formatBRL(a.service_snapshot_price_cents)}
        </span>
      </div>

      <p className="inline-flex min-w-0 items-center gap-1 truncate text-xs text-muted-foreground">
        <Phone className="h-3 w-3 shrink-0" /> {displayPhoneBR(a.client_phone)}
      </p>
      {a.client_email && (
        <p className="inline-flex min-w-0 items-center gap-1 truncate text-xs text-muted-foreground">
          <Mail className="h-3 w-3 shrink-0" /> {a.client_email}
        </p>
      )}
      {a.notes && (
        <p
          className="inline-flex min-w-0 items-center gap-1 truncate text-xs text-muted-foreground"
          title={a.notes}
        >
          <StickyNote className="h-3 w-3 shrink-0" /> {a.notes}
        </p>
      )}

      <div className="mt-auto flex flex-wrap gap-2 pt-2">
        <button
          type="button"
          onClick={() => {
            const msg = whatsAppMsg(
              a,
              businessName,
              a.status,
              msgConfirmed,
              msgCancelled,
            );
            window.open(
              `${whatsAppUrl(a.client_phone)}${msg ? `?text=${encodeURIComponent(msg)}` : ""}`,
              "_blank",
            );
          }}
          className="btn-outline-brand inline-flex flex-1 items-center justify-center gap-1 !rounded-full text-sm"
          title="Mensagem"
        >
          <MessageSquare className="h-4 w-4 shrink-0" />
          <span className="max-sm:sr-only">Mensagem</span>
        </button>
        {a.status === "confirmed" && <Actions onUpdate={onUpdate} />}
      </div>
    </div>
  );
}

function Actions({ onUpdate }: { onUpdate: (s: Appt["status"]) => void }) {
  return (
    <div className="flex shrink-0 gap-2">
      <button
        type="button"
        onClick={() => onUpdate("completed")}
        className="btn-outline-brand inline-flex items-center gap-1 !rounded-full text-sm"
      >
        <CheckCheck className="h-4 w-4" />
        <span className="max-sm:sr-only">Concluir</span>
      </button>
      <button
        type="button"
        onClick={() => {
          if (confirm("Cancelar este agendamento?")) onUpdate("cancelled");
        }}
        className="btn-outline-brand inline-flex items-center gap-1 !rounded-full text-sm text-destructive"
      >
        <X className="h-4 w-4" />
        <span className="max-sm:sr-only">Cancelar</span>
      </button>
    </div>
  );
}

type ServiceOption = {
  id: string;
  name: string;
  duration_minutes: number;
  price_cents: number;
};

type ClientOption = {
  key: string;
  name: string;
  phone: string;
  email: string | null;
};

type SnapshotItem = {
  tipo: "servico" | "produto" | "plano";
  id: string;
  nome: string;
  preco_cents: number;
};

type NewAppointmentPayload = {
  service_id: string;
  service_name: string;
  service_price_cents: number;
  employee_id: string | null;
  itens_snapshot: SnapshotItem[];
  starts_at: string;
  ends_at: string;
  client_name: string;
  client_phone: string;
  client_email: string | null;
  notes: string | null;
};

function NewAppointmentForm({
  proId,
  timeZone,
  saving,
  onSubmit,
  onClose,
}: {
  proId: string;
  timeZone?: string | null;
  saving: boolean;
  onSubmit: (v: NewAppointmentPayload) => void;
  onClose: () => void;
}) {
  const [selectedServices, setSelectedServices] = useState<ServiceOption[]>([]);
  const [clientMode, setClientMode] = useState<"new" | "existing">("new");
  const [clientKey, setClientKey] = useState("");
  const [clientName, setClientName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [slot, setSlot] = useState<Date | null>(null);
  const [employeeId, setEmployeeId] = useState("");
  const [notes, setNotes] = useState("");

  const { data: services, isLoading: servicesLoading } = useQuery({
    queryKey: ["appt-new-services", proId],
    enabled: !!proId,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from(db.servicos)
        .select("id, name, duration_minutes, price_cents")
        .eq("professional_id", proId)
        .eq("is_active", true)
        .order("name");
      if (error) throw error;
      return data as ServiceOption[];
    },
  });

  const { data: employees, isLoading: employeesLoading } = useQuery({
    queryKey: ["appt-new-employees", proId],
    enabled: !!proId,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from(db.funcionarios)
        .select("id, name")
        .eq("professional_id", proId)
        .eq("is_active", true)
        .order("name");
      if (error) throw error;
      return data as { id: string; name: string }[];
    },
  });

  // Profissional obrigatório: com um só cadastrado, já vem selecionado.
  useEffect(() => {
    if (employees && employees.length === 1) setEmployeeId(employees[0].id);
  }, [employees]);

  const { data: existingClients } = useQuery({
    queryKey: ["appt-existing-clients", proId],
    enabled: !!proId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from(db.clientes)
        .select("id, name, phone, email")
        .eq("professional_id", proId)
        .order("name");
      if (error) throw error;
      return (data ?? []).map((c) => ({
        key: c.id,
        name: c.name,
        phone: c.phone,
        email: c.email,
      }));
    },
  });

  const { data: existingFallback } = useQuery({
    queryKey: ["appt-existing-fallback", proId],
    enabled: !!proId && !!existingClients && existingClients.length === 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from(db.agendamentos)
        .select("client_name, client_phone, client_email")
        .eq("professional_id", proId)
        .order("starts_at", { ascending: false })
        .limit(2000);
      if (error) throw error;
      const seen = new Set<string>();
      const rows: ClientOption[] = [];
      for (const a of data ?? []) {
        const p = a.client_phone;
        if (p && !seen.has(p)) {
          seen.add(p);
          rows.push({
            key: `fallback-${p}`,
            name: a.client_name,
            phone: p,
            email: a.client_email,
          });
        }
      }
      return rows.sort((x, y) => x.name.localeCompare(y.name));
    },
  });

  const clientOptions = useMemo(() => {
    if (existingClients && existingClients.length > 0) return existingClients;
    return existingFallback ?? [];
  }, [existingClients, existingFallback]);

  const totalDuration = useMemo(
    () => selectedServices.reduce((a, s) => a + s.duration_minutes, 0),
    [selectedServices],
  );
  const totalPrice = useMemo(
    () => selectedServices.reduce((a, s) => a + s.price_cents, 0),
    [selectedServices],
  );
  const combinedName = useMemo(
    () => selectedServices.map((s) => s.name).join(" + "),
    [selectedServices],
  );
  const selectedClient =
    clientMode === "existing"
      ? clientOptions.find((c) => c.key === clientKey)
      : null;
  const when = slot;
  const finalNamePreview =
    clientMode === "existing"
      ? (selectedClient?.name ?? "")
      : clientName.trim();
  const endTimeLabel =
    totalDuration > 0 && when
      ? formatTime(new Date(when.getTime() + totalDuration * 60000), timeZone)
      : "—";

  const summaryCard =
    selectedServices.length > 0 ? (
      <div className="stat-card min-w-0 rounded-3xl p-4 sm:p-5 space-y-3">
        <div className="space-y-2">
          {selectedServices.map((s) => (
            <UISummaryRow
              key={s.id}
              icon={Tag}
              sub={`${formatBRL(s.price_cents)} · ${s.duration_minutes} min`}
            >
              {s.name}
            </UISummaryRow>
          ))}
        </div>
        <UISummaryRow
          icon={Calendar}
          sub={
            when
              ? `às ${formatTime(when, timeZone)} · até ${endTimeLabel}`
              : undefined
          }
        >
          <span className="first-letter:uppercase">
            {when ? formatLongDate(when, timeZone) : "Data a definir"}
          </span>
        </UISummaryRow>
        <UISummaryRow icon={User}>
          {finalNamePreview || "Cliente a definir"}
        </UISummaryRow>
        <div className="pt-3 border-t border-border flex items-center justify-between gap-3">
          <span className="text-sm font-semibold text-muted-foreground">
            Total · {totalDuration} min
          </span>
          <span className="text-2xl font-bold tracking-tight tabular-nums text-foreground">
            {formatBRL(totalPrice)}
          </span>
        </div>
      </div>
    ) : null;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (selectedServices.length === 0) {
          toast.error("Selecione ao menos um serviço.");
          return;
        }
        if (!employeeId) {
          toast.error(
            (employees ?? []).length === 0
              ? "Cadastre um profissional na Equipe para poder agendar."
              : "Selecione o profissional responsável.",
          );
          return;
        }
        const client =
          clientMode === "existing"
            ? clientOptions.find((c) => c.key === clientKey)
            : null;
        if (clientMode === "existing" && !client) {
          toast.error("Selecione um cliente existente.");
          return;
        }
        const finalName = client ? client.name : clientName.trim();
        const finalPhone = client ? client.phone : phone;
        const finalEmail = client ? client.email : email.trim() || null;
        if (finalName.length < 2) {
          toast.error("Informe o nome do cliente.");
          return;
        }
        if (!isValidPhoneBR(finalPhone)) {
          toast.error("Telefone incompleto. Use (XX) XXXXX-XXXX.");
          return;
        }
        if (!slot) {
          toast.error("Escolha uma data e horário disponíveis.");
          return;
        }
        const start = slot;
        const ends = new Date(start.getTime() + totalDuration * 60000);
        onSubmit({
          service_id: selectedServices[0].id,
          service_name: combinedName,
          service_price_cents: totalPrice,
          employee_id: employeeId,
          itens_snapshot: selectedServices.slice(1).map((s) => ({
            tipo: "servico",
            id: s.id,
            nome: s.name,
            preco_cents: s.price_cents,
          })),
          starts_at: start.toISOString(),
          ends_at: ends.toISOString(),
          client_name: finalName,
          client_phone: finalPhone,
          client_email: finalEmail,
          notes: notes.trim() || null,
        });
      }}
      className="flex flex-col min-h-full -m-5 p-5 sm:-m-6 sm:p-6 lg:m-0 lg:p-0 lg:h-full"
    >
      <header className="flex items-center justify-between gap-3 mb-5 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <UIIconBubble icon={CalendarPlus} />
          <div className="min-w-0">
            <h2 className="text-xl font-bold tracking-tight text-foreground">
              Novo agendamento
            </h2>
            <p className="text-sm text-muted-foreground">
              Marque um horário para um cliente.
            </p>
          </div>
        </div>
      </header>

      <div className="flex-1 min-h-0 grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px] lg:overflow-visible lg:gap-10">
        <div className="space-y-6 min-h-0 lg:space-y-6 lg:overflow-y-auto lg:overflow-x-hidden overscroll-contain scrollbar-slim lg:pr-3">
          <section className="space-y-3">
            <SectionLabel>
              Serviços ({selectedServices.length}
              {selectedServices.length > 0 ? ` · ${totalDuration} min` : ""})
            </SectionLabel>
            <div className="grid gap-2 sm:grid-cols-2">
              {(services ?? []).map((s) => {
                const isSelected = selectedServices.some((x) => x.id === s.id);
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => {
                      setSelectedServices((prev) =>
                        isSelected
                          ? prev.filter((x) => x.id !== s.id)
                          : [...prev, s],
                      );
                      setSlot(null);
                    }}
                    aria-pressed={isSelected}
                    className={cn(
                      "flex min-w-0 items-center justify-between gap-3 rounded-2xl border p-3 text-left transition-colors duration-150 min-h-[56px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      isSelected
                        ? "border-medal bg-medal/[0.06] ring-1 ring-inset ring-medal"
                        : "border-border bg-card hover:bg-muted/60",
                    )}
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold">
                        {s.name}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {formatBRL(s.price_cents)} · {s.duration_minutes} min
                      </span>
                    </span>
                    <span
                      className={cn(
                        "grid h-6 w-6 shrink-0 place-items-center rounded-full border transition-colors",
                        isSelected
                          ? "border-medal bg-medal text-medal-foreground"
                          : "border-border text-transparent",
                      )}
                      aria-hidden="true"
                    >
                      <Check className="h-4 w-4" />
                    </span>
                  </button>
                );
              })}
            </div>
            {!servicesLoading && (services ?? []).length === 0 && (
              <UINotice icon={Info} title="Nenhum serviço ativo">
                Crie um serviço no Catálogo para poder agendar.
              </UINotice>
            )}
          </section>

          <section className="space-y-2">
            <SectionLabel>Profissional responsável</SectionLabel>
            {!employeesLoading && (employees ?? []).length === 0 ? (
              <UINotice icon={Info} title="Nenhum profissional cadastrado">
                Cadastre um profissional na Equipe para poder criar
                agendamentos.
              </UINotice>
            ) : (
              <span className="ui-field">
                <User className="ui-field-icon" />
                <select
                  required
                  value={employeeId}
                  onChange={(e) => setEmployeeId(e.target.value)}
                  aria-label="Profissional responsável"
                  className="ui-field-input pl-11"
                >
                  <option value="">Selecione o profissional...</option>
                  {(employees ?? []).map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </select>
              </span>
            )}
          </section>

          <section className="space-y-3">
            <SectionLabel>Cliente</SectionLabel>
            <div
              className="grid grid-cols-2 gap-1 rounded-full border border-border bg-card p-1"
              role="group"
              aria-label="Tipo de cliente"
            >
              <button
                type="button"
                onClick={() => {
                  setClientMode("new");
                  setClientKey("");
                }}
                className={cn(
                  "min-h-[44px] rounded-full text-sm font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  clientMode === "new"
                    ? "bg-medal text-medal-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                Cliente novo
              </button>
              <button
                type="button"
                onClick={() => setClientMode("existing")}
                className={cn(
                  "min-h-[44px] rounded-full text-sm font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  clientMode === "existing"
                    ? "bg-medal text-medal-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                Já cadastrado
              </button>
            </div>

            {clientMode === "existing" ? (
              <>
                <span className="ui-field">
                  <Users className="ui-field-icon" />
                  <select
                    required
                    value={clientKey}
                    onChange={(e) => {
                      const key = e.target.value;
                      setClientKey(key);
                      const c = clientOptions.find((o) => o.key === key);
                      if (c) {
                        setClientName(c.name);
                        setPhone(c.phone);
                        setEmail(c.email ?? "");
                      }
                    }}
                    className="ui-field-input pl-11"
                  >
                    <option value="">Selecione um cliente...</option>
                    {clientOptions.map((c) => (
                      <option key={c.key} value={c.key}>
                        {c.name} · {displayPhoneBR(c.phone)}
                      </option>
                    ))}
                  </select>
                </span>
                {selectedClient && (
                  <div className="flex min-w-0 items-center gap-3 rounded-2xl border border-border bg-muted/50 p-2.5">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-muted text-sm font-bold text-foreground">
                      {selectedClient.name
                        ? selectedClient.name.charAt(0).toUpperCase()
                        : "?"}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-foreground truncate">
                        {selectedClient.name}
                      </p>
                      <p className="text-xs text-muted-foreground truncate">
                        {displayPhoneBR(selectedClient.phone)}
                        {selectedClient.email
                          ? ` · ${selectedClient.email}`
                          : ""}
                      </p>
                    </div>
                  </div>
                )}
                {clientOptions.length === 0 && (
                  <UINotice icon={Info} title="Nenhum cliente cadastrado">
                    Escolha "Cliente novo" — o cliente é cadastrado
                    automaticamente ao agendar.
                  </UINotice>
                )}
              </>
            ) : (
              <div className="space-y-3">
                <UIInput
                  label="Nome completo"
                  icon={User}
                  required
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                  autoComplete="name"
                  placeholder="Ex.: Maria Silva"
                />
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block">
                    <span className="block text-sm font-semibold text-foreground mb-2">
                      WhatsApp
                    </span>
                    <span className="ui-field">
                      <MessageCircle className="ui-field-icon" />
                      <PhoneInput
                        value={phone}
                        onChange={setPhone}
                        className="ui-field-input pl-11"
                      />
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
                    placeholder="cliente@email.com"
                  />
                </div>
              </div>
            )}
          </section>

          <section className="space-y-3">
            <SectionLabel>Data e hora</SectionLabel>
            <AvailabilityPicker
              proId={proId}
              timeZone={timeZone}
              durationMinutes={totalDuration}
              selectedSlot={slot}
              onPick={setSlot}
            />
            {totalDuration > 0 && (
              <p className="text-xs text-muted-foreground">
                {totalDuration} min totais · término às {endTimeLabel}
              </p>
            )}
          </section>

          <UITextarea
            label="Observações (opcional)"
            icon={Pencil}
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Alguma preferência ou observação?"
          />
        </div>

        {summaryCard && (
          <aside className="hidden lg:block">{summaryCard}</aside>
        )}
      </div>

      {summaryCard && (
        <div className="mt-5 lg:hidden shrink-0">{summaryCard}</div>
      )}

      <footer className="mt-5 sticky bottom-0 -mx-5 sm:-mx-6 px-5 sm:px-6 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-background border-t border-border shrink-0">
        <div className="flex gap-3">
          <UIButton
            type="button"
            variant="outline"
            className="flex-1 !rounded-full"
            onClick={onClose}
          >
            Cancelar
          </UIButton>
          <UIButton
            type="submit"
            className="flex-[1.6] !rounded-full"
            icon={CalendarPlus}
            disabled={saving}
          >
            {saving ? "Salvando..." : "Confirmar"}
          </UIButton>
        </div>
      </footer>
    </form>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
      {children}
    </p>
  );
}

function AvailabilityPicker({
  proId,
  timeZone,
  durationMinutes,
  selectedSlot,
  onPick,
}: {
  proId: string;
  timeZone?: string | null;
  durationMinutes: number;
  selectedSlot: Date | null;
  onPick: (d: Date | null) => void;
}) {
  const [monthStart, setMonthStart] = useState(() => {
    const d = new Date();
    d.setDate(1);
    d.setHours(0, 0, 0, 0);
    return d;
  });
  const [selectedDay, setSelectedDay] = useState<Date | null>(() =>
    selectedSlot ? new Date(selectedSlot) : null,
  );

  const { data: proAvail, isLoading: loadingAvail } = useQuery({
    queryKey: ["appt-avail", proId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from(db.horarios)
        .select("*")
        .eq("professional_id", proId);
      if (error) throw error;
      return data as AvailabilityRow[];
    },
  });

  const rangeStart = monthStart;
  const rangeEnd = useMemo(() => {
    const d = new Date(monthStart);
    d.setMonth(d.getMonth() + 1);
    return d;
  }, [monthStart]);

  const { data: proBlocks } = useQuery({
    queryKey: ["appt-blocks", proId, monthStart.toISOString()],
    queryFn: async () => {
      const { data, error } = await supabase
        .from(db.bloqueios)
        .select("starts_at,ends_at")
        .eq("professional_id", proId)
        .lt("starts_at", rangeEnd.toISOString())
        .gt("ends_at", rangeStart.toISOString());
      if (error) throw error;
      return data as Block[];
    },
  });

  const { data: busy, isLoading: loadingBusy } = useQuery({
    queryKey: ["appt-busy", proId, selectedDay?.toISOString()],
    enabled: !!selectedDay,
    queryFn: async () => {
      const from = new Date(selectedDay!);
      from.setHours(0, 0, 0, 0);
      const to = new Date(from);
      to.setDate(to.getDate() + 1);
      const { data, error } = await supabase.rpc("get_busy_slots", {
        _professional_id: proId,
        _from: from.toISOString(),
        _to: to.toISOString(),
      });
      if (error) throw error;
      return (data as BusySlot[]) ?? [];
    },
  });

  const today = useMemo(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  }, []);

  const daysGrid = useMemo(() => {
    const first = new Date(monthStart);
    const startWeekday = first.getDay();
    const cells: Array<Date | null> = [];
    for (let i = 0; i < startWeekday; i++) cells.push(null);
    const end = new Date(monthStart);
    end.setMonth(end.getMonth() + 1);
    for (let d = new Date(first); d < end; d.setDate(d.getDate() + 1))
      cells.push(new Date(d));
    while (cells.length % 7 !== 0) cells.push(null);
    return cells;
  }, [monthStart]);

  const dayHasAvailability = (day: Date) =>
    !!proAvail &&
    proAvail.some((r) => r.weekday === weekdayInTimeZone(day, timeZone));

  const canGoPrev =
    monthStart > new Date(today.getFullYear(), today.getMonth(), 1);

  const slots = useMemo(() => {
    if (!selectedDay || !proAvail || !proBlocks || !busy) return [];
    if (durationMinutes <= 0) return [];
    return computeSlots({
      day: selectedDay,
      serviceDurationMinutes: durationMinutes,
      availability: proAvail,
      blocks: proBlocks,
      busy,
      timeZone,
    });
  }, [selectedDay, proAvail, proBlocks, busy, durationMinutes, timeZone]);

  if (durationMinutes <= 0) {
    return (
      <p className="text-sm text-muted-foreground">
        Escolha um serviço para ver os horários disponíveis.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      {loadingAvail ? (
        <div className="skeleton h-40" />
      ) : !proAvail || proAvail.length === 0 ? (
        <UINotice icon={Info} title="Sem horários de funcionamento">
          Defina os horários em Disponibilidade para poder agendar.
        </UINotice>
      ) : (
        <>
          <div className="stat-card min-w-0 rounded-3xl p-3 sm:p-4">
            <div className="flex items-center justify-between mb-3">
              <button
                type="button"
                onClick={() => {
                  const d = new Date(monthStart);
                  d.setMonth(d.getMonth() - 1);
                  setMonthStart(d);
                }}
                disabled={!canGoPrev}
                aria-label="Mês anterior"
                className="grid min-h-[44px] min-w-[44px] place-items-center rounded-full text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="font-semibold capitalize">
                {monthStart.toLocaleDateString("pt-BR", {
                  month: "long",
                  year: "numeric",
                })}
              </span>
              <button
                type="button"
                onClick={() => {
                  const d = new Date(monthStart);
                  d.setMonth(d.getMonth() + 1);
                  setMonthStart(d);
                }}
                aria-label="Próximo mês"
                className="grid min-h-[44px] min-w-[44px] place-items-center rounded-full text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-7 gap-1 text-center text-xs text-muted-foreground mb-1">
              {WEEKDAYS_PT_SHORT.map((w) => (
                <span key={w}>{w}</span>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1">
              {daysGrid.map((d, i) => {
                if (!d) return <div key={i} />;
                const past = d < today;
                const canSelect = !past && dayHasAvailability(d);
                const selected =
                  selectedDay &&
                  d.toDateString() === selectedDay.toDateString();
                const isToday = d.toDateString() === today.toDateString();
                return (
                  <button
                    key={i}
                    type="button"
                    disabled={!canSelect}
                    onClick={() => {
                      setSelectedDay(d);
                      onPick(null);
                    }}
                    data-selected={selected || undefined}
                    data-today={isToday || undefined}
                    className="h-11 w-full min-w-0 rounded-full text-sm font-medium tabular-nums text-foreground transition-colors duration-150 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-30 data-[today]:ring-1 data-[today]:ring-border data-[selected]:!bg-medal data-[selected]:!text-medal-foreground data-[selected]:ring-0"
                  >
                    {d.getDate()}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            {!selectedDay ? (
              <p className="text-sm text-muted-foreground">
                Selecione uma data no calendário para ver os horários
                disponíveis.
              </p>
            ) : loadingBusy ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} className="skeleton h-11" />
                ))}
              </div>
            ) : slots.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Nenhum horário livre nesse dia. Tente outro.
              </p>
            ) : (
              <div className="space-y-5">
                {[
                  { label: "Manhã", from: 6, to: 12 },
                  { label: "Tarde", from: 12, to: 18 },
                  { label: "Noite", from: 18, to: 24 },
                ].map(({ label, from, to }) => {
                  const periodSlots = slots.filter((s) => {
                    const h = hourInTimeZone(s, timeZone);
                    return h >= from && h < to;
                  });
                  if (periodSlots.length === 0) return null;
                  return (
                    <div key={label}>
                      <div className="flex items-center gap-2 mb-2">
                        <span className="h-px w-4 bg-border" />
                        <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                          {label}
                        </h4>
                        <span className="h-px flex-1 bg-border" />
                      </div>
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                        {periodSlots.map((s) => (
                          <button
                            key={s.toISOString()}
                            type="button"
                            onClick={() => {
                              setSelectedDay(s);
                              onPick(s);
                            }}
                            data-selected={
                              selectedSlot?.getTime() === s.getTime()
                            }
                            className="chip min-w-0 !rounded-full tabular-nums data-[selected=true]:!border-medal data-[selected=true]:!bg-medal data-[selected=true]:!text-medal-foreground"
                          >
                            {formatTime(s, timeZone)}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
