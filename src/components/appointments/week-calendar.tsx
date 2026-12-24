import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { memo, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { db } from "@/lib/db-tables";
import {
  formatTime,
  hourInTimeZone,
  minuteInTimeZone,
  weekdayInTimeZone,
  zonedDateKey,
  zonedDayBounds,
  zonedTodayKey,
  WEEKDAYS_PT_SHORT,
} from "@/lib/booking";
import { cn } from "@/lib/utils";
import { ChevronLeft, ChevronRight, CalendarRange } from "lucide-react";
import type { Appt, StatusFilter } from "./types";
import { ROW_BORDER } from "./types";

const CAL_HOUR_PX = 56;
const CAL_MIN_HOUR = 6;
const CAL_MAX_HOUR = 22;

export function calStartOfWeek(d: Date): Date {
  const s = new Date(d);
  const day = (s.getDay() + 6) % 7;
  s.setDate(s.getDate() - day);
  s.setHours(0, 0, 0, 0);
  return s;
}

type LayeredEvent = { a: Appt; lane: number; lanes: number };

export function layEvents(events: Appt[]): LayeredEvent[] {
  const sorted = [...events].sort(
    (x, y) => new Date(x.starts_at).getTime() - new Date(y.starts_at).getTime(),
  );
  const out: LayeredEvent[] = [];
  let cluster: { ev: Appt; end: number }[] = [];
  let clusterEnd = Number.NEGATIVE_INFINITY;

  // Um "cluster" é um grupo de eventos conectados por sobreposição. Só depois
  // de fechá-lo sabemos quantas lanes existem; usar lanes.length durante a
  // inserção fazia eventos antigos ficarem mais largos do que os posteriores.
  const flush = () => {
    if (cluster.length === 0) return;
    const lanes: Appt[][] = [];
    const placed: { ev: Appt; lane: number }[] = [];
    for (const { ev } of cluster) {
      const start = new Date(ev.starts_at).getTime();
      let lane = lanes.findIndex((items) =>
        items.every((o) => start >= new Date(o.ends_at).getTime()),
      );
      if (lane === -1) {
        lanes.push([]);
        lane = lanes.length - 1;
      }
      lanes[lane].push(ev);
      placed.push({ ev, lane });
    }
    for (const item of placed)
      out.push({ a: item.ev, lane: item.lane, lanes: lanes.length });
    cluster = [];
    clusterEnd = Number.NEGATIVE_INFINITY;
  };

  for (const ev of sorted) {
    const start = new Date(ev.starts_at).getTime();
    const end = new Date(ev.ends_at).getTime();
    if (cluster.length > 0 && start >= clusterEnd) flush();
    cluster.push({ ev, end });
    clusterEnd = Math.max(clusterEnd, end);
  }
  flush();
  return out;
}

type PositionedEvent = {
  a: Appt;
  topPx: number;
  heightPx: number;
  left: string;
  width: string;
  color: string;
  timeLabel: string;
  showService: boolean;
};

/**
 * Card de evento memoizado com props primitivas pré-calculadas: re-render da
 * grade (busca, modal, spinner) não recria os cards que não mudaram.
 * DOM enxuto: button + 2 spans (antes 5 nós, com overlay, sombra e
 * transition-transform por evento — paint caro em semanas cheias).
 */
const CalendarEvent = memo(function CalendarEvent({
  ev,
  onSelect,
}: {
  ev: PositionedEvent;
  onSelect: (a: Appt) => void;
}) {
  const { a } = ev;
  return (
    <button
      type="button"
      onClick={() => onSelect(a)}
      aria-label={`${a.client_name} · ${a.service_snapshot_name} · ${ev.timeLabel} · ${a.status}`}
      className={cn(
        "absolute z-10 overflow-hidden rounded-lg border-l-[3px] text-left hover:z-20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        a.status === "cancelled" && "opacity-70",
      )}
      style={{
        top: ev.topPx,
        left: ev.left,
        width: ev.width,
        height: ev.heightPx,
        borderLeftColor: ev.color,
        background: `color-mix(in srgb, ${ev.color} 10%, var(--card))`,
        contain: "layout paint style",
      }}
    >
      <span className="flex h-full flex-col justify-center gap-0.5 px-1.5">
        <span className="truncate text-[11px] font-semibold leading-tight tabular-nums text-foreground">
          {ev.timeLabel} · {a.client_name}
        </span>
        {ev.showService && (
          <span className="truncate text-[10px] leading-tight text-muted-foreground">
            {a.service_snapshot_name}
          </span>
        )}
      </span>
    </button>
  );
});

function WeekCalendarInner({
  proId,
  status,
  employeeId = "all",
  search,
  timeZone,
  onSelect,
}: {
  proId: string;
  status: StatusFilter;
  employeeId?: string;
  search: string;
  timeZone?: string | null;
  onSelect: (a: Appt) => void;
}) {
  const [weekStart, setWeekStart] = useState(() => calStartOfWeek(new Date()));

  const weekDays = useMemo(() => {
    const days: Date[] = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(weekStart);
      d.setDate(d.getDate() + i);
      days.push(d);
    }
    return days;
  }, [weekStart]);

  const { data, isError } = useQuery({
    queryKey: ["appt-calendar-week", proId, weekStart.toISOString(), timeZone],
    // Trocar de semana mantém a grade anterior até a nova chegar: sem
    // colapso de altura/estado vazio (layout thrash percebido como lag).
    placeholderData: keepPreviousData,
    staleTime: 60_000,
    queryFn: async () => {
      const { start: from } = zonedDayBounds(
        weekStart.getFullYear(),
        weekStart.getMonth() + 1,
        weekStart.getDate(),
        timeZone,
      );
      const lastDay = new Date(weekStart);
      lastDay.setDate(lastDay.getDate() + 6);
      const { end: until } = zonedDayBounds(
        lastDay.getFullYear(),
        lastDay.getMonth() + 1,
        lastDay.getDate(),
        timeZone,
      );
      const { data, error } = await supabase
        .from(db.agendamentos)
        .select(
          "id, starts_at, ends_at, client_name, client_phone, client_email, service_snapshot_name, service_snapshot_price_cents, status, notes, employee_id",
        )
        .eq("professional_id", proId)
        .gte("starts_at", from.toISOString())
        .lt("starts_at", until.toISOString())
        .order("starts_at", { ascending: true });
      if (error) throw error;
      return data as Appt[];
    },
  });

  const events = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data ?? []).filter(
      (a) =>
        (status === "all" || a.status === status) &&
        (employeeId === "all" || a.employee_id === employeeId) &&
        (!q ||
          a.client_name.toLowerCase().includes(q) ||
          a.service_snapshot_name.toLowerCase().includes(q) ||
          (a.client_phone ?? "").includes(q) ||
          (a.client_email ?? "").toLowerCase().includes(q)),
    );
  }, [data, status, employeeId, search]);

  const { hours, fullPx } = useMemo(() => {
    let min = CAL_MIN_HOUR;
    let max = CAL_MAX_HOUR;
    if (events.length > 0) {
      for (const a of events) {
        const st = new Date(a.starts_at);
        const ed = new Date(a.ends_at);
        const sh = hourInTimeZone(st, timeZone);
        const eh =
          minuteInTimeZone(ed, timeZone) > 0 || ed.getSeconds() > 0
            ? hourInTimeZone(ed, timeZone) + 1
            : hourInTimeZone(ed, timeZone);
        if (sh < min) min = sh;
        if (eh > max) max = eh;
      }
      min = Math.max(CAL_MIN_HOUR, min - 1);
      max = Math.min(CAL_MAX_HOUR + 1, max + 1);
    }
    const arr: number[] = [];
    for (let h = min; h < max; h++) arr.push(h);
    return { hours: arr, fullPx: arr.length * CAL_HOUR_PX };
  }, [events, timeZone]);

  const todayKey = useMemo(() => zonedTodayKey(timeZone), [timeZone]);

  // Agrupa uma vez por dia (1xN) em vez de filtrar todos os eventos para
  // cada um dos 7 dias dentro do JSX a cada render (7xN + layEvents repetido).
  const eventsByDay = useMemo(() => {
    const byDay = new Map<string, Appt[]>();
    for (const a of events) {
      const key = zonedDateKey(new Date(a.starts_at), timeZone);
      const list = byDay.get(key);
      if (list) list.push(a);
      else byDay.set(key, [a]);
    }
    const laid = new Map<string, PositionedEvent[]>();
    const dayStartMin = hours[0] * 60;
    for (const [key, list] of byDay) {
      laid.set(
        key,
        layEvents(list).map(({ a, lane, lanes }) => {
          const start = new Date(a.starts_at);
          const end = new Date(a.ends_at);
          const startMin =
            hourInTimeZone(start, timeZone) * 60 +
            minuteInTimeZone(start, timeZone);
          const durationMin = Math.max(
            15,
            Math.round((end.getTime() - start.getTime()) / 60000),
          );
          const heightPx = Math.max((durationMin / 60) * CAL_HOUR_PX, 28);
          const laneW = 100 / lanes;
          return {
            a,
            topPx: ((startMin - dayStartMin) / 60) * CAL_HOUR_PX,
            heightPx,
            left: `calc(${lane * laneW}% + 3px)`,
            width: `calc(${laneW}% - 5px)`,
            color: ROW_BORDER[a.status],
            timeLabel: formatTime(start, timeZone),
            showService: heightPx >= 34,
          };
        }),
      );
    }
    return laid;
  }, [events, timeZone, hours]);

  const weekRangeStr = useMemo(() => {
    const a = weekDays[0];
    const b = weekDays[6];
    const sameMonth =
      a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear();
    return sameMonth
      ? `${a.getDate()} – ${b.getDate()} de ${a.toLocaleDateString("pt-BR", { month: "long", year: "numeric" })}`
      : `${a.toLocaleDateString("pt-BR", { day: "2-digit", month: "short" })} – ${b.toLocaleDateString("pt-BR", { day: "2-digit", month: "short", year: "numeric" })}`;
  }, [weekDays]);

  const navBtn =
    "grid min-h-[44px] min-w-[44px] place-items-center rounded-full border border-border bg-card text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

  return (
    <div className="stat-card min-w-0 max-w-full overflow-hidden rounded-3xl p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            className={navBtn}
            onClick={() => {
              const d = new Date(weekStart);
              d.setDate(d.getDate() - 7);
              setWeekStart(d);
            }}
            aria-label="Semana anterior"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setWeekStart(calStartOfWeek(new Date()))}
            className="btn-outline-brand inline-flex min-h-[44px] items-center !rounded-full text-sm"
          >
            Hoje
          </button>
          <button
            type="button"
            className={navBtn}
            onClick={() => {
              const d = new Date(weekStart);
              d.setDate(d.getDate() + 7);
              setWeekStart(d);
            }}
            aria-label="Próxima semana"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
        <p className="min-w-0 truncate text-sm font-semibold capitalize text-foreground">
          {weekRangeStr}
        </p>
      </div>

      {isError ? (
        <div
          role="alert"
          className="py-10 text-center text-sm text-destructive"
        >
          Não foi possível carregar a semana. Tente novamente.
        </div>
      ) : events.length === 0 ? (
        <div className="px-4 py-10 text-center">
          <span className="mx-auto mb-3 grid h-11 w-11 place-items-center rounded-full bg-muted text-muted-foreground">
            <CalendarRange className="h-5 w-5" strokeWidth={2} />
          </span>
          <p className="text-sm font-semibold text-foreground">
            Nenhum agendamento nesta semana
          </p>
          <p className="text-xs text-muted-foreground mt-1">
            {search || status !== "all"
              ? "Ajuste os filtros para ver os horários."
              : "Use \u201cNovo agendamento\u201d para marcar um horário."}
          </p>
        </div>
      ) : (
        <div className="max-w-full overflow-x-auto overscroll-x-contain scrollbar-slim">
          <div className="min-w-[760px]">
            <div className="grid grid-cols-[64px_repeat(7,minmax(0,1fr))]">
              <div className="h-10" />
              {weekDays.map((d) => {
                const isToday = zonedDateKey(d, timeZone) === todayKey;
                return (
                  <div
                    key={d.toISOString()}
                    className={cn(
                      "flex flex-col items-center justify-center gap-0.5 border-l border-border text-center",
                      isToday && "bg-muted/60",
                    )}
                  >
                    <span
                      className={cn(
                        "text-[11px] font-semibold uppercase tracking-wide",
                        isToday ? "text-foreground" : "text-muted-foreground",
                      )}
                    >
                      {WEEKDAYS_PT_SHORT[weekdayInTimeZone(d, timeZone)]}
                    </span>
                    <span
                      className={cn(
                        "grid h-7 w-7 place-items-center rounded-full text-sm font-bold",
                        isToday && "bg-medal text-medal-foreground",
                      )}
                    >
                      {d.getDate()}
                    </span>
                  </div>
                );
              })}
            </div>
            <div
              className="grid grid-cols-[64px_repeat(7,minmax(0,1fr))] border-t border-border"
              style={{ height: fullPx }}
            >
              <div className="relative border-r border-border">
                {hours.map((h) => (
                  <span
                    key={h}
                    className="absolute right-2 -translate-y-1/2 text-[10px] tabular-nums text-muted-foreground"
                    style={{ top: (h - hours[0]) * CAL_HOUR_PX }}
                  >
                    {String(h).padStart(2, "0")}:00
                  </span>
                ))}
              </div>
              {weekDays.map((d) => {
                const dayKey = zonedDateKey(d, timeZone);
                const dayEvents = eventsByDay.get(dayKey) ?? [];
                const isToday = dayKey === todayKey;
                return (
                  <div
                    key={d.toISOString()}
                    className={cn(
                      "relative min-w-0 border-l border-border",
                      isToday && "bg-muted/40",
                    )}
                    style={{
                      // Linhas de hora via gradiente: remove 7×N spans do DOM.
                      backgroundImage:
                        "repeating-linear-gradient(to bottom, transparent 0, transparent 55px, color-mix(in srgb, var(--border) 40%, transparent) 55px, color-mix(in srgb, var(--border) 40%, transparent) 56px)",
                    }}
                  >
                    {dayEvents.map((ev) => (
                      <CalendarEvent
                        key={ev.a.id}
                        ev={ev}
                        onSelect={onSelect}
                      />
                    ))}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export const WeekCalendar = memo(WeekCalendarInner);
