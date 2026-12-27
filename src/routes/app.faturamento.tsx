import { privatePageMetadata } from "@/lib/page-metadata";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Banknote,
  CalendarCheck,
  CalendarRange,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Info,
  Pencil,
  Receipt,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/app-shell";
import { OnboardingCard } from "@/components/onboarding-card";
import { useMyProfessional } from "@/hooks/use-my-professional";
import { useUserRole } from "@/hooks/use-user-role";
import { supabase } from "@/integrations/supabase/client";
import { db } from "@/lib/db-tables";
import {
  formatBRL,
  formatTime,
  weekdayInTimeZone,
  zonedDateKey,
  zonedDayBounds,
  zonedMonthBounds,
  zonedTodayKey,
} from "@/lib/booking";
import { EmptyState } from "@/components/empty-state";
import { civilDate, dateKey, pad, parseDateKey, shiftKey } from "@/lib/faturamento-dates";
import { RevenueMedals } from "@/components/faturamento/overview";
import { useFaturamentoOverview } from "@/hooks/use-faturamento-overview";
import { preparedRpc, untypedFrom } from "@/lib/untyped-db";
import { parseDepositReceipts, type DepositReceiptRow } from "@/lib/deposit-receipts";
import { displayServiceName } from "@/lib/display-name";
import { OwnerPushSettings } from "@/components/owner-push-settings";

// Import estático: o calendário tem só ~7 KB de fonte; o lazy() economizava
// pouco no carregamento e cobrava uma requisição extra exatamente no clique
// em "Personalizado" (waterfall percebido como lentidão ao abrir).
import { PeriodCalendar } from "@/components/faturamento/period-calendar";

export const Route = createFileRoute("/app/faturamento")({
  head: () =>
    privatePageMetadata(
      "Faturamento — Zodyn",
      "Veja quanto entrou, quanto falta receber e a comissão da equipe na Zodyn.",
    ),
  component: Page,
});

type PeriodKey = "week" | "month" | "year" | "custom";

type ApptRow = {
  id: string;
  starts_at: string;
  client_name?: string | null;
  employee_id: string | null;
  service_snapshot_name: string;
  service_snapshot_price_cents: number;
  status: string;
  /** 'single' = avulso; 'subscription' = coberto por plano. Ausente antes da migração Stripe. */
  billing_source?: string;
  /** Valor coberto pelo plano (informativo, não é receita avulsa). */
  covered_amount_cents?: number;
};

type EmployeeRow = {
  id: string;
  name: string;
  photo_url: string | null;
  is_active: boolean;
  commission_percent: number;
};

type EmployeeTotal = {
  id: string;
  name: string;
  photo: string | null;
  atendimentos: number;
  receita: number;
  commission: number;
};

const PERIODS: { key: PeriodKey; label: string; recebido: string }[] = [
  { key: "week", label: "Semana", recebido: "Recebido na semana" },
  { key: "month", label: "Mês", recebido: "Recebido no mês" },
  { key: "year", label: "Ano", recebido: "Recebido no ano" },
  { key: "custom", label: "Período", recebido: "Recebido no período" },
];

/** Percentual pt-BR: 199,7% / +199,7% (vírgula, sem espaço antes do %). */
const formatPercent = (pct: number, digits = 1, signed = false) =>
  new Intl.NumberFormat("pt-BR", {
    style: "percent",
    signDisplay: signed ? "exceptZero" : "auto",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(pct / 100);

function anchorKey(todayKey: string, period: PeriodKey, offset: number): string {
  if (offset === 0 || period === "custom") return todayKey;
  const [year, month, day] = todayKey.split("-").map(Number);
  if (period === "week") return dateKey(civilDate(year, month, day + offset * 7));
  if (period === "year") return `${year + offset}-${pad(month)}-${pad(day)}`;
  const total = year * 12 + (month - 1) + offset;
  return `${Math.floor(total / 12)}-${pad((total % 12) + 1)}-01`;
}

function periodBounds(
  key: string,
  period: PeriodKey,
  from: string,
  to: string,
  timeZone: string | null,
): { start: Date; end: Date } {
  const parsed = parseDateKey(key) ?? [2026, 1, 1];
  const [year, month, day] = parsed;

  if (period === "custom") {
    const startParts = parseDateKey(from) ?? parsed;
    const endParts = parseDateKey(to) ?? startParts;
    const first = civilDate(startParts[0], startParts[1], startParts[2]);
    const last = civilDate(endParts[0], endParts[1], endParts[2]);
    const ordered = first <= last ? [first, last] : [last, first];
    return {
      start: zonedDayBounds(
        ordered[0].getUTCFullYear(),
        ordered[0].getUTCMonth() + 1,
        ordered[0].getUTCDate(),
        timeZone,
      ).start,
      end: zonedDayBounds(
        ordered[1].getUTCFullYear(),
        ordered[1].getUTCMonth() + 1,
        ordered[1].getUTCDate() + 1,
        timeZone,
      ).start,
    };
  }

  if (period === "month") return zonedMonthBounds(year, month, timeZone);
  if (period === "year") {
    return {
      start: zonedDayBounds(year, 1, 1, timeZone).start,
      end: zonedDayBounds(year + 1, 1, 1, timeZone).start,
    };
  }

  const back = (weekdayInTimeZone(civilDate(year, month, day), timeZone) + 6) % 7;
  const monday = civilDate(year, month, day - back);
  const sunday = civilDate(year, month, day - back + 6);
  return {
    start: zonedDayBounds(
      monday.getUTCFullYear(),
      monday.getUTCMonth() + 1,
      monday.getUTCDate(),
      timeZone,
    ).start,
    end: zonedDayBounds(
      sunday.getUTCFullYear(),
      sunday.getUTCMonth() + 1,
      sunday.getUTCDate() + 1,
      timeZone,
    ).start,
  };
}

function formatRange(start: Date, end: Date, timeZone: string | null): string {
  const startKey = zonedDateKey(start, timeZone);
  const endKey = zonedDateKey(new Date(end.getTime() - 1), timeZone);
  const format = (key: string, opts: Intl.DateTimeFormatOptions) =>
    civilDate(...(key.split("-").map(Number) as [number, number, number])).toLocaleDateString(
      "pt-BR",
      { timeZone: "UTC", ...opts },
    );
  return `${format(startKey, { day: "2-digit", month: "short" })} — ${format(endKey, {
    day: "2-digit",
    month: "short",
    year: "numeric",
  })}`;
}

function LedgerRow({
  label,
  value,
  strong,
  danger,
}: {
  label: string;
  value: string;
  strong?: boolean;
  danger?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt
        className={`min-w-0 text-sm text-muted-foreground ${strong ? "font-semibold text-foreground" : ""}`}
      >
        {label}
      </dt>
      <dd
        className={`shrink-0 text-right text-sm tabular-nums [overflow-wrap:anywhere] ${strong ? "text-lg font-bold text-foreground" : "font-semibold text-foreground"} ${danger ? "text-destructive" : ""}`}
      >
        {value}
      </dd>
    </div>
  );
}

/** "Hoje · 09:30", "Ontem · 14:00" ou "12 de dez. · 09:30". */
function entryWhen(startsAt: string, todayKey: string, timeZone: string | null): string {
  const date = new Date(startsAt);
  const key = zonedDateKey(date, timeZone);
  const time = formatTime(date, timeZone);
  if (key === todayKey) return `Hoje · ${time}`;
  const toUtc = (k: string) => {
    const [y, m, d] = k.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  if (toUtc(todayKey) - toUtc(key) === 86_400_000) return `Ontem · ${time}`;
  const [y, m, d] = key.split("-").map(Number);
  const label = civilDate(y, m, d).toLocaleDateString("pt-BR", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
  });
  return `${label} · ${time}`;
}

function CommissionEditor({
  employee,
  editing,
  draft,
  canEdit,
  ready,
  pending,
  onStart,
  onDraft,
  onCommit,
  onCancel,
}: {
  employee: EmployeeTotal;
  editing: boolean;
  draft: string;
  canEdit: boolean;
  ready: boolean;
  pending: boolean;
  onStart: () => void;
  onDraft: (value: string) => void;
  onCommit: () => void;
  onCancel: () => void;
}) {
  if (editing) {
    return (
      <div className="flex items-center justify-end gap-1.5">
        <input
          type="text"
          inputMode="decimal"
          min={0}
          max={100}
          autoFocus
          value={draft}
          onChange={(event) => onDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") onCommit();
            if (event.key === "Escape") onCancel();
          }}
          aria-label={`Comissão de ${employee.name} (%)`}
          className="h-11 w-20 rounded-lg border border-border bg-background px-2 text-right text-base font-semibold tabular-nums sm:text-sm"
        />
        <button
          type="button"
          aria-label="Salvar comissão"
          onClick={onCommit}
          disabled={pending}
          className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-accent/15 text-accent transition-colors hover:bg-accent/25 disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-0"
        >
          <Check className="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-label="Cancelar"
          onClick={onCancel}
          className="grid h-11 w-11 shrink-0 place-items-center rounded-lg transition-colors hover:bg-muted"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    );
  }

  return (
    <button
      type="button"
      disabled={!canEdit || !ready}
      onClick={onStart}
      className="inline-flex min-h-[44px] items-center gap-1.5 panel-btn bg-muted px-3 font-semibold tabular-nums text-foreground transition-colors hover:bg-accent/10 disabled:cursor-not-allowed disabled:text-muted-foreground disabled:opacity-60 disabled:saturate-0 disabled:hover:bg-muted"
    >
      {formatPercent(employee.commission, 2)}
      {canEdit && ready && <Pencil className="h-3.5 w-3.5 text-accent" />}
    </button>
  );
}

function Page() {
  const { data: pro, isLoading: proLoading } = useMyProfessional();
  const { canEdit } = useUserRole();
  const queryClient = useQueryClient();
  const timeZone = pro?.timezone ?? null;

  const [period, setPeriod] = useState<PeriodKey>("month");
  const [offset, setOffset] = useState(0);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [showAllEntries, setShowAllEntries] = useState(false);
  const [showAllReceipts, setShowAllReceipts] = useState(false);
  const [selectedBar, setSelectedBar] = useState<string | null>(null);
  const [draft, setDraft] = useState("");

  const todayKey = useMemo(() => zonedTodayKey(timeZone), [timeZone]);
  const selectedKey = useMemo(
    () => anchorKey(todayKey, period, offset),
    [todayKey, period, offset],
  );
  const bounds = useMemo(
    () => periodBounds(selectedKey, period, from, to, timeZone),
    [selectedKey, period, from, to, timeZone],
  );
  // Período anterior de CALENDÁRIO (mês anterior, ano anterior, semana
  // anterior): deslocar pela duração fazia dezembro (31 dias) começar
  // em 31 de outubro e o selo anunciava "-100% em relação a outubro"
  // comparando na prática com novembro. Só o personalizado, sem mês
  // civil, usa a mesma duração imediatamente antes.
  const prevBounds = useMemo(() => {
    if (period === "custom") {
      const duration = bounds.end.getTime() - bounds.start.getTime();
      return { start: new Date(bounds.start.getTime() - duration), end: bounds.start };
    }
    return periodBounds(anchorKey(todayKey, period, offset - 1), period, from, to, timeZone);
  }, [bounds, period, todayKey, offset, from, to, timeZone]);

  const {
    data: raw,
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: [
      "faturamento",
      pro?.id,
      bounds.start.toISOString(),
      bounds.end.toISOString(),
      prevBounds.start.toISOString(),
    ],
    // No período personalizado, só busca com o intervalo fechado: tocar na
    // 1ª data não dispara uma consulta pesada de 1 dia antes da 2ª.
    enabled: !!pro?.id && (period !== "custom" || (!!from && !!to)),
    placeholderData: (prev) => prev,
    queryFn: async () => {
      const proId = pro!.id;
      const PAGE = 1000;
      const MAX_PAGES = 20;
      const BASE_COLS =
        "id, starts_at, client_name, employee_id, service_snapshot_name, service_snapshot_price_cents, status";

      const fetchApptPage = async (
        range: number,
        rangeBounds: { start: Date; end: Date } = bounds,
      ): Promise<ApptRow[]> => {
        let result = await supabase
          .from(db.agendamentos)
          .select(`${BASE_COLS}, billing_source, covered_amount_cents`)
          .eq("professional_id", proId)
          .gte("starts_at", rangeBounds.start.toISOString())
          .lt("starts_at", rangeBounds.end.toISOString())
          .order("starts_at", { ascending: true })
          .order("id", { ascending: true })
          .range(range, range + PAGE - 1);
        // Base anterior à migração Stripe: colunas novas ausentes → reconsulta.
        if (
          result.error &&
          (result.error.code === "42703" ||
            /billing_source|covered_amount_cents/i.test(result.error.message))
        ) {
          const fallback = await supabase
            .from(db.agendamentos)
            .select(BASE_COLS)
            .eq("professional_id", proId)
            .gte("starts_at", rangeBounds.start.toISOString())
            .lt("starts_at", rangeBounds.end.toISOString())
            .order("starts_at", { ascending: true })
            .order("id", { ascending: true })
            .range(range, range + PAGE - 1);
          result = fallback as typeof result;
        }
        if (result.error) throw result.error;
        return (result.data ?? []) as unknown as ApptRow[];
      };

      // Count + funcionários entram já na 1ª ida (paralelo).
      const [countResult, withCommission] = await Promise.all([
        supabase
          .from(db.agendamentos)
          .select("id", { count: "exact", head: true })
          .eq("professional_id", proId)
          .gte("starts_at", bounds.start.toISOString())
          .lt("starts_at", bounds.end.toISOString()),
        // RPC definer: commission_percent não é mais legível direto da
        // tabela (grant por coluna). Antes da migração, cai no select.
        (async () => {
          const rpc = await preparedRpc<EmployeeRow[]>("get_my_employees", {
            p_professional_id: proId,
          });
          if (!rpc.error) return rpc;
          return supabase
            .from(db.funcionarios)
            .select("id, name, photo_url, is_active, commission_percent")
            .eq("professional_id", proId);
        })(),
      ]);

      let appts: ApptRow[];
      if (countResult.error) {
        // Sem count → paginando sequencialmente (compatibilidade).
        const rows: ApptRow[] = [];
        for (let range = 0; ; range += PAGE) {
          const page = await fetchApptPage(range);
          rows.push(...page);
          if (page.length < PAGE || rows.length >= PAGE * MAX_PAGES) break;
        }
        appts = rows;
      } else {
        // Todas as páginas em paralelo: 2 idas no total em vez de N+1.
        const pageCount = Math.min(
          Math.max(1, Math.ceil((countResult.count ?? 0) / PAGE)),
          MAX_PAGES,
        );
        const pages = await Promise.all(
          Array.from({ length: pageCount }, (_, page) => fetchApptPage(page * PAGE)),
        );
        appts = pages.flat();
      }

      let employees: EmployeeRow[] = [];
      let commissionReady = true;
      if (withCommission.error) {
        const code = withCommission.error.code ?? "";
        const missingColumn =
          code === "42703" || /commission_percent/i.test(withCommission.error.message);
        if (!missingColumn) throw withCommission.error;
        commissionReady = false;
        const fallback = await supabase
          .from(db.funcionarios)
          .select("id, name, photo_url, is_active")
          .eq("professional_id", proId);
        if (fallback.error) throw fallback.error;
        employees = (fallback.data ?? []).map((e) => ({
          id: e.id,
          name: e.name,
          photo_url: e.photo_url,
          is_active: e.is_active,
          commission_percent: 0,
        }));
      } else {
        employees = (withCommission.data ?? []) as EmployeeRow[];
      }

      // Anterior equivalente só para o delta do recebido. Se falhar,
      // a tela segue sem o selo (nunca um delta inventado).
      let prevAppts: ApptRow[] | null = null;
      try {
        const rows: ApptRow[] = [];
        for (let range = 0; ; range += PAGE) {
          const page = await fetchApptPage(range, prevBounds);
          rows.push(...page);
          if (page.length < PAGE || rows.length >= PAGE * MAX_PAGES) break;
        }
        prevAppts = rows;
      } catch {
        prevAppts = null;
      }

      return { appts, employees, commissionReady, prevAppts };
    },
  });

  // Visão fixa (hoje / 7 dias / mês / histórico) + medalhas de faturamento.
  // Compartilhada com o painel via mesma queryKey (cache unificado).
  const { data: overview, isError: overviewError } = useFaturamentoOverview(pro?.id, timeZone);

  // Comprovantes de sinal/total antecipado confirmado pelo webhook
  // (payment_transactions). Independente do período selecionado: é o
  // registro do que já foi pago, com refetch de 1 min para aparecer na
  // hora com a tela aberta. Erro/ausência não inventa entrada nenhuma.
  const { data: depositReceipts } = useQuery({
    queryKey: ["sinais-pagos", pro?.id],
    enabled: !!pro?.id,
    staleTime: 30_000,
    refetchInterval: 60_000,
    retry: false,
    queryFn: async () => {
      const { data, error } = await untypedFrom<DepositReceiptRow[]>("payment_transactions")
        .select("id,amount_cents,created_at,metadata")
        .eq("professional_id", pro!.id)
        .eq("status", "confirmed")
        .eq("kind", "single")
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) return [];
      return parseDepositReceipts(data ?? []);
    },
  });

  const saveCommission = useMutation({
    mutationFn: async ({ id, percent }: { id: string; percent: number }) => {
      const { data: updatedRows, error } = await supabase
        .from(db.funcionarios)
        .update({ commission_percent: percent })
        .eq("id", id)
        .eq("professional_id", pro!.id)
        .select("id");
      if (error) throw error;
      if (!updatedRows || updatedRows.length !== 1) {
        throw new Error("comissão não aplicada");
      }
    },
    onSuccess: () => {
      setEditing(null);
      toast.success("Comissão atualizada.");
      void queryClient.invalidateQueries({ queryKey: ["faturamento"] });
    },
    onError: (error) => {
      toast.error(`Não foi possível salvar a comissão. ${error.message}`);
    },
  });

  const summary = useMemo(() => {
    if (!raw) return null;
    const active = raw.appts.filter((a) => a.status !== "cancelled");
    // Faturamento avulso: serviços com preço comercial cobrados ao cliente.
    // Atendimentos incluídos em plano (billing_source='subscription') têm
    // service_snapshot_price_cents=0 e NÃO somam receita avulsa nem comissão;
    // a receita recorrente vem de payment_transactions (Stripe) separadamente.
    const singleOnly = active.filter((a) => (a.billing_source ?? "single") !== "subscription");
    const gross = singleOnly.reduce((sum, a) => sum + a.service_snapshot_price_cents, 0);
    const coveredByPlans = active.reduce((sum, a) => sum + (a.covered_amount_cents ?? 0), 0);
    const subscriptionVisits = active.filter((a) => a.billing_source === "subscription").length;
    const byEmployee = new Map<string, EmployeeTotal>();
    for (const employee of raw.employees) {
      byEmployee.set(employee.id, {
        id: employee.id,
        name: employee.name,
        photo: employee.photo_url,
        atendimentos: 0,
        receita: 0,
        commission: Number(employee.commission_percent) || 0,
      });
    }
    let unassignedCount = 0;
    let unassignedRevenue = 0;
    for (const appt of active) {
      const employee = appt.employee_id ? byEmployee.get(appt.employee_id) : null;
      if (employee) {
        employee.atendimentos += 1;
        employee.receita += appt.service_snapshot_price_cents;
      } else {
        unassignedCount += 1;
        unassignedRevenue += appt.service_snapshot_price_cents;
      }
    }
    const employees = [...byEmployee.values()]
      .filter((e) => e.atendimentos > 0)
      .sort((a, b) => b.receita - a.receita);
    const commissions = employees.reduce(
      (sum, e) => sum + Math.round((e.receita * e.commission) / 100),
      0,
    );
    // Conceito Dinheiro: o que já entrou x o que falta receber, dividindo
    // as entradas do período pelo horário do atendimento. Somando os dois
    // dá o total do período (gross), sem mudar nenhum cálculo existente.
    const now = Date.now();
    const past = singleOnly.filter((a) => Date.parse(a.starts_at) <= now);
    const future = singleOnly.filter((a) => Date.parse(a.starts_at) > now);
    const recebido = past.reduce((sum, a) => sum + a.service_snapshot_price_cents, 0);
    const aReceber = future.reduce((sum, a) => sum + a.service_snapshot_price_cents, 0);
    const entradas = [...past]
      .sort((a, b) => Date.parse(b.starts_at) - Date.parse(a.starts_at))
      .map((a) => ({
        id: a.id,
        // Nome real do cliente; serviço vai no detalhe. Sem forma de
        // pagamento: ela não existe nesta base, então não é exibida.
        clientName: a.client_name?.trim() || displayServiceName(a.service_snapshot_name),
        name: displayServiceName(a.service_snapshot_name),
        startsAt: a.starts_at,
        value: a.service_snapshot_price_cents,
      }));
    // Gráfico de entradas, somando só o que já entrou (mesma base das
    // entradas). Ano agrupa por mês: 12 barras largas (jan–dez) em vez
    // de ~52 semanas finas com labels colando nas bordas. Os demais
    // períodos seguem em blocos de 7 dias a partir do início do período.
    const startKey = zonedDateKey(bounds.start, timeZone);
    const endKey = zonedDateKey(bounds.end, timeZone);
    const toUtcDay = (key: string) => {
      const [y, m, d] = key.split("-").map(Number);
      return Date.UTC(y, m - 1, d);
    };
    const periodDays = Math.max(1, Math.round((toUtcDay(endKey) - toUtcDay(startKey)) / 86400000));
    const byDay = new Map<string, number>();
    for (const a of past) {
      const key = zonedDateKey(new Date(a.starts_at), timeZone);
      byDay.set(key, (byDay.get(key) ?? 0) + a.service_snapshot_price_cents);
    }
    const chartEntradas =
      period === "year"
        ? Array.from({ length: 12 }, (_, index) => {
            const year = Number(startKey.slice(0, 4));
            const month = index + 1;
            const monthKey = `${year}-${pad(month)}`;
            let value = 0;
            for (const [dayKey, dayValue] of byDay) {
              if (dayKey.startsWith(`${monthKey}-`)) value += dayValue;
            }
            const monthDate = civilDate(year, month, 1);
            const shortLabel = monthDate
              .toLocaleDateString("pt-BR", { timeZone: "UTC", month: "short" })
              .replace(/\.$/, "");
            const longLabel = monthDate.toLocaleDateString("pt-BR", {
              timeZone: "UTC",
              month: "long",
              year: "numeric",
            });
            return {
              key: monthKey,
              label: shortLabel,
              detailLabel: longLabel.charAt(0).toUpperCase() + longLabel.slice(1),
              value,
            };
          })
        : Array.from({ length: Math.ceil(periodDays / 7) }, (_, week) => {
            const chunkStart = shiftKey(startKey, week * 7);
            let value = 0;
            for (let i = 0; i < 7 && week * 7 + i < periodDays; i += 1) {
              value += byDay.get(shiftKey(chunkStart, i)) ?? 0;
            }
            const [, m, d] = chunkStart.split("-");
            return {
              key: chunkStart,
              label: period === "month" ? `Sem ${week + 1}` : `${d}/${m}`,
              detailLabel: `Semana de ${d}/${m}`,
              value,
            };
          });
    // Delta vs anterior equivalente, truncado no mesmo tempo decorrido
    // (mês em curso não compara metade com mês cheio).
    const duration = bounds.end.getTime() - bounds.start.getTime();
    const elapsed = Math.min(Math.max(now - bounds.start.getTime(), 0), duration);
    // Período em curso: anterior só até o mesmo tempo decorrido (mês
    // pela metade não compara com mês cheio). Período já encerrado:
    // anterior inteiro, mesmo se ele for mais longo (outubro x novembro).
    const prevCutoff =
      bounds.end.getTime() <= now
        ? prevBounds.end.getTime()
        : Math.min(prevBounds.start.getTime() + elapsed, prevBounds.end.getTime());
    const prevRecebido =
      raw.prevAppts === null || bounds.start.getTime() > now
        ? null
        : raw.prevAppts
            .filter(
              (a) =>
                a.status !== "cancelled" &&
                (a.billing_source ?? "single") !== "subscription" &&
                Date.parse(a.starts_at) < prevCutoff,
            )
            .reduce((sum, a) => sum + a.service_snapshot_price_cents, 0);
    return {
      recebido,
      recebidoCount: past.length,
      aReceber,
      aReceberCount: future.length,
      entradas,
      chartEntradas,
      prevRecebido,
      gross,
      commissions,
      net: gross - commissions,
      atendimentos: active.length,
      ticket: active.length ? Math.round(gross / active.length) : 0,
      // Métrica informativa: valor que o plano cobriu (não é receita avulsa
      // nem comissão). A receita recorrente da assinatura é medida em
      // payment_transactions / Stripe, separada do faturamento avulso.
      coveredByPlans,
      subscriptionVisits,
      employees,
      unassignedCount,
      unassignedRevenue,
    };
  }, [raw, bounds, prevBounds, timeZone, period]);

  function exportEntradasCsv() {
    if (!summary || summary.entradas.length === 0) return;
    const escape = (value: string) => `"${value.replace(/"/g, '""')}"`;
    const lines = [
      "Data;Cliente;Serviço;Valor (R$)",
      ...summary.entradas.map((entry) =>
        [
          escape(entryWhen(entry.startsAt, todayKey, timeZone)),
          escape(entry.clientName),
          escape(entry.name),
          (entry.value / 100).toFixed(2).replace(".", ","),
        ].join(";"),
      ),
    ];
    const blob = new Blob([`\uFEFF${lines.join("\r\n")}`], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `entradas-${zonedDateKey(bounds.start, timeZone)}-a-${zonedDateKey(new Date(bounds.end.getTime() - 1), timeZone)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  function commitCommission(employee: EmployeeTotal) {
    const percent = Number(draft.replace(",", "."));
    if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
      toast.error("Informe um percentual entre 0 e 100.");
      return;
    }
    saveCommission.mutate({ id: employee.id, percent });
  }

  if (!proLoading && !pro) {
    return (
      <AppShell title="Dinheiro">
        <OnboardingCard />
      </AppShell>
    );
  }

  const commissionRate = summary && summary.gross ? (summary.commissions / summary.gross) * 100 : 0;
  const periodLabel = formatRange(bounds.start, bounds.end, timeZone);
  // Delta do recebido vs período anterior equivalente (só com base > 0).
  const deltaPct =
    summary && summary.prevRecebido !== null && summary.prevRecebido > 0
      ? ((summary.recebido - summary.prevRecebido) / summary.prevRecebido) * 100
      : null;
  const deltaLabel =
    period === "month"
      ? `em relação a ${prevBounds.start.toLocaleDateString("pt-BR", {
          month: "long",
          timeZone: timeZone ?? undefined,
        })}`
      : "vs período anterior";
  // Ano agrupa por mês; os demais períodos, por semana.
  const chartTitle = period === "year" ? "Entradas por mês" : "Entradas por semana";
  // Seletor do gráfico (desktop): nome do mês em curso ou o intervalo.
  const chartNavLabel =
    period === "month"
      ? bounds.start.toLocaleDateString("pt-BR", {
          month: "long",
          timeZone: timeZone ?? undefined,
        })
      : periodLabel;

  return (
    <AppShell
      title="Dinheiro"
      description="Quanto entrou e quanto falta receber"
      actions={
        <button
          type="button"
          onClick={exportEntradasCsv}
          disabled={!summary || summary.entradas.length === 0}
          className="inline-flex min-h-[48px] items-center gap-2 rounded-full border border-border bg-card px-5 font-semibold text-foreground shadow-[var(--shadow-card)] transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Download className="h-4 w-4" /> Exportar
        </button>
      }
    >
      {isError && (
        <EmptyState
          variant="error"
          icon={AlertTriangle}
          title="Não foi possível carregar o dinheiro"
          description="Os dados não vieram do servidor. Isso não quer dizer que entrou zero."
          className="mb-3 rounded-3xl lg:mb-4"
          action={
            <button
              type="button"
              onClick={() => void refetch()}
              className="min-h-[44px] panel-btn bg-primary px-4 text-sm font-semibold text-primary-foreground transition-opacity duration-150 hover:opacity-90"
            >
              Tentar novamente
            </button>
          }
        />
      )}

      {/* Seletor de período em pílula + navegação do período */}
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center lg:mb-4 lg:gap-3">
        <div
          className="flex w-full min-w-0 items-center gap-0.5 rounded-full bg-secondary p-1 sm:w-auto sm:flex-none sm:gap-1"
          role="tablist"
          aria-label="Período"
        >
          {PERIODS.map((item) => (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={period === item.key}
              data-selected={period === item.key}
              onClick={() => {
                if (item.key === "custom" && !from) {
                  setFrom(shiftKey(todayKey, -29));
                  setTo(todayKey);
                }
                setPeriod(item.key);
                setOffset(0);
                setEditing(null);
                setSelectedBar(null);
              }}
              className="min-h-[44px] min-w-0 flex-1 whitespace-nowrap panel-btn px-1 text-xs font-semibold min-[380px]:px-3 min-[380px]:text-sm text-muted-foreground transition-colors duration-150 hover:text-foreground sm:flex-none sm:px-4 data-[selected=true]:bg-medal data-[selected=true]:text-medal-foreground data-[selected=true]:hover:text-medal-foreground"
            >
              {item.label}
            </button>
          ))}
        </div>
        {period !== "custom" && (
          <div className="flex w-full min-w-0 items-center justify-between gap-1 rounded-full border border-border bg-card p-1 shadow-[var(--shadow-card)] sm:w-auto sm:justify-start lg:hidden">
            <button
              type="button"
              aria-label="Período anterior"
              onClick={() => setOffset((value) => value - 1)}
              className="grid min-h-[44px] min-w-[44px] shrink-0 place-items-center panel-btn transition-colors duration-150 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="min-w-0 flex-1 break-words px-1 text-center text-[13px] font-semibold leading-snug text-foreground sm:min-w-32 sm:flex-none sm:text-sm">
              {periodLabel}
            </span>
            <button
              type="button"
              aria-label="Próximo período"
              onClick={() => setOffset((value) => value + 1)}
              className="grid min-h-[44px] min-w-[44px] shrink-0 place-items-center panel-btn transition-colors duration-150 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>

      {period === "custom" && (
        <section
          className="stat-card mb-4 min-w-0 rounded-3xl p-3 sm:p-5 lg:mb-4"
          aria-label="Intervalo personalizado"
        >
          <div className="mx-auto mb-3 flex w-full flex-wrap items-center justify-between gap-3 lg:max-w-[680px]">
            <div className="flex min-w-0 items-center gap-3">
              <span
                aria-hidden
                className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-accent/10 text-accent"
              >
                <CalendarRange className="h-[18px] w-[18px]" strokeWidth={2} />
              </span>
              <div className="min-w-0">
                <h2 className="text-base font-semibold tracking-tight text-foreground">
                  Intervalo personalizado
                </h2>
                <p className="text-xs leading-snug text-muted-foreground">
                  Toque em uma data para começar e em outra para terminar
                </p>
              </div>
            </div>
            <span className="shrink-0 rounded-full bg-muted px-2.5 py-1 text-[11px] font-semibold text-muted-foreground">
              {periodLabel}
            </span>
          </div>
          <div className="mx-auto w-full min-w-0 lg:max-w-[680px]">
            <PeriodCalendar
              from={from}
              to={to}
              todayKey={todayKey}
              timeZone={timeZone}
              onChange={(nextFrom, nextTo) => {
                setFrom(nextFrom);
                setTo(nextTo);
                setEditing(null);
              }}
            />
          </div>
        </section>
      )}

      {/* Conceito Dinheiro: card grande do recebido + Hoje / A receber.
          Sem KPIs densos: atendimentos e ticket moram no Relatório, o
          gráfico também; aqui ficam as entradas e o fechamento. */}
      <div className="mb-4 grid grid-cols-2 items-stretch gap-3 lg:grid-cols-3 lg:gap-4">
        {isLoading || proLoading || !summary ? (
          <>
            <div
              className="stat-card col-span-2 min-w-0 rounded-3xl p-5 lg:col-span-1"
              role="status"
              aria-label="Carregando recebido do período"
            >
              <div className="skeleton h-4 w-36" />
              <div className="skeleton mt-3 h-10 w-44 max-w-full" />
              <div className="skeleton mt-3 h-4 w-32" />
            </div>
            {Array.from({ length: 2 }).map((_, index) => (
              <div
                key={index}
                className="stat-card min-w-0 rounded-3xl p-4 sm:p-5"
                role="status"
                aria-label="Carregando valores"
              >
                <div className="skeleton h-4 w-16" />
                <div className="skeleton mt-2 h-8 w-24 max-w-full" />
                <div className="skeleton mt-2 h-3 w-20 max-w-full" />
              </div>
            ))}
          </>
        ) : (
          <>
            <section
              aria-label="Recebido no período"
              className="stat-card col-span-2 min-w-0 rounded-3xl p-5 sm:p-6 lg:col-span-1"
            >
              {/* Desktop: ícone em círculo no topo do KPI (referência). */}
              <span
                aria-hidden
                className="mb-3 hidden h-11 w-11 place-items-center rounded-xl bg-secondary text-medal lg:grid"
              >
                <CalendarCheck className="h-5 w-5" strokeWidth={2} />
              </span>
              <p className="min-w-0 text-sm text-muted-foreground">
                {PERIODS.find((item) => item.key === period)?.recebido}
                <span className="block text-xs">
                  {periodLabel} · {summary.recebidoCount}{" "}
                  {summary.recebidoCount === 1
                    ? "atendimento já passado"
                    : "atendimentos já passados"}
                </span>
              </p>
              <div className="mt-1 flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
                <p className="min-w-0 text-[32px] font-bold leading-tight tracking-tight tabular-nums [overflow-wrap:anywhere] sm:text-4xl">
                  {formatBRL(summary.recebido)}
                </p>
                {/* Mobile: delta em pill verde ao lado do valor. */}
                {deltaPct !== null && (
                  <span
                    className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-sm font-semibold tabular-nums lg:hidden ${
                      deltaPct >= 0
                        ? "bg-success/15 text-success"
                        : "bg-destructive/10 text-destructive"
                    }`}
                  >
                    {deltaPct >= 0 ? "↑" : "↓"} {formatPercent(deltaPct, 1, true)}
                  </span>
                )}
              </div>
              {/* Mobile também diz contra o que compara (antes só a
                  pill "-100%" sem referência nenhuma). */}
              {deltaPct !== null && (
                <p className="mt-1.5 text-xs text-muted-foreground lg:hidden">{deltaLabel}</p>
              )}
              {/* Desktop: delta como linha verde abaixo do valor. */}
              {deltaPct !== null && (
                <p
                  className={`mt-1.5 hidden text-sm font-semibold tabular-nums lg:block ${
                    deltaPct >= 0 ? "text-success" : "text-destructive"
                  }`}
                >
                  {deltaPct >= 0 ? "↑" : "↓"} {formatPercent(deltaPct, 1, true)} {deltaLabel}
                </p>
              )}
            </section>
            <section
              aria-label="Recebido hoje"
              className="stat-card min-w-0 rounded-3xl p-4 sm:p-5"
            >
              <div className="flex min-w-0 items-start justify-between gap-2 lg:flex-col lg:items-start">
                <span
                  aria-hidden
                  className="order-2 grid h-9 w-9 shrink-0 place-items-center rounded-full bg-secondary text-medal lg:order-1 lg:mb-3 lg:h-11 lg:w-11 lg:rounded-xl"
                >
                  <Banknote className="h-[18px] w-[18px] lg:h-5 lg:w-5" strokeWidth={2} />
                </span>
                <p className="order-1 min-w-0 text-sm text-muted-foreground lg:order-2">
                  Hoje (concluídos)
                </p>
              </div>
              {overviewError ? (
                <>
                  <p className="mt-1 text-2xl font-bold leading-tight">—</p>
                  <p className="mt-1 text-xs leading-snug text-muted-foreground">
                    indisponível agora
                  </p>
                </>
              ) : !overview ? (
                <div
                  className="skeleton mt-2 h-8 w-24 max-w-full"
                  role="status"
                  aria-label="Carregando hoje"
                />
              ) : (
                <>
                  <p className="mt-1 break-words [overflow-wrap:anywhere] text-[clamp(15px,4.8vw,24px)] font-bold leading-tight tracking-tight tabular-nums sm:text-[28px]">
                    {formatBRL(overview.day)}
                  </p>
                  <p className="mt-1 text-sm leading-snug text-muted-foreground">
                    {overview.todayCount}{" "}
                    {overview.todayCount === 1 ? "agendamento" : "agendamentos"} hoje no total
                  </p>
                </>
              )}
            </section>
            <section aria-label="A receber" className="stat-card min-w-0 rounded-3xl p-4 sm:p-5">
              <div className="flex min-w-0 items-start justify-between gap-2 lg:flex-col lg:items-start">
                <span
                  aria-hidden
                  className="order-2 grid h-9 w-9 shrink-0 place-items-center rounded-full bg-secondary text-medal lg:order-1 lg:mb-3 lg:h-11 lg:w-11 lg:rounded-xl"
                >
                  <Clock className="h-[18px] w-[18px] lg:h-5 lg:w-5" strokeWidth={2} />
                </span>
                <p className="order-1 min-w-0 text-sm text-muted-foreground lg:order-2">
                  A receber
                </p>
              </div>
              <p className="mt-1 break-words [overflow-wrap:anywhere] text-[clamp(15px,4.8vw,24px)] font-bold leading-tight tracking-tight tabular-nums sm:text-[28px]">
                {formatBRL(summary.aReceber)}
              </p>
              <p className="mt-1 text-sm leading-snug text-muted-foreground">
                {summary.aReceberCount === 0
                  ? "nada agendado no período"
                  : `${summary.aReceberCount} ${summary.aReceberCount === 1 ? "agendamento futuro" : "agendamentos futuros"}`}
              </p>
            </section>
          </>
        )}
      </div>

      {/* Comprovantes de sinal/total antecipado: registro visível do que
          o webhook confirmou, sem depender do período. O meio (Pix/cartão)
          não é cravado porque o checkout segue a conta Connect. */}
      <section
        aria-label="Sinais e pagamentos antecipados recebidos"
        className="stat-card mb-4 min-w-0 rounded-3xl p-4 sm:p-5 lg:mb-4 lg:p-6"
      >
        <div className="flex min-w-0 items-center gap-3">
          <span
            aria-hidden
            className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-accent/10 text-accent"
          >
            <Receipt className="h-[18px] w-[18px]" strokeWidth={2} />
          </span>
          <div className="min-w-0">
            <h2 className="text-base font-semibold tracking-tight text-foreground">
              Sinais e pagamentos antecipados
            </h2>
            <p className="text-xs leading-snug text-muted-foreground">
              Comprovante de cada sinal ou total pago antes do atendimento
            </p>
          </div>
        </div>

        {pro?.slug && <OwnerPushSettings slug={pro.slug} />}

        {!depositReceipts || depositReceipts.length === 0 ? (
          <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
            Nenhum sinal pago ainda. Quando um cliente pagar o sinal ou o total antecipado, o
            comprovante aparece aqui na hora e o menu Dinheiro ganha um aviso.
          </p>
        ) : (
          <>
            <ul className="mt-2 divide-y divide-border/60" aria-label="Comprovantes de sinal pago">
              {(showAllReceipts ? depositReceipts : depositReceipts.slice(0, 5)).map((receipt) => (
                <li key={receipt.id} className="flex min-w-0 items-center gap-3 py-3">
                  <span
                    aria-hidden
                    className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-secondary text-medal"
                  >
                    <Check className="h-5 w-5" strokeWidth={2} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="flex min-w-0 flex-wrap items-center gap-2">
                      <span
                        className="line-clamp-2 break-words text-sm font-semibold text-foreground"
                        title={receipt.clientName}
                      >
                        {receipt.clientName}
                      </span>
                      <span className="shrink-0 rounded-full bg-success/15 px-2 py-0.5 text-[11px] font-bold text-success">
                        {receipt.paidFull ? "Total pago antecipado" : "Sinal pago"}
                      </span>
                    </p>
                    <p className="break-words text-xs leading-snug tabular-nums text-muted-foreground">
                      {displayServiceName(receipt.serviceName)}
                      {receipt.startsAt
                        ? ` · atendimento ${entryWhen(receipt.startsAt, todayKey, timeZone)}`
                        : ""}
                      {` · recebido ${entryWhen(receipt.finalizedAt, todayKey, timeZone)}`}
                    </p>
                  </div>
                  <span className="shrink-0 text-right text-sm font-bold tabular-nums [overflow-wrap:anywhere]">
                    + {formatBRL(receipt.amountCents)}
                  </span>
                </li>
              ))}
            </ul>
            <div className="mt-3 flex flex-wrap gap-2">
              {depositReceipts.length > 5 && (
                <button
                  type="button"
                  onClick={() => setShowAllReceipts((v) => !v)}
                  aria-expanded={showAllReceipts}
                  className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-full border border-medal/60 px-5 font-semibold text-medal transition-colors duration-150 hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {showAllReceipts ? "Mostrar menos" : "Ver todos os comprovantes"}
                </button>
              )}
              <Link
                to="/app/agendamentos"
                className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-full border border-border px-5 font-semibold text-foreground transition-colors duration-150 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Ver na Agenda <ArrowRight className="h-4 w-4 shrink-0" aria-hidden />
              </Link>
            </div>
          </>
        )}
      </section>

      {/* Gráfico de entradas (por semana; no ano, por mês) + O que entrou
          recentemente nos dois tamanhos (paridade: antes o gráfico e o
          filtro por semana/mês só existiam no desktop). Mobile empilha:
          gráfico, depois Últimas entradas com o título fora do card. */}
      {summary && (
        <div className="mb-4 grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:items-stretch">
          <section
            aria-label={chartTitle}
            className="stat-card flex min-w-0 flex-col rounded-3xl p-4 sm:p-5 lg:p-6"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-base font-bold tracking-tight text-foreground">{chartTitle}</h2>
                <p className="mt-0.5 text-sm text-muted-foreground">
                  {period === "month" ? "Últimas 4 semanas" : periodLabel}
                </p>
              </div>
              {period !== "custom" && (
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    aria-label="Período anterior"
                    onClick={() => setOffset((value) => value - 1)}
                    className="grid min-h-[44px] min-w-[44px] place-items-center rounded-full transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <span className="min-w-0 break-words text-sm font-semibold capitalize text-foreground">
                    {chartNavLabel}
                  </span>
                  <button
                    type="button"
                    aria-label="Próximo período"
                    onClick={() => setOffset((value) => value + 1)}
                    className="grid min-h-[44px] min-w-[44px] place-items-center rounded-full transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              )}
            </div>
            {summary.chartEntradas.every((bar) => bar.value === 0) ? (
              <p className="mt-3 flex flex-1 items-center text-sm leading-relaxed text-muted-foreground">
                Nada entrou neste período ainda. {period === "year" ? "Os meses" : "As semanas"}{" "}
                aparecem aqui com os atendimentos.
              </p>
            ) : (
              <>
                {/* px-3 afasta barras/labels das bordas do card; gap menor
                    no ano deixa as 12 barras mais largas. */}
                <div
                  className={`mt-5 flex h-44 w-full min-w-0 flex-1 items-end px-3 ${
                    summary.chartEntradas.length > 12 ? "gap-1.5" : "gap-1 sm:gap-2"
                  }`}
                >
                  {summary.chartEntradas.map((bar) => {
                    const maxBar = Math.max(...summary.chartEntradas.map((b) => b.value), 1);
                    const isMax = bar.value === maxBar && bar.value > 0;
                    const isSelected = selectedBar === bar.key;
                    return (
                      <button
                        key={bar.key}
                        type="button"
                        onClick={() => setSelectedBar(isSelected ? null : bar.key)}
                        aria-label={`${bar.detailLabel}: ${formatBRL(bar.value)}`}
                        aria-pressed={isSelected}
                        className="flex h-full min-h-[24px] min-w-0 flex-1 items-end"
                      >
                        <span
                          aria-hidden
                          title={`${bar.detailLabel}: ${formatBRL(bar.value)}`}
                          className={`mx-auto w-full max-w-16 rounded-t-lg transition-colors ${
                            bar.value === 0
                              ? "bg-muted-foreground/15"
                              : isMax || isSelected
                                ? "bg-medal"
                                : "bg-medal/25"
                          }`}
                          style={{
                            height: `${bar.value === 0 ? 3 : Math.max((bar.value / maxBar) * 100, 8)}%`,
                          }}
                        />
                      </button>
                    );
                  })}
                </div>
                <div
                  className={`mt-2.5 flex w-full min-w-0 px-3 ${
                    summary.chartEntradas.length > 12 ? "gap-1.5" : "gap-1 sm:gap-2"
                  }`}
                  aria-hidden
                >
                  {summary.chartEntradas.map((bar, index) => {
                    // Até 12 barras (ano/mês): todos os labels, espaçados.
                    // Acima disso, um a cada `step`; o último só entra se
                    // não colar no anterior (ex.: 10/12 x 31/12 no ano).
                    const total = summary.chartEntradas.length;
                    const step = Math.max(1, Math.ceil(total / 8));
                    const lastShown = Math.floor((total - 1) / step) * step;
                    const showLabel =
                      total <= 12 ||
                      index % step === 0 ||
                      (index === total - 1 && index - lastShown >= Math.max(2, step - 2));
                    return (
                      <span
                        key={bar.key}
                        className={`min-w-0 flex-1 whitespace-nowrap text-center text-[10px] font-semibold tabular-nums leading-none sm:text-xs ${
                          selectedBar === bar.key ? "text-medal" : "text-muted-foreground"
                        }`}
                      >
                        {showLabel ? bar.label : ""}
                      </span>
                    );
                  })}
                </div>
                {selectedBar &&
                  (() => {
                    const bar = summary.chartEntradas.find((b) => b.key === selectedBar);
                    return bar ? (
                      <p className="mt-3 px-3 text-xs text-muted-foreground">
                        {bar.detailLabel}:{" "}
                        <span className="font-bold tabular-nums text-medal">
                          {formatBRL(bar.value)}
                        </span>
                      </p>
                    ) : null;
                  })()}
              </>
            )}
          </section>

          <div className="min-w-0">
            <h2 className="mb-3 text-lg font-bold tracking-tight text-foreground lg:hidden">
              Últimas entradas
            </h2>
            <section
              aria-label="Últimas entradas"
              className="stat-card min-w-0 rounded-3xl p-4 sm:p-5 lg:h-full lg:p-6"
            >
              <h2 className="hidden text-base font-bold tracking-tight text-foreground lg:block">
                O que entrou recentemente
              </h2>
              {summary.entradas.length === 0 ? (
                <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                  Nada entrou neste período ainda. Quando houver atendimentos, eles aparecem aqui.
                </p>
              ) : (
                <>
                  <ul className="divide-y divide-border/60 lg:mt-2">
                    {(showAllEntries ? summary.entradas : summary.entradas.slice(0, 3)).map(
                      (entry) => (
                        <li key={entry.id} className="flex min-w-0 items-center gap-3 py-3">
                          {/* Ícone genérico: a forma de pagamento não existe
                              nesta base, então nenhum método é rotulado. */}
                          <span
                            aria-hidden
                            className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-secondary text-medal"
                          >
                            <Receipt className="h-5 w-5" strokeWidth={2} />
                          </span>
                          <div className="min-w-0 flex-1">
                            <p
                              className="line-clamp-2 break-words text-sm font-semibold text-foreground"
                              title={entry.clientName}
                            >
                              {entry.clientName}
                            </p>
                            <p className="break-words text-xs leading-snug tabular-nums text-muted-foreground">
                              {entry.name} · {entryWhen(entry.startsAt, todayKey, timeZone)}
                            </p>
                          </div>
                          <span className="shrink-0 text-right text-sm font-bold tabular-nums [overflow-wrap:anywhere]">
                            + {formatBRL(entry.value)}
                          </span>
                        </li>
                      ),
                    )}
                  </ul>
                  {summary.entradas.length > 3 && (
                    <button
                      type="button"
                      onClick={() => setShowAllEntries((v) => !v)}
                      aria-expanded={showAllEntries}
                      className="mt-3 flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full border border-medal/60 px-5 font-semibold text-medal transition-colors duration-150 hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {showAllEntries ? (
                        "Mostrar menos"
                      ) : (
                        <>
                          Ver tudo que entrou <ArrowRight className="h-4 w-4 shrink-0" />
                        </>
                      )}
                    </button>
                  )}
                </>
              )}
            </section>
          </div>
        </div>
      )}

      {/* Equipe e fechamento num card só: quem recebe comissão à esquerda;
          a conta do período (entrou − comissão = sobrou) é o rodapé no
          mobile e a coluna lateral no desktop. */}
      <section
        className="stat-card mb-4 min-w-0 rounded-3xl p-4 sm:p-5 lg:mb-4 lg:p-6"
        aria-label="Equipe, comissões e fechamento do período"
      >
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span
              aria-hidden
              className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-accent/10 text-accent"
            >
              <Users className="h-[18px] w-[18px]" strokeWidth={2} />
            </span>
            <div className="min-w-0">
              <h2 className="text-base font-semibold tracking-tight text-foreground">
                Equipe e comissões
              </h2>
              <p className="text-xs leading-snug text-muted-foreground">
                Toque no percentual para mudar a comissão de cada um
              </p>
            </div>
          </div>
          {raw && !raw.commissionReady && (
            <span className="shrink-0 rounded-full bg-muted px-2.5 py-1 text-[11px] font-semibold text-muted-foreground">
              Migração de comissão pendente
            </span>
          )}
          {raw?.commissionReady && !canEdit && (
            <span className="shrink-0 rounded-full bg-muted px-2.5 py-1 text-[11px] font-semibold text-muted-foreground">
              Somente leitura
            </span>
          )}
        </div>
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1.35fr)_minmax(320px,0.9fr)] lg:gap-8">
          <div className="min-w-0 lg:pr-4">
            {!summary ? (
              <div className="space-y-2" role="status" aria-label="Carregando equipe">
                {Array.from({ length: 3 }).map((_, index) => (
                  <div key={index} className="flex items-center gap-3 rounded-2xl px-2 py-2.5">
                    <div className="skeleton h-10 w-10 shrink-0 rounded-full" />
                    <div className="min-w-0 flex-1">
                      <div className="skeleton h-4 w-32" />
                      <div className="skeleton mt-2 h-3 w-44" />
                    </div>
                    <div className="skeleton h-6 w-20 shrink-0 rounded-full" />
                  </div>
                ))}
              </div>
            ) : summary.employees.length === 0 ? (
              <div className="lg:flex lg:min-h-[220px] lg:items-center">
                <EmptyState
                  icon={Users}
                  title="Ninguém da equipe atendeu no período"
                  description="Quando houver atendimentos da equipe neste período, as comissões aparecem aqui."
                  className="w-full border-0 py-5 sm:py-8"
                />
              </div>
            ) : (
              <>
                <ul className="divide-y divide-border/60">
                  {summary.employees.map((employee) => {
                    const due = Math.round((employee.receita * employee.commission) / 100);
                    return (
                      <li key={employee.id} className="min-w-0 py-3 first:pt-0 last:pb-0">
                        <div className="flex min-w-0 items-center gap-3">
                          <span
                            aria-hidden
                            className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-full bg-accent/10 text-xs font-bold text-accent"
                          >
                            {employee.photo ? (
                              <img
                                src={employee.photo}
                                alt=""
                                loading="lazy"
                                decoding="async"
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              employee.name.trim().charAt(0).toUpperCase() || "?"
                            )}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="line-clamp-2 break-words text-sm font-semibold text-foreground">
                              {employee.name}
                            </p>
                            <p className="text-xs leading-snug text-muted-foreground">
                              {employee.atendimentos}{" "}
                              {employee.atendimentos === 1 ? "atendimento" : "atendimentos"} ·
                              entrou{" "}
                              <span className="font-semibold tabular-nums text-foreground">
                                {formatBRL(employee.receita)}
                              </span>
                            </p>
                          </div>
                          <div className="lg:min-w-[92px] shrink-0 text-right lg:pr-1">
                            <p className="text-[11px] font-medium text-muted-foreground">A pagar</p>
                            <p className="whitespace-nowrap text-sm font-bold tabular-nums text-foreground">
                              {formatBRL(due)}
                            </p>
                          </div>
                        </div>
                        <div className="mt-2 flex items-center justify-between gap-x-3 gap-y-1 pl-[52px] sm:justify-start lg:justify-between lg:pr-0">
                          <span
                            className={`text-[11px] font-medium text-muted-foreground ${editing === employee.id ? "hidden min-[420px]:inline" : ""}`}
                          >
                            Comissão (%)
                          </span>
                          <CommissionEditor
                            employee={employee}
                            editing={editing === employee.id}
                            draft={draft}
                            canEdit={canEdit}
                            ready={!!raw?.commissionReady}
                            pending={saveCommission.isPending}
                            onStart={() => {
                              setEditing(employee.id);
                              setDraft(String(employee.commission).replace(".", ","));
                            }}
                            onDraft={setDraft}
                            onCommit={() => commitCommission(employee)}
                            onCancel={() => setEditing(null)}
                          />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}

            {summary && summary.unassignedCount > 0 && (
              <p className="mt-4 text-xs text-muted-foreground">
                {summary.unassignedCount}{" "}
                {summary.unassignedCount === 1 ? "atendimento" : "atendimentos"} sem responsável:{" "}
                <span className="font-semibold tabular-nums text-foreground">
                  {formatBRL(summary.unassignedRevenue)}
                </span>
                . Entra na conta, mas não gera comissão.
              </p>
            )}
          </div>
          <aside
            className="min-w-0 border-t border-border/60 pt-5 lg:border-l lg:border-t-0 lg:pl-8 lg:pr-1 lg:pt-0"
            aria-label="Fechamento do período"
          >
            <div className="flex min-w-0 items-center gap-3">
              <span
                aria-hidden
                className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-accent/10 text-accent"
              >
                <Receipt className="h-[18px] w-[18px]" strokeWidth={2} />
              </span>
              <div className="min-w-0">
                <h3 className="text-base font-semibold tracking-tight text-foreground">
                  Fechamento do período
                </h3>
                <p className="text-xs leading-snug text-muted-foreground">
                  A conta do período, sem letra miúda
                </p>
              </div>
            </div>

            {!summary ? (
              <div className="mt-5 space-y-4" role="status" aria-label="Carregando fechamento">
                {Array.from({ length: 4 }).map((_, index) => (
                  <div key={index} className="flex items-center justify-between gap-4">
                    <div className="skeleton h-4 w-32" />
                    <div className="skeleton h-4 w-20" />
                  </div>
                ))}
              </div>
            ) : (
              <>
                <dl className="mt-5 space-y-3.5">
                  <LedgerRow
                    label="Já passou no período (recebido)"
                    value={formatBRL(summary.recebido)}
                  />
                  <LedgerRow
                    label="Ainda vai acontecer (a receber)"
                    value={formatBRL(summary.aReceber)}
                  />
                  <LedgerRow label="Total agendado no período" value={formatBRL(summary.gross)} />
                  <LedgerRow
                    label="Comissão da equipe"
                    value={`− ${formatBRL(summary.commissions)}`}
                    danger
                  />
                  {summary.coveredByPlans > 0 && (
                    <LedgerRow
                      label={`Coberto por planos (${summary.subscriptionVisits} ${summary.subscriptionVisits === 1 ? "atendimento" : "atendimentos"})`}
                      value={formatBRL(summary.coveredByPlans)}
                    />
                  )}
                  <div className="border-t border-border/60 pt-3.5">
                    <LedgerRow label="Sobrou pra você" value={formatBRL(summary.net)} strong />
                  </div>
                </dl>
                <div className="mt-5">
                  <div className="mb-2 flex justify-between gap-3 text-xs font-medium">
                    <span className="min-w-0 break-words text-muted-foreground">
                      Comissão sobre o total agendado
                    </span>
                    <span className="shrink-0 font-semibold tabular-nums text-foreground">
                      {formatPercent(commissionRate, 1)}
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-accent transition-[width] duration-500"
                      style={{ width: `${Math.min(commissionRate, 100)}%` }}
                    />
                  </div>
                </div>
                <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
                  A Zodyn não cobra taxa sobre o que entra. Se você cobra plano ou sinal pelo
                  cartão/Pix, a taxa dessa cobrança é descontada direto pela Stripe e não entra
                  nesta conta.
                </p>
              </>
            )}
          </aside>
        </div>
      </section>

      {/* Histórico recolhível: semana e total desde o início em linhas
          (Hoje e o mês já estão no topo, sem repetir) + medalhas em lista. */}
      <details className="group stat-card mb-4 min-w-0 rounded-3xl lg:mb-4">
        <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-3 p-4 sm:p-5 [&::-webkit-details-marker]:hidden">
          <div className="min-w-0">
            <h2 className="text-base font-semibold tracking-tight text-foreground">
              Histórico e medalhas
            </h2>
            <p className="text-xs leading-snug text-muted-foreground">
              Esta semana, o total desde o início e suas medalhas
            </p>
          </div>
          <span className="flex shrink-0 items-center gap-2">
            {overviewError && (
              <span className="rounded-full bg-muted px-2.5 py-1 text-[11px] font-semibold text-muted-foreground">
                Indisponível
              </span>
            )}
            <ChevronDown
              aria-hidden
              className="h-5 w-5 text-muted-foreground transition-transform duration-150 group-open:rotate-180"
            />
          </span>
        </summary>
        <div className="px-4 pb-4 sm:px-5 sm:pb-5">
          {overviewError ? (
            <p className="text-sm text-muted-foreground">
              Não foi possível carregar o histórico agora.
            </p>
          ) : (
            <>
              <ul className="divide-y divide-border/60" aria-label="Histórico de entradas">
                <li className="flex min-w-0 items-baseline justify-between gap-4 py-3 first:pt-0">
                  <span className="min-w-0 text-sm text-muted-foreground">
                    Esta semana
                    <span className="block text-xs">últimos 7 dias · concluídos</span>
                  </span>
                  {overview ? (
                    <span className="min-w-0 shrink text-right text-base font-bold tabular-nums [overflow-wrap:anywhere]">
                      {formatBRL(overview.week)}
                    </span>
                  ) : (
                    <span
                      className="skeleton h-6 w-24 shrink-0"
                      role="status"
                      aria-label="Carregando esta semana"
                    />
                  )}
                </li>
                <li className="flex min-w-0 items-baseline justify-between gap-4 py-3">
                  <span className="min-w-0 text-sm text-muted-foreground">
                    Desde o início
                    <span className="block text-xs">todos os atendimentos concluídos</span>
                  </span>
                  {overview ? (
                    <span className="min-w-0 shrink text-right text-base font-bold tabular-nums [overflow-wrap:anywhere]">
                      {formatBRL(overview.total)}
                    </span>
                  ) : (
                    <span
                      className="skeleton h-6 w-24 shrink-0"
                      role="status"
                      aria-label="Carregando total"
                    />
                  )}
                </li>
              </ul>
              <div className="mt-3">
                <RevenueMedals
                  totalCents={overview?.total}
                  achievedOn={overview?.achievedOn}
                  loading={!overview}
                />
              </div>
            </>
          )}
        </div>
      </details>

      {/* Receita por serviço saiu daqui: o ranking vive no Relatório
          ("Serviços mais vendidos"), sem repetir o mesmo dado em 3 telas. */}
      <details
        className="group stat-card mb-[calc(6.5rem+env(safe-area-inset-bottom))] min-w-0 rounded-3xl lg:mb-0"
        aria-label="Regras do cálculo"
      >
        <summary className="flex min-h-[44px] cursor-pointer list-none items-center gap-3 p-4 sm:p-5 [&::-webkit-details-marker]:hidden">
          <span
            aria-hidden
            className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-accent/10 text-accent"
          >
            <Info className="h-[18px] w-[18px]" strokeWidth={2} />
          </span>
          <h2 className="min-w-0 flex-1 text-base font-semibold tracking-tight text-foreground">
            Como é calculado
          </h2>
          <ChevronDown
            aria-hidden
            className="h-5 w-5 shrink-0 text-muted-foreground transition-transform duration-150 group-open:rotate-180"
          />
        </summary>
        <div className="px-4 pb-4 sm:px-5 sm:pb-5">
          <div className="grid gap-4 text-sm leading-relaxed text-muted-foreground sm:grid-cols-2">
            <p>
              <span className="font-semibold text-foreground">Recebido:</span> soma dos agendamentos
              não cancelados do período cujo horário já passou, no horário da sua loja. Agendamento
              futuro entra em "a receber", não no recebido — os dois somam o total agendado do
              período. Atendimento coberto por plano não entra nessa soma; os cards de
              hoje/semana/histórico contam só atendimentos concluídos.
            </p>
            <p>
              <span className="font-semibold text-foreground">Comissão:</span> o percentual de cada
              pessoa da equipe, aplicado ao valor dos atendimentos dela.
            </p>
            <p>
              <span className="font-semibold text-foreground">Cancelamentos</span> não entram em
              nenhuma conta, e a Zodyn não cobra taxa sobre o que entra. Só quem é admin ou editor
              pode mudar o percentual de comissão.
            </p>
          </div>
        </div>
      </details>
    </AppShell>
  );
}
