import { privatePageMetadata } from "@/lib/page-metadata";
import { createFileRoute } from "@tanstack/react-router";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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
  WEEKDAYS_PT,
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
  Clock,
  StickyNote,
  Check,
  SlidersHorizontal,
  CalendarRange,
  Rows3,
  List,
  Link2,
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
import { SheetSelect } from "@/components/sheet-select";
import { EmptyState } from "@/components/empty-state";
import {
  UIButton,
  UIIconBubble,
  UIInput,
  UITextarea,
  UINotice,
  UISummaryRow,
} from "@/components/ui-kit";

export const Route = createFileRoute("/app/agendamentos")({
  // ?novo=true abre direto o formulário (botão "+ Novo agendamento" do Início).
  validateSearch: (search: Record<string, unknown>): { novo?: true } =>
    search.novo === true || search.novo === "1" || search.novo === 1 ? { novo: true } : {},
  head: () =>
    privatePageMetadata(
      "Agendamentos — Zodyn",
      "Consulte e gerencie os agendamentos e clientes do seu estabelecimento na Zodyn.",
    ),
  component: Page,
});

type Filter = "today" | "week" | "month" | "all";

const RANGES: { key: Filter; label: string }[] = [
  { key: "today", label: "Hoje" },
  { key: "week", label: "Próximos 7 dias" },
  { key: "month", label: "Próximos 30 dias" },
  { key: "all", label: "Todos" },
];

/** Janela livre real: união dos inícios que `computeSlots` aprovou. */
type FreeWindow = { start: Date; end: Date };

/** Soma dias a uma chave "YYYY-MM-DD" sem depender do fuso do navegador. */
function dayKeyAdd(key: string, days: number): string {
  const [y, m, d] = key.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + days));
  const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(date.getUTCDate()).padStart(2, "0");
  return `${date.getUTCFullYear()}-${mm}-${dd}`;
}

/** 0=domingo..6=sábado da chave de dia. */
function dayKeyWeekday(key: string): number {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** Data local (meia-noite) da chave, formato que `computeSlots` espera. */
function dayKeyLocalDate(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function dayKeyLabel(key: string): string {
  const [y, m, d] = key.split("-").map(Number);
  return formatLongDate(new Date(Date.UTC(y, m - 1, d, 12)), "UTC");
}

const MONTHS_PT_SHORT = [
  "jan.",
  "fev.",
  "mar.",
  "abr.",
  "mai.",
  "jun.",
  "jul.",
  "ago.",
  "set.",
  "out.",
  "nov.",
  "dez.",
];

/** "21 de maio" da chave de dia (seletor de data do desktop). */
function dayKeyShortLabel(key: string): string {
  const [, m, d] = key.split("-").map(Number);
  return `${d} de ${MONTHS_PT_SHORT[m - 1]}`;
}

/** Minutos desde a meia-noite no fuso do estabelecimento (timeline). */
function minutesInTimeZone(date: Date, timeZone?: string | null): number {
  const [h, m] = formatTime(date, timeZone).split(":").map(Number);
  return (h % 24) * 60 + (m || 0);
}

/**
 * Funde inícios livres consecutivos (passo de 15 min) em janelas: cada
 * início aprovado cobre `durationMinutes`, então a união continua sendo
 * tempo comprovadamente livre — nunca atravessa um atendimento/bloqueio.
 */
function mergeFreeWindows(starts: Date[], durationMinutes: number): FreeWindow[] {
  const windows: FreeWindow[] = [];
  for (const start of starts) {
    const end = new Date(start.getTime() + durationMinutes * 60000);
    const last = windows[windows.length - 1];
    if (last && start.getTime() <= last.end.getTime()) {
      if (end > last.end) last.end = end;
    } else {
      windows.push({ start, end });
    }
  }
  return windows;
}

function minutesLabel(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return rest === 0 ? `${minutes / 60}h` : `${Math.floor(minutes / 60)}h${rest}`;
}

function Page() {
  const { data: pro, isLoading } = useMyProfessional();
  const [range, setRange] = useState<Filter>("week");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [search, setSearch] = useState("");
  // Filtragem/lista usam o valor adiado: digitar não re-renderiza a página
  // inteira (lista + calendário) a cada tecla.
  const deferredSearch = useDeferredValue(search);
  const [view, setView] = useState<ViewMode>("list");
  // Mobile e desktop com as três visualizações (lista, cards,
  // calendário); padrão mobile segue cards.
  const isMobile = useIsMobile();
  const [mobileView, setMobileView] = useState<ViewMode>("grid");
  const effectiveView: ViewMode = isMobile ? mobileView : view;
  const [employeeFilter, setEmployeeFilter] = useState("all");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [showAllFreeGrid, setShowAllFreeGrid] = useState(false);
  // Dia selecionado no seletor: undefined = hoje (padrão da referência),
  // null = período inteiro (chips Hoje/7 dias/30 dias/Todos mandam).
  const [dayKey, setDayKey] = useState<string | null | undefined>(undefined);
  // Slot livre tocado: abre o formulário já com esse horário.
  const [prefill, setPrefill] = useState<{
    slot: Date;
    windowMinutes: number;
    employeeId?: string;
  } | null>(null);
  const { data: filterEmployees } = useQuery({
    queryKey: ["appt-new-employees", pro?.id],
    enabled: !!pro?.id,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from(db.funcionarios)
        .select("id, name, photo_url")
        .eq("professional_id", pro!.id)
        .eq("is_active", true)
        .order("name");
      if (error) throw error;
      return data as { id: string; name: string; photo_url: string | null }[];
    },
  });
  // Período é o chip visível no topo; só profissional/status contam
  // como filtro escondido no botão Filtros.
  const activeFilters = (employeeFilter !== "all" ? 1 : 0) + (status !== "all" ? 1 : 0);
  const { novo } = Route.useSearch();
  const [creating, setCreating] = useState(novo === true);
  const [detail, setDetail] = useState<Appt | null>(null);
  const qc = useQueryClient();

  const timeZone = pro?.timezone ?? null;
  const todayKey = zonedTodayKey(timeZone);
  const selectedDayKey = dayKey === undefined ? todayKey : dayKey;
  const {
    data: appts,
    refetch,
    isFetching,
    isLoading: apptsLoading,
    isPlaceholderData: apptsPlaceholder,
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
      const days = range === "today" ? 1 : range === "week" ? 7 : range === "month" ? 30 : 730;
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

  const periodFiltered = useMemo(() => {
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

  // Seletor de dia é sub-filtro do período: busca/status/profissional
  // continuam valendo, e as contagens do modal seguem sendo do período.
  const filtered = useMemo(() => {
    if (!selectedDayKey) return periodFiltered;
    return periodFiltered.filter(
      (a) => zonedDateKey(new Date(a.starts_at), timeZone) === selectedDayKey,
    );
  }, [periodFiltered, selectedDayKey, timeZone]);

  const dayCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const a of periodFiltered) {
      const key = zonedDateKey(new Date(a.starts_at), timeZone);
      map.set(key, (map.get(key) ?? 0) + 1);
    }
    return map;
  }, [periodFiltered, timeZone]);

  const counts = useMemo(() => {
    const c = {
      all: periodFiltered.length,
      confirmed: 0,
      completed: 0,
      cancelled: 0,
    };
    for (const a of periodFiltered) {
      if (a.status === "confirmed") c.confirmed += 1;
      else if (a.status === "completed") c.completed += 1;
      else if (a.status === "cancelled") c.cancelled += 1;
    }
    return c;
  }, [periodFiltered]);

  // Slot livre real do dia selecionado: disponibilidade + bloqueios +
  // ocupados (não cancelados) via o mesmo `computeSlots` do formulário,
  // com a duração do serviço ativo mais curto. Sem serviço ativo, sem
  // busca/status filtrando e sem dados provisórios de outro período.
  const freeEnabled =
    !!pro?.id &&
    !!selectedDayKey &&
    effectiveView !== "calendar" &&
    !deferredSearch.trim() &&
    status === "all";
  const { data: dayAvail } = useQuery({
    queryKey: ["appt-avail", pro?.id],
    enabled: freeEnabled,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from(db.horarios)
        .select("*")
        .eq("professional_id", pro!.id);
      if (error) throw error;
      return data as AvailabilityRow[];
    },
  });
  const { data: dayBlocks } = useQuery({
    queryKey: ["appt-blocks-day", pro?.id, selectedDayKey, timeZone],
    enabled: freeEnabled,
    queryFn: async () => {
      const [y, m, d] = selectedDayKey!.split("-").map(Number);
      const { start, end } = zonedDayBounds(y, m, d, timeZone);
      const { data, error } = await supabase
        .from(db.bloqueios)
        .select("starts_at,ends_at")
        .eq("professional_id", pro!.id)
        .lt("starts_at", end.toISOString())
        .gt("ends_at", start.toISOString());
      if (error) throw error;
      return data as Block[];
    },
  });
  const { data: activeServices } = useQuery({
    queryKey: ["appt-new-services", pro?.id],
    enabled: freeEnabled,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from(db.servicos)
        .select("id, name, duration_minutes, price_cents")
        .eq("professional_id", pro!.id)
        .eq("is_active", true)
        .order("name");
      if (error) throw error;
      return data as ServiceOption[];
    },
  });
  const freeWindows = useMemo<FreeWindow[]>(() => {
    if (!freeEnabled || !selectedDayKey || !dayAvail || !dayBlocks || !appts) return [];
    if (apptsPlaceholder) return [];
    const durations = (activeServices ?? []).map((sv) => sv.duration_minutes).filter((d) => d > 0);
    if (durations.length === 0) return [];
    const minDuration = Math.min(...durations);
    const [by, bm, bd] = selectedDayKey.split("-").map(Number);
    const bounds = zonedDayBounds(by, bm, bd, timeZone);
    const busy: BusySlot[] = appts
      .filter(
        (a) =>
          a.status !== "cancelled" &&
          new Date(a.starts_at) < bounds.end &&
          new Date(a.ends_at) > bounds.start,
      )
      .map((a) => ({ starts_at: a.starts_at, ends_at: a.ends_at }));
    const starts = computeSlots({
      day: dayKeyLocalDate(selectedDayKey),
      serviceDurationMinutes: minDuration,
      availability: dayAvail,
      blocks: dayBlocks,
      busy,
      timeZone,
    });
    return mergeFreeWindows(starts, minDuration);
  }, [
    freeEnabled,
    selectedDayKey,
    dayAvail,
    dayBlocks,
    appts,
    apptsPlaceholder,
    activeServices,
    timeZone,
  ]);

  const pickDay = (key: string) => {
    setDayKey(key);
    // Garante que a janela buscada cobre o dia tocado: passado só existe
    // em "Todos"; amanhã em diante não existe no período "Hoje".
    if (key < todayKey && range !== "all") setRange("all");
    else if (key >= dayKeyAdd(todayKey, 30) && range !== "all") setRange("all");
    else if (key >= dayKeyAdd(todayKey, 7) && (range === "today" || range === "week"))
      setRange("month");
    else if (key > todayKey && range === "today") setRange("week");
  };
  const pickRange = (r: Filter) => {
    setRange(r);
    setDayKey(null);
  };
  const openFreeSlot = (w: FreeWindow, employeeId?: string) => {
    setPrefill({
      slot: w.start,
      windowMinutes: Math.round((w.end.getTime() - w.start.getTime()) / 60000),
      employeeId,
    });
    setCreating(true);
  };
  const closeCreating = () => {
    setCreating(false);
    setPrefill(null);
  };
  const showProColumns =
    effectiveView === "list" && !!selectedDayKey && (filterEmployees?.length ?? 0) >= 1;
  const gridEntries = useMemo(() => {
    const entries: (
      { kind: "appt"; start: number; a: Appt } | { kind: "free"; start: number; w: FreeWindow }
    )[] = [
      ...filtered.map((a) => ({
        kind: "appt" as const,
        start: new Date(a.starts_at).getTime(),
        a,
      })),
      ...freeWindows.map((w) => ({ kind: "free" as const, start: w.start.getTime(), w })),
    ];
    return entries.sort((x, y) => x.start - y.start);
  }, [filtered, freeWindows]);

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
      const days = range === "today" ? 1 : range === "week" ? 7 : range === "month" ? 30 : 730;
      const rangeStart = range === "all" ? new Date(start.getTime() - 365 * 86400000) : start;
      const end = new Date(rangeStart.getTime() + days * 86400000);

      const insideCurrentRange = created >= rangeStart && created < end;
      if (!insideCurrentRange) {
        const monthEnd = new Date(start.getTime() + 30 * 86400000);
        if (created >= start && created < monthEnd) setRange("month");
        else setRange("all");
        setView("list");
      }
      if (status !== "all") setStatus("all");
      const createdKey = zonedDateKey(created, timeZone);
      if (selectedDayKey && createdKey !== selectedDayKey) setDayKey(createdKey);
      setPrefill(null);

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

  const desktopSubtitle = selectedDayKey
    ? `${WEEKDAYS_PT[dayKeyWeekday(selectedDayKey)]}${dayKeyWeekday(selectedDayKey) >= 1 && dayKeyWeekday(selectedDayKey) <= 5 ? "-feira" : ""}, ${dayKeyShortLabel(selectedDayKey)} • ${filtered.length} agendamento${filtered.length === 1 ? "" : "s"}${selectedDayKey === todayKey ? " hoje" : ""}`
    : `${filtered.length} agendamento${filtered.length === 1 ? "" : "s"} • ${RANGES.find((r) => r.key === range)?.label ?? ""}`;
  const selectorKey = selectedDayKey ?? todayKey;

  return (
    <AppShell
      title="Agenda"
      description={isMobile ? "Seus horários do dia" : desktopSubtitle}
      actions={
        pro ? (
          <div className="hidden items-center gap-2.5 lg:flex">
            <div className="flex min-h-[44px] items-center rounded-full border border-border bg-card px-1.5">
              <button
                type="button"
                onClick={() => pickDay(dayKeyAdd(selectorKey, -1))}
                aria-label="Dia anterior"
                className="grid min-h-[40px] min-w-[40px] place-items-center rounded-full text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => pickDay(todayKey)}
                aria-label={`Ir para hoje, ${dayKeyLabel(todayKey)}`}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-full px-2 text-sm font-semibold text-medal transition-colors duration-150 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Calendar className="h-4 w-4 shrink-0" />
                {dayKeyShortLabel(selectorKey)}
              </button>
              <button
                type="button"
                onClick={() => pickDay(dayKeyAdd(selectorKey, 1))}
                aria-label="Próximo dia"
                className="grid min-h-[40px] min-w-[40px] place-items-center rounded-full text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                setPrefill(null);
                setCreating(true);
              }}
              className="btn-brand inline-flex min-h-[44px] items-center justify-center gap-2 panel-btn px-5"
            >
              <Plus className="h-4 w-4 shrink-0" /> Novo agendamento
            </button>
          </div>
        ) : undefined
      }
    >
      {isLoading ? (
        <AgendamentosSkeleton />
      ) : !pro ? (
        <OnboardingCard />
      ) : (
        <div className="flex min-w-0 flex-col pb-4 lg:pb-0">
          {/* Mobile (referência): CTA grande embaixo + pill do link
              público centralizada. Desktop usa o topo à direita. */}
          {/* Novo no topo, sticky sob o header — não só no fim da lista. */}
          <div className="sticky top-[76px] z-30 order-first mb-3 lg:hidden">
            <button
              type="button"
              onClick={() => {
                setPrefill(null);
                setCreating(true);
              }}
              className="btn-brand inline-flex min-h-[56px] w-full items-center justify-center gap-2 rounded-[18px] text-base font-bold shadow-[var(--shadow-card)]"
            >
              <Plus className="h-5 w-5 shrink-0" /> Novo agendamento
            </button>
          </div>
          <div className="order-last mt-4 flex flex-col items-center gap-3 lg:hidden">
            {pro.slug && (
              <a
                href={`/p/${pro.slug}`}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Abrir sua página pública de agendamento"
                className="inline-flex min-h-[44px] max-w-full items-center gap-2 rounded-full border border-border bg-card px-4 text-sm font-medium text-foreground transition-colors duration-150 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Link2 className="h-4 w-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 truncate">zodyn.lovable.app/p/{pro.slug}</span>
              </a>
            )}
          </div>

          {effectiveView !== "calendar" && (
            <>
              {/* Mobile (referência): Hoje / Amanhã / próximo dia em
                  3 chips que preenchem a largura; os demais dias e o
                  período (7/30/Todos, sem repetir "Hoje") ficam na
                  rolagem horizontal do mesmo grupo. */}
              <div
                role="group"
                aria-label="Dia ou período"
                className="scrollbar-none -mx-1 mb-3 flex min-w-0 gap-2 overflow-x-auto px-1 pb-1 lg:hidden"
              >
                {/* Dia anterior/próximo como no desktop: sem isso o
                    mobile não alcançava dia passado nem além de 6
                    dias (só pelos períodos). */}
                <button
                  type="button"
                  onClick={() => pickDay(dayKeyAdd(selectorKey, -1))}
                  aria-label="Dia anterior"
                  className="grid min-h-[48px] min-w-[44px] shrink-0 place-items-center rounded-[14px] border border-border bg-card text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                {Array.from({ length: 7 }, (_, i) => dayKeyAdd(todayKey, i)).map((key, i) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => pickDay(key)}
                    aria-pressed={selectedDayKey === key}
                    aria-label={dayKeyLabel(key)}
                    className={cn(
                      "flex min-h-[48px] shrink-0 flex-col items-center justify-center gap-1 rounded-[14px] border px-4 text-sm font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      i < 3 && "min-w-[calc((100%-1rem)/3)] flex-1",
                      selectedDayKey === key
                        ? "border-medal bg-medal text-medal-foreground"
                        : "border-border bg-card text-foreground hover:bg-muted",
                    )}
                  >
                    {i === 0
                      ? "Hoje"
                      : i === 1
                        ? "Amanhã"
                        : `${WEEKDAYS_PT_SHORT[dayKeyWeekday(key)]}${i > 2 ? ` ${Number(key.slice(8))}` : ""}`}
                    <span
                      aria-hidden="true"
                      className={cn(
                        "h-[3px] w-6 rounded-full bg-current",
                        selectedDayKey === key ? "opacity-90" : "opacity-0",
                      )}
                    />
                  </button>
                ))}
                <span aria-hidden className="mx-1 h-6 w-px shrink-0 self-center bg-border" />
                {RANGES.filter((r) => r.key !== "today").map((r) => (
                  <button
                    key={r.key}
                    type="button"
                    onClick={() => pickRange(r.key)}
                    aria-pressed={!selectedDayKey && range === r.key}
                    className={cn(
                      "min-h-[48px] shrink-0 rounded-[14px] border px-4 text-sm font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      !selectedDayKey && range === r.key
                        ? "border-medal bg-medal text-medal-foreground"
                        : "border-dashed border-border text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    {r.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => pickDay(dayKeyAdd(selectorKey, 1))}
                  aria-label="Próximo dia"
                  className="grid min-h-[48px] min-w-[44px] shrink-0 place-items-center rounded-[14px] border border-border bg-card text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>

              {/* Desktop (referência): faixa da semana Dom-Sáb em
                  largura total, dia selecionado vinho sólido com
                  pontinho. Período fica na barra de ferramentas. */}
              <div
                role="group"
                aria-label="Dia da semana"
                className="mb-4 hidden min-w-0 grid-cols-7 gap-2 lg:grid"
              >
                {Array.from({ length: 7 }, (_, i) =>
                  dayKeyAdd(
                    selectedDayKey ?? todayKey,
                    i - dayKeyWeekday(selectedDayKey ?? todayKey),
                  ),
                ).map((key) => {
                  const count = dayCounts.get(key) ?? 0;
                  const selected = selectedDayKey === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => pickDay(key)}
                      aria-pressed={selected}
                      aria-label={`${dayKeyLabel(key)}${count > 0 ? `, ${count} horários` : ""}`}
                      className={cn(
                        "flex min-h-[76px] min-w-0 flex-col items-center justify-center gap-1 rounded-[18px] border px-2 py-2.5 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        selected
                          ? "border-medal bg-medal text-medal-foreground shadow-[var(--shadow-card)]"
                          : "border-border bg-card text-foreground hover:bg-muted",
                        !selected && key < todayKey && "text-muted-foreground",
                      )}
                    >
                      <span
                        className={cn(
                          "text-[13px] font-medium",
                          selected ? "text-medal-foreground" : "text-muted-foreground",
                        )}
                      >
                        {WEEKDAYS_PT_SHORT[dayKeyWeekday(key)]}
                      </span>
                      <span className="text-[22px] font-bold leading-none tabular-nums">
                        {Number(key.slice(8))}
                      </span>
                      <span
                        aria-hidden="true"
                        className={cn(
                          "h-1.5 w-1.5 rounded-full",
                          selected
                            ? "bg-medal-foreground"
                            : key === todayKey
                              ? "bg-medal"
                              : "bg-transparent",
                        )}
                      />
                    </button>
                  );
                })}
              </div>
            </>
          )}

          <div className="mb-3 min-w-0 lg:mb-4">
            <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3 lg:gap-x-4">
              <div className="relative min-w-0 flex-1 lg:min-w-[320px] lg:flex-[1_1_380px]">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  aria-label="Buscar agendamentos"
                  placeholder="Buscar cliente ou serviço"
                  className="h-[48px] w-full min-w-0 rounded-full border border-border bg-card pl-10 pr-11 text-base text-foreground shadow-[var(--shadow-card)] placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring sm:h-[44px] sm:text-sm"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch("")}
                    aria-label="Limpar busca"
                    className="absolute right-0.5 top-1/2 grid min-h-[44px] min-w-[44px] -translate-y-1/2 place-items-center panel-btn text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>

              <div className="flex min-w-0 flex-wrap items-center justify-end gap-2 lg:ml-auto lg:gap-2.5">
                <button
                  type="button"
                  onClick={() => setFiltersOpen(true)}
                  aria-expanded={filtersOpen}
                  className="relative inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 panel-btn border border-border bg-background px-4 text-sm font-semibold text-foreground lg:flex-none"
                >
                  <SlidersHorizontal className="h-4 w-4" /> Filtros
                  {activeFilters > 0 && (
                    <span className="grid h-5 min-w-5 place-items-center rounded-full bg-medal px-1 text-[11px] font-bold text-medal-foreground">
                      {activeFilters}
                    </span>
                  )}
                </button>
                <span className="flex shrink-0 items-center gap-0.5 rounded-full border border-border bg-card p-1 lg:hidden">
                  <button
                    type="button"
                    onClick={() => setMobileView("list")}
                    aria-label="Visualizar em lista"
                    aria-pressed={mobileView === "list"}
                    data-selected={mobileView === "list" || undefined}
                    className="grid min-h-[40px] min-w-[40px] place-items-center rounded-full text-muted-foreground data-[selected]:bg-medal data-[selected]:text-medal-foreground"
                  >
                    <List className="h-4 w-4" />
                  </button>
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
                  <ViewToggle value={view} onChange={setView} availableViews={APPOINTMENT_VIEWS} />
                </span>
                <span
                  role="group"
                  aria-label="Período"
                  className="hidden shrink-0 items-center gap-1.5 lg:flex"
                >
                  {RANGES.filter((r) => r.key !== "today").map((r) => (
                    <button
                      key={r.key}
                      type="button"
                      onClick={() => pickRange(r.key)}
                      aria-pressed={!selectedDayKey && range === r.key}
                      className={cn(
                        "min-h-[44px] shrink-0 rounded-full border px-3.5 text-sm font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        !selectedDayKey && range === r.key
                          ? "border-medal bg-medal text-medal-foreground"
                          : "border-dashed border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground",
                      )}
                    >
                      {r.label}
                    </button>
                  ))}
                </span>
                <button
                  type="button"
                  onClick={refresh}
                  disabled={isFetching}
                  aria-busy={isFetching || undefined}
                  aria-label="Atualizar agendamentos"
                  title="Atualizar"
                  className="grid min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-full border border-border bg-card text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <RefreshCw className={cn("h-4 w-4", isFetching && "animate-spin")} />
                </button>
              </div>
            </div>
          </div>

          {filtersOpen && (
            <Modal
              onClose={() => setFiltersOpen(false)}
              variant="sheet"
              hideFooter
              ariaLabel="Filtros da agenda"
            >
              <div className="mb-4 flex items-center justify-between gap-3">
                <h2 className="text-lg font-bold text-foreground">Filtros</h2>
                <button
                  type="button"
                  onClick={() => setFiltersOpen(false)}
                  aria-label="Fechar filtros"
                  className="grid min-h-[44px] min-w-[44px] place-items-center panel-btn border border-border text-foreground"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="grid min-w-0 grid-cols-1 gap-4">
                <div className="min-w-0 text-sm font-semibold text-foreground">
                  Profissional
                  <SheetSelect
                    title="Profissional"
                    ariaLabel="Filtrar por profissional"
                    value={employeeFilter}
                    onChange={setEmployeeFilter}
                    options={[
                      {
                        value: "all",
                        label: "Todos os profissionais",
                        showAvatar: true,
                      },
                      ...(filterEmployees ?? []).map((e) => ({
                        value: e.id,
                        label: e.name,
                        avatar: e.photo_url,
                        showAvatar: true,
                      })),
                    ]}
                    className="mt-1.5"
                  />
                </div>
                <div className="min-w-0 text-sm font-semibold text-foreground">
                  Status
                  <SheetSelect
                    title="Status"
                    ariaLabel="Filtrar por status"
                    value={status}
                    onChange={(v) => setStatus(v as StatusFilter)}
                    options={STATUSES.map((st) => ({
                      value: st.key,
                      label: `${st.label} (${counts[st.key]})`,
                    }))}
                    className="mt-1.5"
                  />
                </div>
              </div>
              <div className="mt-5 flex gap-2">
                {activeFilters > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setEmployeeFilter("all");
                      setStatus("all");
                    }}
                    className="min-h-[48px] flex-1 panel-btn border border-border px-4 text-sm font-semibold text-foreground"
                  >
                    Limpar filtros
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setFiltersOpen(false)}
                  className="min-h-[48px] flex-1 panel-btn bg-medal px-4 text-sm font-bold text-medal-foreground"
                >
                  Ver resultados
                </button>
              </div>
            </Modal>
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
                  className="min-h-[44px] panel-btn bg-medal px-4 text-sm font-semibold text-medal-foreground transition-opacity duration-150 hover:opacity-90"
                >
                  Tentar novamente
                </button>
              }
            />
          )}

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
          ) : filtered.length === 0 && freeWindows.length === 0 ? (
            <EmptyState
              icon={CalendarClock}
              title={isError ? "Erro ao carregar agendamentos" : "Nenhum agendamento encontrado"}
              description={
                isError
                  ? "Não foi possível consultar seus agendamentos. Tente novamente."
                  : search || activeFilters > 0
                    ? "Nenhum resultado para a busca e os filtros atuais. Ajuste os filtros para ver mais."
                    : selectedDayKey
                      ? "Nenhum agendamento neste dia. Toque em outro dia ou crie um novo agendamento."
                      : "Você ainda não tem agendamentos neste período."
              }
              variant={isError ? "error" : "default"}
              className="rounded-3xl"
              action={
                search || activeFilters > 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSearch("");
                      setStatus("all");
                      setEmployeeFilter("all");
                    }}
                    className="btn-outline-brand inline-flex min-h-[44px] items-center gap-1 panel-btn text-sm"
                  >
                    <X className="h-4 w-4" /> Limpar filtros
                  </button>
                ) : undefined
              }
            />
          ) : effectiveView === "list" ? (
            <>
              <div className={cn(showProColumns && "lg:hidden")}>
                <ApptsList
                  hideGroupHeader={!!selectedDayKey}
                  appts={filtered}
                  freeWindows={freeWindows}
                  onPickFree={openFreeSlot}
                  timeZone={timeZone}
                  onDetail={setDetail}
                />
              </div>
              {showProColumns && (
                <div className="hidden lg:block">
                  <ProColumns
                    employees={(filterEmployees ?? []).filter(
                      (e) => employeeFilter === "all" || e.id === employeeFilter,
                    )}
                    showOrphans={employeeFilter === "all"}
                    appts={filtered}
                    freeWindows={freeWindows}
                    onPickFree={openFreeSlot}
                    timeZone={timeZone}
                    onDetail={setDetail}
                  />
                </div>
              )}
            </>
          ) : (
            <div className="grid min-w-0 grid-cols-1 gap-2.5 sm:grid-cols-2 sm:gap-3 xl:grid-cols-3">
              {gridEntries
                .filter((entry, _i, all) => {
                  if (entry.kind !== "free" || showAllFreeGrid) return true;
                  return all.filter((e) => e.kind === "free").indexOf(entry) < 3;
                })
                .map((entry) =>
                  entry.kind === "free" ? (
                    isMobile ? (
                      <FreeSlotRow
                        key={`free-${entry.w.start.toISOString()}`}
                        w={entry.w}
                        timeZone={timeZone}
                        onPick={() => openFreeSlot(entry.w)}
                      />
                    ) : (
                      <FreeSlotCard
                        key={`free-${entry.w.start.toISOString()}`}
                        w={entry.w}
                        timeZone={timeZone}
                        onPick={() => openFreeSlot(entry.w)}
                      />
                    )
                  ) : isMobile ? (
                    <ApptRow
                      key={entry.a.id}
                      a={entry.a}
                      timeZone={timeZone}
                      onDetail={() => setDetail(entry.a)}
                    />
                  ) : (
                    <ApptCard
                      key={entry.a.id}
                      a={entry.a}
                      businessName={pro.business_name}
                      timeZone={timeZone}
                      msgConfirmed={pro.msg_confirmed}
                      msgCancelled={pro.msg_cancelled}
                      onUpdate={(st) => update.mutate({ id: entry.a.id, status: st })}
                      onDetail={() => setDetail(entry.a)}
                    />
                  ),
                )}
              {freeWindows.length > 3 && (
                <button
                  type="button"
                  aria-expanded={showAllFreeGrid}
                  onClick={() => setShowAllFreeGrid((v) => !v)}
                  className="flex min-h-[44px] items-center justify-center rounded-[14px] border border-dashed border-border bg-card px-4 text-sm font-semibold text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:col-span-2 xl:col-span-3"
                >
                  {showAllFreeGrid
                    ? "Mostrar menos horários livres"
                    : `Mostrar mais ${freeWindows.length - 3} horários livres`}
                </button>
              )}
            </div>
          )}

          {creating && (
            <Modal onClose={closeCreating} size="xl" hideFooter>
              <NewAppointmentForm
                proId={pro.id}
                timeZone={pro.timezone}
                saving={create.isPending}
                initialSlot={prefill?.slot ?? null}
                initialWindowMinutes={prefill?.windowMinutes ?? null}
                initialEmployeeId={
                  prefill?.employeeId ?? (employeeFilter !== "all" ? employeeFilter : "")
                }
                onSubmit={(v) => create.mutate(v)}
                onClose={closeCreating}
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
        </div>
      )}
    </AppShell>
  );
}

/** Iniciais do primeiro e do último nome (ex.: "Rafael Santos" -> "RS"). */
function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  const first = parts[0].charAt(0);
  const last = parts.length > 1 ? parts[parts.length - 1].charAt(0) : "";
  return `${first}${last}`.toUpperCase();
}

/** Duração real do agendamento (fim - início), ex.: "30 min", "1h30". */
function durationLabel(a: Appt): string | null {
  const minutes = Math.round(
    (new Date(a.ends_at).getTime() - new Date(a.starts_at).getTime()) / 60000,
  );
  if (!Number.isFinite(minutes) || minutes <= 0) return null;
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return rest === 0 ? `${minutes / 60}h` : `${Math.floor(minutes / 60)}h${rest}`;
}

function AgendamentosSkeleton() {
  return (
    <div role="status" aria-label="Carregando agendamentos" className="min-w-0">
      <div className="mb-3 grid grid-cols-4 gap-2 lg:mb-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="skeleton h-11 !rounded-xl" />
        ))}
      </div>
      <div className="skeleton mb-3 h-11 w-full !rounded-full lg:mb-4" />
      <ApptsListSkeleton />
    </div>
  );
}

function ApptsListSkeleton() {
  return (
    <div className="space-y-3" aria-hidden="true">
      {Array.from({ length: 4 }).map((_, i) => (
        <div
          key={i}
          className="flex items-center gap-3 rounded-[18px] border border-border bg-card p-4"
        >
          <div className="skeleton h-10 w-12 shrink-0" />
          <div className="skeleton h-11 w-11 shrink-0 !rounded-full" />
          <div className="min-w-0 flex-1">
            <div className="skeleton h-4 w-36 max-w-full" />
            <div className="skeleton mt-2 h-3 w-48 max-w-full" />
          </div>
          <div className="skeleton h-6 w-16 shrink-0 !rounded-full" />
        </div>
      ))}
    </div>
  );
}

function ApptsList({
  hideGroupHeader = false,
  appts,
  freeWindows = [],
  onPickFree,
  timeZone,
  onDetail,
}: {
  hideGroupHeader?: boolean;
  appts: Appt[];
  freeWindows?: FreeWindow[];
  onPickFree?: (w: FreeWindow) => void;
  timeZone?: string | null;
  onDetail: (a: Appt) => void;
}) {
  const [expandedFreeDays, setExpandedFreeDays] = useState<ReadonlySet<string>>(new Set());
  // Agrupamento por dia no fuso do estabelecimento, uma passagem só.
  const groups = useMemo(() => {
    const todayKey = zonedTodayKey(timeZone);
    const [y, m, d] = todayKey.split("-").map(Number);
    const tomorrowKey = zonedDateKey(
      new Date(zonedDayBounds(y, m, d, timeZone).end.getTime() + 12 * 3600000),
      timeZone,
    );
    const byDay = new Map<string, { items: Appt[]; windows: FreeWindow[] }>();
    for (const a of appts) {
      const key = zonedDateKey(new Date(a.starts_at), timeZone);
      const group = byDay.get(key) ?? { items: [], windows: [] };
      group.items.push(a);
      byDay.set(key, group);
    }
    for (const w of freeWindows) {
      const key = zonedDateKey(w.start, timeZone);
      const group = byDay.get(key) ?? { items: [], windows: [] };
      group.windows.push(w);
      byDay.set(key, group);
    }
    return [...byDay.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, group]) => ({
        key,
        ...group,
        label:
          key === todayKey
            ? "Hoje"
            : key === tomorrowKey
              ? "Amanhã"
              : formatLongDate(
                  group.items[0] ? new Date(group.items[0].starts_at) : group.windows[0].start,
                  timeZone,
                ),
      }));
  }, [appts, freeWindows, timeZone]);

  return (
    <div className="min-w-0 space-y-3 lg:space-y-4">
      {groups.map((group) => (
        <section key={group.key} aria-label={`Agendamentos de ${group.label}`} className="min-w-0">
          {!hideGroupHeader && (
            <header className="flex items-center justify-between gap-3 pb-2">
              <h2 className="min-w-0 truncate text-sm font-semibold text-foreground first-letter:uppercase">
                {group.label}
              </h2>
              <span className="shrink-0 rounded-full bg-secondary px-2.5 py-1 text-[11px] font-semibold tabular-nums text-medal">
                {group.items.length} {group.items.length === 1 ? "horário" : "horários"}
              </span>
            </header>
          )}
          <div className="space-y-2.5">
            {(() => {
              const entries = [
                ...group.items.map((a) => ({
                  kind: "appt" as const,
                  start: new Date(a.starts_at).getTime(),
                  a,
                })),
                ...group.windows.map((w) => ({
                  kind: "free" as const,
                  start: w.start.getTime(),
                  w,
                })),
              ].sort((x, y) => x.start - y.start);
              // "Livre" repetido: no máx. 3 janelas livres por dia; o
              // resto fica atrás de um toque (nada some de verdade).
              const expanded = expandedFreeDays.has(group.key);
              let freeShown = 0;
              const visible = entries.filter((entry) => {
                if (entry.kind !== "free" || expanded) return true;
                freeShown += 1;
                return freeShown <= 3;
              });
              const hiddenFree = group.windows.length - Math.min(group.windows.length, 3);
              return (
                <>
                  {visible.map((entry) =>
                    entry.kind === "free" ? (
                      <FreeSlotRow
                        key={`free-${entry.w.start.toISOString()}`}
                        w={entry.w}
                        timeZone={timeZone}
                        onPick={() => onPickFree?.(entry.w)}
                      />
                    ) : (
                      <ApptRow
                        key={entry.a.id}
                        a={entry.a}
                        timeZone={timeZone}
                        onDetail={() => onDetail(entry.a)}
                      />
                    ),
                  )}
                  {hiddenFree > 0 && (
                    <button
                      type="button"
                      aria-expanded={expanded}
                      onClick={() =>
                        setExpandedFreeDays((prev) => {
                          const next = new Set(prev);
                          if (expanded) next.delete(group.key);
                          else next.add(group.key);
                          return next;
                        })
                      }
                      className="flex min-h-[44px] w-full items-center justify-center rounded-[14px] border border-dashed border-border bg-card px-4 text-sm font-semibold text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {expanded
                        ? "Mostrar menos horários livres"
                        : `Mostrar mais ${hiddenFree} ${hiddenFree === 1 ? "horário livre" : "horários livres"}`}
                    </button>
                  )}
                </>
              );
            })()}
          </div>
        </section>
      ))}
    </div>
  );
}

function freeWindowLabel(w: FreeWindow, timeZone?: string | null): string {
  const minutes = Math.round((w.end.getTime() - w.start.getTime()) / 60000);
  return `Horário livre das ${formatTime(w.start, timeZone)} às ${formatTime(w.end, timeZone)}, ${minutesLabel(minutes)}. Toque para agendar.`;
}

/** Slot livre tracejado rosa tocável (referência mobile): hora +
 * "Livre", texto central e "+" em círculo à direita. Abre o novo
 * agendamento já nesse horário; janela real vai no aria-label. */
function FreeSlotRow({
  w,
  timeZone,
  onPick,
}: {
  w: FreeWindow;
  timeZone?: string | null;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onPick}
      aria-label={freeWindowLabel(w, timeZone)}
      title={freeWindowLabel(w, timeZone)}
      className="flex min-h-[72px] w-full min-w-0 items-center gap-3 rounded-[18px] border border-dashed border-medal/40 bg-secondary px-4 py-3 text-left transition-colors duration-150 hover:bg-secondary/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="w-[52px] shrink-0">
        <span className="block text-base font-bold leading-tight tabular-nums text-medal">
          {formatTime(w.start, timeZone)}
        </span>
        <span className="mt-0.5 block text-xs tabular-nums text-muted-foreground">
          até {formatTime(w.end, timeZone)}
        </span>
      </span>
      <span className="min-w-0 flex-1 text-center text-sm font-semibold text-medal">
        Livre — toque para agendar
      </span>
      <span
        aria-hidden="true"
        className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-medal/60 text-medal"
      >
        <Plus className="h-5 w-5" />
      </span>
    </button>
  );
}

function FreeSlotCard({
  w,
  timeZone,
  onPick,
}: {
  w: FreeWindow;
  timeZone?: string | null;
  onPick: () => void;
}) {
  const minutes = Math.round((w.end.getTime() - w.start.getTime()) / 60000);
  return (
    <button
      type="button"
      onClick={onPick}
      aria-label={freeWindowLabel(w, timeZone)}
      className="flex min-h-[96px] min-w-0 flex-col justify-center gap-1 rounded-[18px] border border-dashed border-medal/50 bg-medal/[0.04] p-3 text-left transition-colors duration-150 hover:bg-medal/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:p-4"
    >
      <span className="flex min-w-0 items-center gap-2">
        <Plus className="h-4 w-4 shrink-0 text-medal" />
        <span className="truncate text-sm font-semibold text-foreground">Horário livre</span>
      </span>
      <span className="truncate text-sm font-bold tabular-nums text-medal">
        {formatTime(w.start, timeZone)}–{formatTime(w.end, timeZone)}
      </span>
      <span className="truncate text-xs text-muted-foreground">
        {minutesLabel(minutes)} disponíveis · toque para agendar
      </span>
    </button>
  );
}

/**
 * Desktop, dia selecionado (referência): uma coluna por profissional
 * dentro de um card, gutter de horas à esquerda e blocos de timeline
 * posicionados pelo horário real. O próximo atendimento (ou o
 * primeiro do dia) é vinho sólido com relógio; os demais, rosa claro
 * (neutro no dark). Janelas livres reais aparecem tracejadas em cada
 * coluna no seu horário — a janela é da casa (ninguém ocupado nela),
 * então vale para todos; o toque pré-seleciona o profissional.
 */
function ProColumns({
  employees,
  showOrphans = true,
  appts,
  freeWindows,
  onPickFree,
  timeZone,
  onDetail,
}: {
  employees: { id: string; name: string; photo_url: string | null }[];
  showOrphans?: boolean;
  appts: Appt[];
  freeWindows: FreeWindow[];
  onPickFree: (w: FreeWindow, employeeId?: string) => void;
  timeZone?: string | null;
  onDetail: (a: Appt) => void;
}) {
  const known = new Set(employees.map((e) => e.id));
  const orphans = showOrphans
    ? appts.filter((a) => !a.employee_id || !known.has(a.employee_id))
    : [];
  const columns = [
    ...employees.map((e) => ({
      id: e.id,
      name: e.name,
      photoUrl: e.photo_url,
      items: appts
        .filter((a) => a.employee_id === e.id)
        .sort((x, y) => x.starts_at.localeCompare(y.starts_at)),
    })),
    ...(orphans.length > 0
      ? [
          {
            id: "__none__",
            name: "Sem profissional",
            photoUrl: null,
            items: [...orphans].sort((x, y) => x.starts_at.localeCompare(y.starts_at)),
          },
        ]
      : []),
  ];

  const sorted = [...appts].sort((x, y) => x.starts_at.localeCompare(y.starts_at));
  const now = Date.now();
  const nextId =
    sorted.find((a) => a.status === "confirmed" && new Date(a.ends_at).getTime() > now)?.id ??
    sorted[0]?.id;

  const starts = [
    ...appts.map((a) => minutesInTimeZone(new Date(a.starts_at), timeZone)),
    ...freeWindows.map((w) => minutesInTimeZone(w.start, timeZone)),
  ];
  const ends = [
    ...appts.map((a) => {
      const end = minutesInTimeZone(new Date(a.ends_at), timeZone);
      const start = minutesInTimeZone(new Date(a.starts_at), timeZone);
      return end > start ? end : 24 * 60;
    }),
    ...freeWindows.map((w) => minutesInTimeZone(w.end, timeZone)),
  ];
  const startHour = starts.length ? Math.floor(Math.min(...starts) / 60) : 9;
  const endHour = Math.max(startHour + 1, ends.length ? Math.ceil(Math.max(...ends) / 60) : 18);
  const pxPerHour = endHour - startHour > 12 ? 88 : 112;
  const bodyHeight = (endHour - startHour) * pxPerHour;
  const topOf = (minutes: number) => ((minutes - startHour * 60) / 60) * pxPerHour;
  const avatarCls = [
    "bg-medal text-medal-foreground",
    "bg-foreground text-background",
    "bg-muted-foreground text-background",
  ];
  const gridCols = `56px repeat(${columns.length}, minmax(230px, 1fr))`;

  return (
    <div className="scrollbar-slim max-w-full overflow-x-auto overscroll-x-contain pb-1">
      <div
        className="min-w-0 overflow-hidden rounded-[18px] border border-border bg-card shadow-[var(--shadow-card)]"
        style={{ minWidth: 56 + columns.length * 246 }}
      >
        <div className="grid" style={{ gridTemplateColumns: gridCols }}>
          <span aria-hidden="true" />
          {columns.map((col, i) => (
            <header
              key={col.id}
              className="flex min-w-0 items-center gap-3 border-l border-border px-4 py-3.5"
            >
              {col.photoUrl ? (
                <img
                  src={col.photoUrl}
                  alt=""
                  className="h-11 w-11 shrink-0 rounded-full bg-muted object-cover"
                />
              ) : (
                <span
                  aria-hidden="true"
                  className={cn(
                    "grid h-11 w-11 shrink-0 place-items-center rounded-full text-sm font-bold",
                    avatarCls[i % avatarCls.length],
                  )}
                >
                  {initials(col.name)}
                </span>
              )}
              <span className="min-w-0">
                <span className="block truncate text-[15px] font-bold text-foreground">
                  {col.name}
                </span>
                <span className="block text-xs tabular-nums text-muted-foreground">
                  {col.items.length} agendamento{col.items.length === 1 ? "" : "s"}
                </span>
              </span>
            </header>
          ))}
        </div>

        <div
          className="grid border-t border-border"
          style={{ gridTemplateColumns: gridCols, height: bodyHeight }}
        >
          <div aria-hidden="true" className="relative">
            {Array.from({ length: endHour - startHour + 1 }, (_, i) => startHour + i).map(
              (hour) => (
                <span
                  key={hour}
                  className="absolute right-2.5 text-xs tabular-nums text-muted-foreground"
                  style={{
                    top: Math.max(4, Math.min(topOf(hour * 60) - 4, bodyHeight - 20)),
                  }}
                >
                  {String(hour % 24).padStart(2, "0")}:00
                </span>
              ),
            )}
          </div>
          {columns.map((col) => {
            // Faixas para atendimentos sobrepostos na mesma coluna.
            const laneEnds: number[] = [];
            const lanes = col.items.map((a) => {
              const start = new Date(a.starts_at).getTime();
              const lane = laneEnds.findIndex((end) => end <= start);
              if (lane === -1) {
                laneEnds.push(new Date(a.ends_at).getTime());
                return laneEnds.length - 1;
              }
              laneEnds[lane] = new Date(a.ends_at).getTime();
              return lane;
            });
            const laneCount = Math.max(1, laneEnds.length);
            return (
              <section
                key={col.id}
                aria-label={`Agendamentos de ${col.name}`}
                className="relative min-w-0 border-l border-border"
              >
                {freeWindows
                  .filter((w) => w.end.getTime() - w.start.getTime() >= 20 * 60000)
                  .map((w) => {
                    const startMin = minutesInTimeZone(w.start, timeZone);
                    // Altura = duração real na escala, limitada ao fim da
                    // grade: nunca sobrepõe o próximo bloco nem corta a
                    // janela deixando vazio embaixo.
                    const height = Math.max(
                      36,
                      Math.min(
                        ((w.end.getTime() - w.start.getTime()) / 3600000) * pxPerHour - 4,
                        bodyHeight - topOf(startMin) - 4,
                      ),
                    );
                    return (
                      <button
                        key={w.start.toISOString()}
                        type="button"
                        onClick={() => onPickFree(w, col.id === "__none__" ? undefined : col.id)}
                        aria-label={freeWindowLabel(w, timeZone)}
                        title={freeWindowLabel(w, timeZone)}
                        className="absolute left-2.5 right-2.5 flex items-center justify-center gap-1.5 rounded-[14px] border border-dashed border-medal/35 bg-card px-3 text-sm text-muted-foreground transition-colors duration-150 hover:bg-secondary hover:text-medal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        style={{ top: topOf(startMin) + 2, height }}
                      >
                        <Plus className="h-4 w-4 shrink-0" />
                        <span className="truncate">
                          Horário livre
                          {w.end.getTime() - w.start.getTime() > 3600000
                            ? ` ${formatTime(w.start, timeZone)}–${formatTime(w.end, timeZone)}`
                            : ""}
                        </span>
                      </button>
                    );
                  })}
                {col.items.map((a, idx) => {
                  const startMin = minutesInTimeZone(new Date(a.starts_at), timeZone);
                  const durationMin = Math.max(
                    15,
                    Math.round(
                      (new Date(a.ends_at).getTime() - new Date(a.starts_at).getTime()) / 60000,
                    ),
                  );
                  // Teto = início do próximo atendimento da mesma faixa
                  // (piso menor p/ duração curta não invadir o vizinho).
                  const nextInLane = col.items
                    .slice(idx + 1)
                    .find((_, j) => lanes[idx + 1 + j] === lanes[idx]);
                  const laneSpace = nextInLane
                    ? topOf(minutesInTimeZone(new Date(nextInLane.starts_at), timeZone)) -
                      topOf(startMin) -
                      6
                    : bodyHeight - topOf(startMin) - 6;
                  const height = Math.max(
                    36,
                    Math.min(Math.max(60, (durationMin / 60) * pxPerHour - 6), laneSpace),
                  );
                  const compact = height < 64;
                  const solid = a.id === nextId;
                  const duration = durationLabel(a);
                  return (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => onDetail(a)}
                      title="Ver detalhes"
                      className={cn(
                        "absolute flex min-w-0 items-center gap-2 overflow-hidden rounded-[14px] px-3.5 py-2.5 text-left transition-opacity duration-150 hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        solid
                          ? "bg-medal text-medal-foreground shadow-[var(--shadow-card)]"
                          : "bg-secondary text-foreground",
                        a.status === "cancelled" && "opacity-60",
                      )}
                      style={{
                        top: topOf(startMin) + 3,
                        height,
                        left: `calc(${(lanes[idx] * 100) / laneCount}% + 10px)`,
                        width: `calc(${100 / laneCount}% - 20px)`,
                      }}
                    >
                      <span className="min-w-0 flex-1">
                        <span
                          className={cn(
                            "block text-xs tabular-nums",
                            solid ? "text-medal-foreground/85" : "text-muted-foreground",
                          )}
                        >
                          {formatTime(new Date(a.starts_at), timeZone)}
                        </span>
                        <span className="block truncate text-[15px] font-bold leading-snug">
                          {a.client_name}
                        </span>
                        <span
                          className={cn(
                            "truncate text-[13px]",
                            compact ? "hidden" : "block",
                            solid ? "text-medal-foreground/85" : "text-muted-foreground",
                          )}
                        >
                          {a.service_snapshot_name}
                          {duration ? ` • ${duration}` : ""}
                          {a.status === "cancelled"
                            ? " • Cancelado"
                            : a.status === "completed"
                              ? " • Concluído"
                              : ""}
                        </span>
                      </span>
                      {solid && <Clock aria-hidden="true" className="h-5 w-5 shrink-0" />}
                    </button>
                  );
                })}
                {col.items.length === 0 && freeWindows.length === 0 && (
                  <div className="absolute inset-x-2.5 top-3 rounded-[14px] border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
                    Sem horários neste dia
                  </div>
                )}
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** Ações rápidas em ícone: mensagem, concluir ou cancelar. */
function ApptQuickActions({
  a,
  businessName,
  msgConfirmed,
  msgCancelled,
  onUpdate,
}: {
  a: Appt;
  businessName: string;
  msgConfirmed: string | null;
  msgCancelled: string | null;
  onUpdate: (s: Appt["status"]) => void;
}) {
  const starts = new Date(a.starts_at).getTime();
  const confirmed = a.status === "confirmed";
  const btn =
    "grid min-h-[44px] min-w-[44px] shrink-0 place-items-center panel-btn text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
  return (
    <div className="flex shrink-0 items-center">
      <button
        type="button"
        onClick={() => {
          const msg = whatsAppMsg(a, businessName, a.status, msgConfirmed, msgCancelled);
          window.open(
            `${whatsAppUrl(a.client_phone)}${msg ? `?text=${encodeURIComponent(msg)}` : ""}`,
            "_blank",
          );
        }}
        aria-label={`Enviar mensagem para ${a.client_name}`}
        title="Mensagem"
        className={btn}
      >
        <MessageSquare className="h-4 w-4" />
      </button>
      {confirmed && starts <= Date.now() && (
        <button
          type="button"
          onClick={() => onUpdate("completed")}
          aria-label={`Concluir agendamento de ${a.client_name}`}
          title="Concluir"
          className={btn}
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
          className={cn(btn, "hover:bg-destructive/10 hover:text-destructive")}
        >
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}

/** Hora em vinho + duração, avatar rosa com iniciais, cliente e serviço. */
function ApptMain({
  a,
  timeZone,
  onDetail,
}: {
  a: Appt;
  timeZone?: string | null;
  onDetail: () => void;
}) {
  const duration = durationLabel(a);
  return (
    <button
      type="button"
      onClick={onDetail}
      title="Ver detalhes"
      className="flex min-h-[44px] min-w-0 flex-1 items-center gap-3 rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="w-[52px] shrink-0">
        <span className="block text-[15px] font-bold leading-tight tabular-nums text-medal">
          {formatTime(new Date(a.starts_at), timeZone)}
        </span>
        {duration && (
          <span className="block truncate text-xs tabular-nums text-muted-foreground">
            {duration}
          </span>
        )}
      </span>
      <span
        aria-hidden="true"
        className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-secondary text-sm font-bold text-medal"
      >
        {initials(a.client_name || "")}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-sm font-semibold text-foreground sm:text-[15px]">
            {a.client_name}
          </span>
          {a.notes && (
            <StickyNote
              className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
              aria-label="Tem observação"
            />
          )}
        </span>
        <span className="mt-0.5 block truncate text-xs text-muted-foreground sm:text-sm">
          {a.service_snapshot_name}
        </span>
      </span>
    </button>
  );
}

/** Pill de status da Agenda (referência): verde para confirmado. */
function AgendaStatusPill({ status }: { status: Appt["status"] }) {
  const map = {
    confirmed: { label: "Confirmado", cls: "bg-success/15 text-success" },
    completed: { label: "Concluído", cls: "bg-success/15 text-success" },
    cancelled: { label: "Cancelado", cls: "bg-destructive/10 text-destructive" },
  } as const;
  const c = map[status];
  return (
    <span
      className={cn(
        "shrink-0 whitespace-nowrap rounded-full px-2 py-1 text-[11px] font-semibold",
        c.cls,
      )}
    >
      {c.label}
    </span>
  );
}

/**
 * Card da Agenda (referência mobile): hora vinho + duração, avatar
 * rosa com iniciais, nome + pill de status, serviço e chevron.
 * Preço/ações rápidas ficam no detalhe (toque no card).
 */
function ApptRow({
  a,
  timeZone,
  onDetail,
}: {
  a: Appt;
  timeZone?: string | null;
  onDetail: () => void;
}) {
  const duration = durationLabel(a);
  return (
    <button
      type="button"
      onClick={onDetail}
      title="Ver detalhes"
      className={cn(
        "flex min-h-[72px] w-full min-w-0 items-center gap-2.5 rounded-[18px] border border-border bg-card px-3.5 py-3 text-left shadow-[var(--shadow-card)] transition-colors duration-150 hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        a.status === "cancelled" && "opacity-70",
      )}
    >
      <span className="w-[48px] shrink-0">
        <span className="block text-base font-bold leading-tight tabular-nums text-medal">
          {formatTime(new Date(a.starts_at), timeZone)}
        </span>
        {duration && (
          <span className="mt-0.5 block truncate text-xs tabular-nums text-muted-foreground">
            {duration}
          </span>
        )}
      </span>
      <span
        aria-hidden="true"
        className="grid h-[42px] w-[42px] shrink-0 place-items-center rounded-full bg-secondary text-sm font-bold text-medal"
      >
        {initials(a.client_name || "")}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 truncate text-[15px] font-semibold text-foreground">
            {a.client_name}
          </span>
          {a.notes && (
            <StickyNote
              className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
              aria-label="Tem observação"
            />
          )}
          <AgendaStatusPill status={a.status} />
        </span>
        <span className="mt-0.5 block truncate text-sm text-muted-foreground">
          {a.service_snapshot_name}
        </span>
      </span>
      <ChevronRight aria-hidden="true" className="h-5 w-5 shrink-0 text-muted-foreground" />
    </button>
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
        "flex min-w-0 flex-col gap-1 rounded-[18px] border border-border bg-card p-3 shadow-[var(--shadow-card)] sm:p-4",
        a.status === "cancelled" && "opacity-70",
      )}
    >
      <ApptMain a={a} timeZone={timeZone} onDetail={onDetail} />
      <div className="flex min-w-0 items-center gap-2 pl-[64px]">
        <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          {new Date(a.starts_at).toLocaleDateString("pt-BR", {
            weekday: "short",
            day: "2-digit",
            month: "short",
          })}
          {a.client_phone ? ` · ${displayPhoneBR(a.client_phone)}` : ""}
        </p>
        <span className="shrink-0 text-sm font-bold tabular-nums text-medal">
          {formatBRL(a.service_snapshot_price_cents)}
        </span>
      </div>
      <div className="flex min-w-0 items-center justify-between gap-2 pl-[64px]">
        <StatusBadge status={a.status} />
        <ApptQuickActions
          a={a}
          businessName={businessName}
          msgConfirmed={msgConfirmed}
          msgCancelled={msgCancelled}
          onUpdate={onUpdate}
        />
      </div>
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
  initialSlot = null,
  initialWindowMinutes = null,
  initialEmployeeId = "",
  onSubmit,
  onClose,
}: {
  proId: string;
  timeZone?: string | null;
  saving: boolean;
  /** Horário vindo do slot livre tocado na agenda. */
  initialSlot?: Date | null;
  /** Tamanho da janela livre: serviço maior que isso limpa o horário. */
  initialWindowMinutes?: number | null;
  initialEmployeeId?: string;
  onSubmit: (v: NewAppointmentPayload) => void;
  onClose: () => void;
}) {
  const [selectedServices, setSelectedServices] = useState<ServiceOption[]>([]);
  const [clientMode, setClientMode] = useState<"new" | "existing">("new");
  const [clientKey, setClientKey] = useState("");
  const [clientName, setClientName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [slot, setSlot] = useState<Date | null>(initialSlot);
  const [employeeId, setEmployeeId] = useState(initialEmployeeId);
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
        .select("id, name, photo_url")
        .eq("professional_id", proId)
        .eq("is_active", true)
        .order("name");
      if (error) throw error;
      return data as { id: string; name: string; photo_url: string | null }[];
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
    clientMode === "existing" ? clientOptions.find((c) => c.key === clientKey) : null;
  const when = slot;
  const finalNamePreview =
    clientMode === "existing" ? (selectedClient?.name ?? "") : clientName.trim();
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
          sub={when ? `às ${formatTime(when, timeZone)} · até ${endTimeLabel}` : undefined}
        >
          <span className="first-letter:uppercase">
            {when ? formatLongDate(when, timeZone) : "Data a definir"}
          </span>
        </UISummaryRow>
        <UISummaryRow icon={User}>{finalNamePreview || "Cliente a definir"}</UISummaryRow>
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
          clientMode === "existing" ? clientOptions.find((c) => c.key === clientKey) : null;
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
      className="flex w-full min-w-0 flex-col min-h-full -m-5 p-5 sm:-m-6 sm:p-6 lg:m-0 lg:p-0 lg:h-full"
    >
      <header className="flex items-center justify-between gap-3 mb-5 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <UIIconBubble icon={CalendarPlus} />
          <div className="min-w-0">
            <h2 className="text-xl font-bold tracking-tight text-foreground">Novo agendamento</h2>
            <p className="text-sm text-muted-foreground">Marque um horário para um cliente.</p>
          </div>
        </div>
      </header>

      <div
        className={cn(
          "flex-1 min-h-0 grid w-full min-w-0 gap-6 lg:overflow-visible lg:gap-10",
          summaryCard ? "lg:grid-cols-[minmax(0,1fr)_320px]" : "lg:grid-cols-[minmax(0,1fr)]",
        )}
      >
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
                      const next = isSelected
                        ? selectedServices.filter((x) => x.id !== s.id)
                        : [...selectedServices, s];
                      setSelectedServices(next);
                      const nextDuration = next.reduce((acc, x) => acc + x.duration_minutes, 0);
                      const isPrefilledSlot =
                        !!slot && !!initialSlot && slot.getTime() === initialSlot.getTime();
                      if (isPrefilledSlot && initialWindowMinutes != null) {
                        if (nextDuration > initialWindowMinutes) {
                          setSlot(null);
                          toast.info(
                            "Esse horário livre não comporta a duração escolhida. Escolha outro horário.",
                          );
                        }
                      } else {
                        setSlot(null);
                      }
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
                      <span className="block truncate text-sm font-semibold">{s.name}</span>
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
                Cadastre um profissional na Equipe para poder criar agendamentos.
              </UINotice>
            ) : (
              <SheetSelect
                title="Profissional responsável"
                placeholder="Selecione o profissional..."
                value={employeeId}
                onChange={setEmployeeId}
                options={(employees ?? []).map((e) => ({
                  value: e.id,
                  label: e.name,
                  avatar: e.photo_url,
                  showAvatar: true,
                }))}
                icon={<User className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />}
              />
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
                  "min-h-[44px] panel-btn text-sm font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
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
                  "min-h-[44px] panel-btn text-sm font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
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
                <SheetSelect
                  title="Cliente"
                  placeholder="Selecione um cliente..."
                  value={clientKey}
                  onChange={(key) => {
                    setClientKey(key);
                    const c = clientOptions.find((o) => o.key === key);
                    if (c) {
                      setClientName(c.name);
                      setPhone(c.phone);
                      setEmail(c.email ?? "");
                    }
                  }}
                  options={clientOptions.map((c) => ({
                    value: c.key,
                    label: c.name,
                    hint: displayPhoneBR(c.phone),
                  }))}
                  icon={<Users className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />}
                />
                {selectedClient && (
                  <div className="flex min-w-0 items-center gap-3 rounded-2xl border border-border bg-muted/50 p-2.5">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-muted text-sm font-bold text-foreground">
                      {selectedClient.name ? selectedClient.name.charAt(0).toUpperCase() : "?"}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-foreground truncate">
                        {selectedClient.name}
                      </p>
                      <p className="text-xs text-muted-foreground truncate">
                        {displayPhoneBR(selectedClient.phone)}
                        {selectedClient.email ? ` · ${selectedClient.email}` : ""}
                      </p>
                    </div>
                  </div>
                )}
                {clientOptions.length === 0 && (
                  <UINotice icon={Info} title="Nenhum cliente cadastrado">
                    Escolha "Cliente novo" — o cliente é cadastrado automaticamente ao agendar.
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
            {slot && totalDuration === 0 && (
              <UINotice
                icon={CalendarClock}
                title={`Horário escolhido: ${formatLongDate(slot, timeZone)} às ${formatTime(slot, timeZone)}`}
              >
                {initialWindowMinutes != null
                  ? `Escolha um serviço de até ${minutesLabel(initialWindowMinutes)} para manter esse horário.`
                  : "Escolha um serviço para confirmar esse horário."}
              </UINotice>
            )}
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

        {summaryCard && <aside className="hidden lg:block">{summaryCard}</aside>}
      </div>

      {summaryCard && <div className="mt-5 lg:hidden shrink-0">{summaryCard}</div>}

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
            className="flex-[1.6] !rounded-full disabled:cursor-not-allowed disabled:opacity-50"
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
    <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">{children}</p>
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
    const d = selectedSlot ? new Date(selectedSlot) : new Date();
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
    for (let d = new Date(first); d < end; d.setDate(d.getDate() + 1)) cells.push(new Date(d));
    while (cells.length % 7 !== 0) cells.push(null);
    return cells;
  }, [monthStart]);

  const dayHasAvailability = (day: Date) =>
    !!proAvail && proAvail.some((r) => r.weekday === weekdayInTimeZone(day, timeZone));

  const canGoPrev = monthStart > new Date(today.getFullYear(), today.getMonth(), 1);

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
                className="grid min-h-[44px] min-w-[44px] place-items-center panel-btn text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="inline-block font-semibold first-letter:uppercase">
                {monthStart.toLocaleDateString("pt-BR", {
                  month: "short",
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
                className="grid min-h-[44px] min-w-[44px] place-items-center panel-btn text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
                const selected = selectedDay && d.toDateString() === selectedDay.toDateString();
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
                Selecione uma data no calendário para ver os horários disponíveis.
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
                            data-selected={selectedSlot?.getTime() === s.getTime()}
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
