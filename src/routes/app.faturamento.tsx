import { privatePageMetadata } from "@/lib/page-metadata";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import {
  AlertTriangle,
  CalendarCheck,
  CalendarRange,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleDollarSign,
  Coins,
  Inbox,
  Info,
  Pencil,
  Receipt,
  TrendingUp,
  Users,
  Wallet,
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
  weekdayInTimeZone,
  zonedDateKey,
  zonedDayBounds,
  zonedMonthBounds,
  zonedTodayKey,
} from "@/lib/booking";
import { EmptyState } from "@/components/empty-state";
import { StatCard } from "@/components/ui/stat-card";
import {
  civilDate,
  dateKey,
  monthStartKey,
  pad,
  parseDateKey,
  shiftKey,
} from "@/lib/faturamento-dates";
import {
  OverviewBlock,
  RevenueMedals,
} from "@/components/faturamento/overview";
import { useFaturamentoOverview } from "@/hooks/use-faturamento-overview";

// Import estático: o calendário tem só ~7 KB de fonte; o lazy() economizava
// pouco no carregamento e cobrava uma requisição extra exatamente no clique
// em "Personalizado" (waterfall percebido como lentidão ao abrir).
import { PeriodCalendar } from "@/components/faturamento/period-calendar";

export const Route = createFileRoute("/app/faturamento")({
  head: () =>
    privatePageMetadata(
      "Faturamento — Agendaí",
      "Acompanhe receitas avulsas, receitas recorrentes e comissões do seu estabelecimento no Agendaí.",
    ),
  component: Page,
});

type PeriodKey = "week" | "month" | "year" | "custom";

type ApptRow = {
  id: string;
  starts_at: string;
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

type Bucket = { key: string; label: string; receita: number };

const PERIODS: { key: PeriodKey; label: string }[] = [
  { key: "week", label: "Semanal" },
  { key: "month", label: "Mensal" },
  { key: "year", label: "Anual" },
  { key: "custom", label: "Período" },
];

function anchorKey(
  todayKey: string,
  period: PeriodKey,
  offset: number,
): string {
  if (offset === 0 || period === "custom") return todayKey;
  const [year, month, day] = todayKey.split("-").map(Number);
  if (period === "week")
    return dateKey(civilDate(year, month, day + offset * 7));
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

  const back =
    (weekdayInTimeZone(civilDate(year, month, day), timeZone) + 6) % 7;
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
    civilDate(
      ...(key.split("-").map(Number) as [number, number, number]),
    ).toLocaleDateString("pt-BR", { timeZone: "UTC", ...opts });
  return `${format(startKey, { day: "2-digit", month: "short" })} — ${format(
    endKey,
    {
      day: "2-digit",
      month: "short",
      year: "numeric",
    },
  )}`;
}

function buildBuckets(
  appts: ApptRow[],
  start: Date,
  end: Date,
  timeZone: string | null,
): { buckets: Bucket[]; byMonth: boolean } {
  const startKey = zonedDateKey(start, timeZone);
  const lastKey = zonedDateKey(new Date(end.getTime() - 1), timeZone);
  const span = Math.round((end.getTime() - start.getTime()) / 86_400_000);
  const byMonth = span > 62;
  const buckets = new Map<string, Bucket>();

  if (byMonth) {
    let cursor = civilDate(
      Number(startKey.slice(0, 4)),
      Number(startKey.slice(5, 7)),
      1,
    );
    const last = civilDate(
      Number(lastKey.slice(0, 4)),
      Number(lastKey.slice(5, 7)),
      1,
    );
    while (cursor <= last) {
      const key = `${cursor.getUTCFullYear()}-${pad(cursor.getUTCMonth() + 1)}`;
      buckets.set(key, {
        key,
        label: cursor
          .toLocaleDateString("pt-BR", { timeZone: "UTC", month: "short" })
          .replace(".", ""),
        receita: 0,
      });
      cursor = civilDate(cursor.getUTCFullYear(), cursor.getUTCMonth() + 2, 1);
    }
  } else {
    let cursor = civilDate(
      Number(startKey.slice(0, 4)),
      Number(startKey.slice(5, 7)),
      Number(startKey.slice(8, 10)),
    );
    const last = civilDate(
      Number(lastKey.slice(0, 4)),
      Number(lastKey.slice(5, 7)),
      Number(lastKey.slice(8, 10)),
    );
    while (cursor <= last) {
      const key = dateKey(cursor);
      buckets.set(key, {
        key,
        // Só o dia: "dd/mm" em 31 buckets vira "0…" no celular.
        label: String(cursor.getUTCDate()).padStart(2, "0"),
        receita: 0,
      });
      cursor = civilDate(
        cursor.getUTCFullYear(),
        cursor.getUTCMonth() + 1,
        cursor.getUTCDate() + 1,
      );
    }
  }

  for (const appt of appts) {
    if (appt.status === "cancelled") continue;
    const key = byMonth
      ? zonedDateKey(new Date(appt.starts_at), timeZone).slice(0, 7)
      : zonedDateKey(new Date(appt.starts_at), timeZone);
    const bucket = buckets.get(key);
    if (bucket) bucket.receita += appt.service_snapshot_price_cents;
  }

  return { buckets: [...buckets.values()], byMonth };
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
        className={`shrink-0 text-right text-sm tabular-nums ${strong ? "text-lg font-bold text-foreground" : "font-semibold text-foreground"} ${danger ? "text-destructive" : ""}`}
      >
        {value}
      </dd>
    </div>
  );
}

function RevenueChart({
  buckets,
  byMonth,
  todayKey,
}: {
  buckets: Bucket[];
  byMonth: boolean;
  todayKey: string;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const max = Math.max(1, ...buckets.map((b) => b.receita));
  const total = buckets.reduce((sum, b) => sum + b.receita, 0);
  const active = buckets.find((b) => b.key === selected);
  const step = Math.max(1, Math.ceil(buckets.length / (byMonth ? 6 : 6)));
  const withRevenue = buckets.filter((b) => b.receita > 0);
  const best = withRevenue.reduce<Bucket | null>(
    (top, b) => (!top || b.receita > top.receita ? b : top),
    null,
  );
  const worst = withRevenue.reduce<Bucket | null>(
    (low, b) => (!low || b.receita < low.receita ? b : low),
    null,
  );
  const average = buckets.length ? Math.round(total / buckets.length) : 0;
  const unit = byMonth ? "mês" : "dia";
  // Previsto = bucket depois de hoje (dia ou mês corrente): a receita de
  // agendamentos futuros aparece hachurada, como no Painel.
  const isForecast = (bucket: Bucket) =>
    byMonth ? bucket.key > todayKey.slice(0, 7) : bucket.key > todayKey;

  return (
    <>
      {/* Sem largura mínima por barra: os buckets dividem a largura do
          card, então nada estica a página no mobile (antes eram 26px por
          dia dentro de min-w-max, com scroll horizontal). */}
      <div className="w-full min-w-0 max-w-full overflow-hidden">
        <div className="flex h-36 w-full min-w-0 items-end gap-px pt-8 sm:h-44">
          {buckets.map((bucket, index) => {
            const isSelected = selected === bucket.key;
            const forecast = isForecast(bucket);
            const isZero = bucket.receita === 0;
            const height = isZero
              ? 3
              : Math.max((bucket.receita / max) * 100, 8);
            const isPeak = !isZero && bucket.receita === max;
            return (
              <button
                key={bucket.key}
                type="button"
                onClick={() => setSelected(isSelected ? null : bucket.key)}
                aria-label={`${bucket.label} — ${formatBRL(Math.round(bucket.receita))}${forecast ? " (previsto)" : ""}`}
                className="group relative flex h-full min-h-[24px] min-w-0 flex-1 items-end"
              >
                <div
                  className={`mx-auto w-full max-w-4 rounded-full transition-colors ${
                    isZero
                      ? "bg-muted-foreground/15"
                      : forecast
                        ? ""
                        : isPeak || isSelected
                          ? "bg-accent"
                          : "bg-accent/55 group-hover:bg-accent/85 group-active:bg-accent/85"
                  }`}
                  style={{
                    height: `${height}%`,
                    ...(forecast && !isZero
                      ? {
                          backgroundImage:
                            "repeating-linear-gradient(45deg, color-mix(in oklab, var(--accent) 55%, transparent) 0 3px, color-mix(in oklab, var(--accent) 15%, transparent) 3px 6px)",
                        }
                      : {}),
                  }}
                />
                <div
                  className={`pointer-events-none absolute -top-1 z-10 hidden -translate-y-full whitespace-nowrap sm:block rounded-md border border-border bg-background px-2 py-1 text-[11px] font-semibold shadow-lg transition-opacity ${
                    index === 0
                      ? "left-0"
                      : index === buckets.length - 1
                        ? "right-0"
                        : "left-1/2 -translate-x-1/2"
                  } ${isSelected ? "opacity-100" : "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"}`}
                >
                  {formatBRL(Math.round(bucket.receita))}
                  {forecast ? " · previsto" : ""}
                </div>
              </button>
            );
          })}
        </div>
        <div className="mt-2 flex w-full min-w-0 gap-px" aria-hidden>
          {buckets.map((bucket, index) => (
            <span
              key={bucket.key}
              className={`min-w-0 flex-1 overflow-visible whitespace-nowrap text-[10px] font-semibold tabular-nums leading-none sm:text-[11px] ${
                index === 0
                  ? "text-left"
                  : index === buckets.length - 1
                    ? "text-right"
                    : "text-center"
              } ${selected === bucket.key ? "text-accent" : "text-muted-foreground"}`}
            >
              {index % step === 0 || index === buckets.length - 1
                ? bucket.label
                : ""}
            </span>
          ))}
        </div>
      </div>
      <div className="mt-5 grid grid-cols-1 gap-2.5 border-t border-border/60 pt-4 min-[420px]:grid-cols-3 min-[420px]:gap-3 sm:gap-4">
        <div className="min-w-0">
          <p className="truncate text-[11px] font-medium text-muted-foreground">
            Média por {unit}
          </p>
          <p className="mt-1 truncate text-sm font-bold tabular-nums text-foreground">
            {formatBRL(average)}
          </p>
        </div>
        <div className="min-w-0">
          <p className="truncate text-[11px] font-medium text-muted-foreground">
            Melhor {unit}
          </p>
          <p className="mt-1 truncate text-sm font-bold tabular-nums text-foreground">
            {best
              ? `${best.label} · ${formatBRL(Math.round(best.receita))}`
              : "—"}
          </p>
        </div>
        <div className="min-w-0">
          <p className="truncate text-[11px] font-medium text-muted-foreground">
            Menor {unit} com receita
          </p>
          <p className="mt-1 truncate text-sm font-bold tabular-nums text-foreground">
            {worst
              ? `${worst.label} · ${formatBRL(Math.round(worst.receita))}`
              : "—"}
          </p>
        </div>
      </div>
      {active && (
        <p className="mt-3 text-xs text-muted-foreground">
          {active.label} selecionado:{" "}
          <span className="font-bold text-accent">
            {formatBRL(Math.round(active.receita))}
          </span>
          {isForecast(active) ? " (previsto)" : ""}
        </p>
      )}
    </>
  );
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
          aria-label={`Comissão da equipe de ${employee.name} (%)`}
          className="h-11 w-20 rounded-lg border border-border bg-background px-2 text-right text-base font-semibold tabular-nums sm:text-sm"
        />
        <button
          type="button"
          aria-label="Salvar comissão da equipe"
          onClick={onCommit}
          disabled={pending}
          className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-accent/15 text-accent transition-colors hover:bg-accent/25 disabled:opacity-50"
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
      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-muted px-3 font-semibold tabular-nums text-foreground transition-colors hover:bg-accent/10 disabled:cursor-default disabled:hover:bg-muted"
    >
      {employee.commission.toFixed(2).replace(".", ",")}%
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
        "id, starts_at, employee_id, service_snapshot_name, service_snapshot_price_cents, status";

      const fetchApptPage = async (range: number): Promise<ApptRow[]> => {
        let result = await supabase
          .from(db.agendamentos)
          .select(`${BASE_COLS}, billing_source, covered_amount_cents`)
          .eq("professional_id", proId)
          .gte("starts_at", bounds.start.toISOString())
          .lt("starts_at", bounds.end.toISOString())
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
            .gte("starts_at", bounds.start.toISOString())
            .lt("starts_at", bounds.end.toISOString())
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
          const rpc = await supabase.rpc("get_my_employees", {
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
          Array.from({ length: pageCount }, (_, page) =>
            fetchApptPage(page * PAGE),
          ),
        );
        appts = pages.flat();
      }

      let employees: EmployeeRow[] = [];
      let commissionReady = true;
      if (withCommission.error) {
        const code = withCommission.error.code ?? "";
        const missingColumn =
          code === "42703" ||
          /commission_percent/i.test(withCommission.error.message);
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

      return { appts, employees, commissionReady };
    },
  });

  // Visão fixa (hoje / 7 dias / mês / histórico) + medalhas de faturamento.
  // Compartilhada com o painel via mesma queryKey (cache unificado).
  const { data: overview, isError: overviewError } = useFaturamentoOverview(
    pro?.id,
    timeZone,
  );

  const saveCommission = useMutation({
    mutationFn: async ({ id, percent }: { id: string; percent: number }) => {
      const { error } = await supabase
        .from(db.funcionarios)
        .update({ commission_percent: percent })
        .eq("id", id)
        .eq("professional_id", pro!.id);
      if (error) throw error;
    },
    onSuccess: () => {
      setEditing(null);
      toast.success("Comissão da equipe atualizada.");
      void queryClient.invalidateQueries({ queryKey: ["faturamento"] });
    },
    onError: (error) => {
      toast.error(
        `Não foi possível salvar a comissão da equipe. ${error.message}`,
      );
    },
  });

  const summary = useMemo(() => {
    if (!raw) return null;
    const active = raw.appts.filter((a) => a.status !== "cancelled");
    // Faturamento avulso: serviços com preço comercial cobrados ao cliente.
    // Atendimentos incluídos em plano (billing_source='subscription') têm
    // service_snapshot_price_cents=0 e NÃO somam receita avulsa nem comissão;
    // a receita recorrente vem de payment_transactions (Stripe) separadamente.
    const singleOnly = active.filter(
      (a) => (a.billing_source ?? "single") !== "subscription",
    );
    const gross = singleOnly.reduce(
      (sum, a) => sum + a.service_snapshot_price_cents,
      0,
    );
    const coveredByPlans = active.reduce(
      (sum, a) => sum + (a.covered_amount_cents ?? 0),
      0,
    );
    const subscriptionVisits = active.filter(
      (a) => a.billing_source === "subscription",
    ).length;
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
      const employee = appt.employee_id
        ? byEmployee.get(appt.employee_id)
        : null;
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
    return {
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
  }, [raw]);

  const buckets = useMemo(
    () =>
      raw ? buildBuckets(raw.appts, bounds.start, bounds.end, timeZone) : null,
    [raw, bounds.start, bounds.end, timeZone],
  );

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
      <AppShell title="Faturamento">
        <OnboardingCard />
      </AppShell>
    );
  }

  const commissionRate =
    summary && summary.gross ? (summary.commissions / summary.gross) * 100 : 0;
  const periodLabel = formatRange(bounds.start, bounds.end, timeZone);

  return (
    <AppShell
      title="Faturamento"
      description="Fechamento do período, comissões da equipe, medalhas e evolução do negócio."
    >
      {isError && (
        <EmptyState
          variant="error"
          icon={AlertTriangle}
          title="Não foi possível carregar o faturamento"
          description="Os dados não vieram do servidor. Isso não significa faturamento zerado."
          className="mb-3 rounded-3xl lg:mb-4"
          action={
            <button
              type="button"
              onClick={() => void refetch()}
              className="min-h-[44px] rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground transition-opacity duration-150 hover:opacity-90"
            >
              Tentar novamente
            </button>
          }
        />
      )}

      {/* Seletor de período em pílula + navegação do período */}
      <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center lg:mb-4 lg:gap-3">
        <div
          className="flex w-full min-w-0 items-center gap-0.5 rounded-full border border-border bg-card p-1 shadow-[var(--shadow-card)] sm:w-auto sm:flex-none sm:gap-1"
          role="tablist"
          aria-label="Período do faturamento"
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
              }}
              className="min-h-[44px] min-w-0 flex-1 truncate rounded-full px-2 text-[13px] font-semibold min-[380px]:px-3 min-[380px]:text-sm text-muted-foreground transition-colors duration-150 hover:text-foreground sm:flex-none sm:px-4 data-[selected=true]:bg-medal data-[selected=true]:text-medal-foreground data-[selected=true]:hover:text-medal-foreground"
            >
              {item.label}
            </button>
          ))}
        </div>
        {period !== "custom" && (
          <div className="flex w-full min-w-0 items-center justify-between gap-1 rounded-full border border-border bg-card p-1 shadow-[var(--shadow-card)] sm:w-auto sm:justify-start">
            <button
              type="button"
              aria-label="Período anterior"
              onClick={() => setOffset((value) => value - 1)}
              className="grid min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-full transition-colors duration-150 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="min-w-0 flex-1 truncate px-1 text-center text-[13px] font-semibold capitalize text-foreground sm:min-w-32 sm:flex-none sm:text-sm">
              {periodLabel}
            </span>
            <button
              type="button"
              aria-label="Próximo período"
              onClick={() => setOffset((value) => value + 1)}
              className="grid min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-full transition-colors duration-150 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>

      {period === "custom" && (
        <section
          className="stat-card mb-3 min-w-0 rounded-3xl p-3 sm:p-5 lg:mb-4"
          aria-label="Intervalo personalizado"
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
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
        </section>
      )}

      {/* Bento do fechamento: o único card sólido da tela é o Resultado
          líquido, com Entradas/Comissão em R$ nas pílulas. Os KPIs ao lado
          não repetem esses valores: atendimentos, ticket, comissão em % e
          valor coberto por planos. */}
      <div className="mb-3 grid grid-cols-2 gap-3 lg:mb-4 lg:grid-cols-4 lg:gap-4">
        {isLoading || proLoading || !summary ? (
          <>
            <div
              className="stat-card col-span-2 min-w-0 rounded-3xl p-5"
              role="status"
              aria-label="Carregando resultado do período"
            >
              <div className="skeleton h-4 w-36" />
              <div className="skeleton mt-3 h-10 w-44" />
              <div className="skeleton mt-4 h-6 w-56 rounded-full" />
            </div>
            {Array.from({ length: 4 }).map((_, index) => (
              <div
                key={index}
                className="stat-card min-w-0 rounded-3xl p-4 sm:p-5"
                role="status"
                aria-label="Carregando indicadores"
              >
                <div className="skeleton h-4 w-20" />
                <div className="skeleton mt-2 h-7 w-24 sm:h-8" />
                <div className="skeleton mt-2 h-3 w-24" />
              </div>
            ))}
          </>
        ) : (
          <>
            <section
              aria-label="Resultado líquido do período"
              className="col-span-2 min-w-0 rounded-3xl bg-medal p-5 text-medal-foreground shadow-[var(--shadow-card)] sm:p-6"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase leading-snug tracking-[0.08em] opacity-75">
                    Resultado líquido · {periodLabel}
                  </p>
                  <p className="mt-1 truncate text-[26px] font-bold leading-tight tracking-tight tabular-nums min-[420px]:text-3xl sm:text-4xl">
                    {formatBRL(summary.net)}
                  </p>
                  <p className="mt-1 text-xs leading-snug opacity-80">
                    Entradas menos comissão da equipe
                  </p>
                </div>
                <span
                  aria-hidden
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-medal-foreground/15"
                >
                  <CircleDollarSign className="h-5 w-5" />
                </span>
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                <span className="rounded-full bg-medal-foreground/15 px-2.5 py-1 text-[11px] font-semibold tabular-nums">
                  Entradas {formatBRL(summary.gross)}
                </span>
                <span className="max-w-full rounded-full bg-medal-foreground/15 px-2.5 py-1 text-[11px] font-semibold tabular-nums">
                  <span className="hidden min-[420px]:inline">
                    Comissão da equipe{" "}
                  </span>
                  <span className="min-[420px]:hidden">Comissão </span>−
                  {formatBRL(summary.commissions)}
                </span>
              </div>
            </section>
            <StatCard
              icon={CalendarCheck}
              label="Atendimentos"
              value={summary.atendimentos}
              hint="confirmados e concluídos"
              tone="accent"
              className="min-w-0 rounded-3xl"
            />
            <StatCard
              icon={Receipt}
              label="Ticket médio"
              value={formatBRL(summary.ticket)}
              hint="por atendimento"
              tone="accent"
              className="min-w-0 rounded-3xl"
            />
            <StatCard
              icon={Coins}
              label="Comissão da equipe"
              value={`${commissionRate.toFixed(1).replace(".", ",")}%`}
              hint="sobre as entradas do período"
              tone="accent"
              className="min-w-0 rounded-3xl"
            />
            <StatCard
              icon={Wallet}
              label="Coberto por planos"
              value={formatBRL(summary.coveredByPlans)}
              hint={
                summary.subscriptionVisits
                  ? `${summary.subscriptionVisits} atendimento(s) por plano`
                  : "nenhum atendimento por plano"
              }
              tone="accent"
              className="min-w-0 rounded-3xl"
            />
          </>
        )}
      </div>

      {buckets && buckets.buckets.length > 0 && (
        <section
          className="stat-card mb-3 min-w-0 rounded-3xl p-4 sm:p-5 lg:mb-4"
          aria-label="Evolução do faturamento"
        >
          <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-base font-semibold tracking-tight text-foreground">
                Evolução do faturamento
              </h2>
              <p className="text-xs leading-snug text-muted-foreground">
                Barras sólidas: realizado · hachuradas: previsto · toque numa
                barra para destacar
              </p>
            </div>
            <p className="shrink-0 text-sm font-bold tabular-nums text-foreground">
              {formatBRL(
                Math.round(
                  buckets.buckets.reduce((sum, b) => sum + b.receita, 0),
                ),
              )}
            </p>
          </div>
          {buckets.buckets.every((b) => b.receita === 0) ? (
            <EmptyState
              icon={Inbox}
              title="Nenhuma receita no período"
              description="Quando houver atendimentos neste período, a evolução do faturamento aparece aqui."
              className="border-0 py-5 sm:py-8"
            />
          ) : (
            <RevenueChart
              buckets={buckets.buckets}
              byMonth={buckets.byMonth}
              todayKey={todayKey}
            />
          )}
        </section>
      )}

      {/* Equipe e fechamento num card só: lista com a pagar e editor de % à
          esquerda; o ledger (bruto − comissão − taxa = líquido) é o rodapé do
          mesmo card no mobile e a coluna lateral no desktop, sem repetir
          atendimentos/ticket dos KPIs. */}
      <section
        className="stat-card mb-3 min-w-0 rounded-3xl p-4 sm:p-5 lg:mb-4"
        aria-label="Demonstrativo da equipe e fechamento do período"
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
                Demonstrativo da equipe
              </h2>
              <p className="text-xs leading-snug text-muted-foreground">
                Toque no percentual para definir a comissão da equipe de cada
                profissional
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
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1.55fr)_minmax(290px,0.85fr)] lg:gap-0">
          <div className="min-w-0">
            {!summary ? (
              <div
                className="space-y-2"
                role="status"
                aria-label="Carregando demonstrativo da equipe"
              >
                {Array.from({ length: 3 }).map((_, index) => (
                  <div
                    key={index}
                    className="flex items-center gap-3 rounded-2xl px-2 py-2.5"
                  >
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
              <EmptyState
                icon={Users}
                title="Nenhum atendimento com funcionário no período"
                description="Quando houver atendimentos atribuídos à equipe neste período, o demonstrativo e as comissões aparecem aqui."
                className="border-0 py-5 sm:py-8"
              />
            ) : (
              <>
                <ul className="divide-y divide-border/60">
                  {summary.employees.map((employee) => {
                    const due = Math.round(
                      (employee.receita * employee.commission) / 100,
                    );
                    return (
                      <li
                        key={employee.id}
                        className="min-w-0 py-3 first:pt-0 last:pb-0"
                      >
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
                              employee.name.trim().charAt(0).toUpperCase() ||
                              "?"
                            )}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-semibold text-foreground">
                              {employee.name}
                            </p>
                            <p className="text-xs leading-snug text-muted-foreground">
                              {employee.atendimentos} atendimento(s) · receita{" "}
                              <span className="font-semibold tabular-nums text-foreground">
                                {formatBRL(employee.receita)}
                              </span>
                            </p>
                          </div>
                          <div className="shrink-0 text-right">
                            <p className="text-[11px] font-medium text-muted-foreground">
                              A pagar
                            </p>
                            <p className="truncate text-sm font-bold tabular-nums text-foreground">
                              {formatBRL(due)}
                            </p>
                          </div>
                        </div>
                        <div className="mt-2 flex items-center justify-between gap-x-3 gap-y-1 pl-[52px] sm:justify-start">
                          <span
                            className={`text-[11px] font-medium text-muted-foreground ${editing === employee.id ? "hidden min-[420px]:inline" : ""}`}
                          >
                            Comissão da equipe (%)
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
                              setDraft(
                                String(employee.commission).replace(".", ","),
                              );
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
                {summary.unassignedCount} atendimento(s) sem responsável:{" "}
                <span className="font-semibold tabular-nums text-foreground">
                  {formatBRL(summary.unassignedRevenue)}
                </span>
                . Contam no bruto, mas não geram comissão da equipe.
              </p>
            )}
          </div>
          <aside
            className="min-w-0 border-t border-border/60 pt-5 lg:border-l lg:border-t-0 lg:pl-5 lg:pt-0"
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
                  Fechamento
                </h3>
                <p className="text-xs leading-snug text-muted-foreground">
                  Resumo contábil do período
                </p>
              </div>
            </div>

            {!summary ? (
              <div
                className="mt-5 space-y-4"
                role="status"
                aria-label="Carregando fechamento"
              >
                {Array.from({ length: 4 }).map((_, index) => (
                  <div
                    key={index}
                    className="flex items-center justify-between gap-4"
                  >
                    <div className="skeleton h-4 w-32" />
                    <div className="skeleton h-4 w-20" />
                  </div>
                ))}
              </div>
            ) : (
              <>
                <dl className="mt-5 space-y-3.5">
                  <LedgerRow
                    label="Receita bruta"
                    value={formatBRL(summary.gross)}
                  />
                  <LedgerRow
                    label="Comissão da equipe"
                    value={`− ${formatBRL(summary.commissions)}`}
                    danger
                  />
                  <LedgerRow
                    label="Taxa do Agendaí"
                    value={`− ${formatBRL(0)}`}
                  />
                  <div className="border-t border-border/60 pt-3.5">
                    <LedgerRow
                      label="Resultado líquido"
                      value={formatBRL(summary.net)}
                      strong
                    />
                  </div>
                </dl>
                <div className="mt-5">
                  <div className="mb-2 flex justify-between gap-3 text-xs font-medium">
                    <span className="min-w-0 truncate text-muted-foreground">
                      Comissão da equipe sobre o bruto
                    </span>
                    <span className="shrink-0 font-semibold tabular-nums text-foreground">
                      {commissionRate.toFixed(1).replace(".", ",")}%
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
                  As taxas da Stripe, quando há cobrança por assinatura ou
                  sinal, são descontadas direto pela Stripe do estabelecimento e
                  não entram neste fechamento avulso.
                </p>
              </>
            )}
          </aside>
        </div>
      </section>

      {/* Histórico fixo (hoje/semana/mês/total + medalhas) fora do fluxo do
          período: recolhível no fim, sem competir com o seletor. */}
      <details className="group stat-card mb-3 min-w-0 rounded-3xl lg:mb-4">
        <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-3 p-4 sm:p-5 [&::-webkit-details-marker]:hidden">
          <div className="min-w-0">
            <h2 className="text-base font-semibold tracking-tight text-foreground">
              Histórico
            </h2>
            <p className="text-xs leading-snug text-muted-foreground">
              Hoje, semana, mês, total e medalhas, independente do período
              selecionado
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
          <section aria-label="Visão geral do faturamento">
            {!overviewError && (
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
                <OverviewBlock
                  icon={CalendarCheck}
                  label="Hoje"
                  badge="Hoje"
                  value={formatBRL(overview?.day ?? 0)}
                  hint={`${overview?.todayCount ?? 0} agendamento(s) hoje`}
                  loading={!overview}
                />
                <OverviewBlock
                  icon={TrendingUp}
                  label="Esta semana"
                  badge="7 dias"
                  value={formatBRL(overview?.week ?? 0)}
                  hint="Últimos 7 dias"
                  loading={!overview}
                />
                <OverviewBlock
                  icon={Wallet}
                  label="Total do mês"
                  badge="Mês"
                  value={formatBRL(overview?.month ?? 0)}
                  hint="Atendimentos concluídos no mês"
                  loading={!overview}
                />
                <OverviewBlock
                  icon={Coins}
                  label="Todo o período"
                  badge="Histórico"
                  value={formatBRL(overview?.total ?? 0)}
                  hint="Todos os atendimentos concluídos"
                  loading={!overview}
                />
              </div>
            )}
          </section>

          {!overviewError && (
            <div className="mt-3">
              <RevenueMedals
                totalCents={overview?.total}
                achievedOn={overview?.achievedOn}
                loading={!overview}
              />
            </div>
          )}
        </div>
      </details>

      {/* Receita por serviço saiu daqui: o ranking vive no Relatório
          ("Serviços mais vendidos"), sem repetir o mesmo dado em 3 telas. */}
      <details
        className="group stat-card min-w-0 rounded-3xl"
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
              <span className="font-semibold text-foreground">Entradas:</span>{" "}
              soma dos agendamentos confirmados e concluídos no período, no fuso
              do negócio. Atendimentos cobertos por plano não somam receita
              avulsa.
            </p>
            <p>
              <span className="font-semibold text-foreground">
                Comissão da equipe:
              </span>{" "}
              percentual definido para cada profissional, aplicado à receita dos
              atendimentos atribuídos a ele.
            </p>
            <p>
              <span className="font-semibold text-foreground">
                Cancelamentos
              </span>{" "}
              não entram em nenhum cálculo. Alterar o percentual da equipe exige
              papel de admin ou editor; a gravação é protegida por RLS.
            </p>
          </div>
        </div>
      </details>
    </AppShell>
  );
}
