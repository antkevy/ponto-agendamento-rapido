import { useEffect, useMemo, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { db } from "@/lib/db-tables";
import { isValidTimeZone, zonedDateKey, zonedDayBounds, zonedTodayKey } from "@/lib/booking";
import { preparedRpc } from "@/lib/untyped-db";
import { shiftKey } from "@/lib/faturamento-dates";
import { MEDALS } from "@/components/faturamento/medals";

type CompletedRow = {
  starts_at: string;
  service_snapshot_price_cents: number;
};

/** Formato retornado pela RPC `faturamento_overview` (docs/sql). */
type OverviewRpc = {
  day?: number;
  week?: number;
  month?: number;
  total?: number;
  todayCount?: number;
  achievedOn?: Record<string, string | null>;
};

export type FaturamentoOverview = {
  /** Receita concluída hoje (fuso do profissional). */
  day: number;
  /** Acumulado dos últimos 7 dias. */
  week: number;
  /** Receita concluída no mês corrente. */
  month: number;
  /** Receita concluída em todo o histórico. */
  total: number;
  /** Data (yyyy-MM-dd) em que cada meta foi conquistada. */
  achievedOn: Record<number, string>;
  /** Agendamentos não cancelados de hoje. */
  todayCount: number;
};

const PAGE = 1000;
const MAX_PAGES = 10;

async function fetchCompletedPages(proId: string, pageCount: number): Promise<CompletedRow[]> {
  // Mais recentes primeiro (com desempate em id) para que, acima do teto de
  // páginas, o total contemple o histórico mais novo; depois inverte.
  const results = await Promise.all(
    Array.from({ length: pageCount }, (_, page) =>
      supabase
        .from(db.agendamentos)
        .select("starts_at, service_snapshot_price_cents")
        .eq("professional_id", proId)
        .eq("status", "completed")
        .order("starts_at", { ascending: false })
        .order("id", { ascending: false })
        .range(page * PAGE, (page + 1) * PAGE - 1),
    ),
  );
  for (const result of results) {
    if (result.error) throw result.error;
  }
  const rows = results.flatMap((result) => result.data ?? []) as unknown as CompletedRow[];
  return rows.reverse();
}

async function fetchCompletedSequential(proId: string): Promise<CompletedRow[]> {
  const rows: CompletedRow[] = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const result = await supabase
      .from(db.agendamentos)
      .select("starts_at, service_snapshot_price_cents")
      .eq("professional_id", proId)
      .eq("status", "completed")
      .order("starts_at", { ascending: false })
      .order("id", { ascending: false })
      .range(page * PAGE, (page + 1) * PAGE - 1);
    if (result.error) throw result.error;
    const pageRows = (result.data ?? []) as unknown as CompletedRow[];
    rows.push(...pageRows);
    if (pageRows.length < PAGE) break;
  }
  return rows.reverse();
}

/**
 * Só libera quando o navegador estiver ocioso (ou após um teto de 2s).
 * Usado no painel para que os indicadores principais renderizem antes de
 * disparar a busca do histórico de faturamento (que pode ser pesada).
 */
function useIdleReady(defer: boolean): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!defer || ready) return;
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof w.requestIdleCallback === "function") {
      const id = w.requestIdleCallback(() => setReady(true), { timeout: 2_000 });
      return () => w.cancelIdleCallback?.(id);
    }
    const t = window.setTimeout(() => setReady(true), 300);
    return () => window.clearTimeout(t);
  }, [defer, ready]);
  return !defer || ready;
}

/**
 * Visão fixa de faturamento (hoje / 7 dias / mês / histórico) + datas de
 * conquista das medalhas. Compartilhada entre o painel e a aba Faturamento
 * (mesma queryKey = cache compartilhado).
 *
 * `defer` adia a busca até o navegador ficar ocioso — usado no painel para
 * não competir com as queries dos indicadores no primeiro paint.
 */
export function useFaturamentoOverview(
  proId: string | undefined,
  timeZone: string | null,
  options?: { defer?: boolean },
) {
  const defer = !!options?.defer;
  const idleReady = useIdleReady(defer);
  const todayKey = useMemo(() => zonedTodayKey(timeZone), [timeZone]);
  const { start: todayStart, end: todayEnd } = useMemo(() => {
    const [year, month, day] = todayKey.split("-").map(Number);
    return zonedDayBounds(year, month, day, timeZone);
  }, [todayKey, timeZone]);

  return useQuery<FaturamentoOverview>({
    queryKey: ["faturamento-overview", proId],
    enabled: !!proId && idleReady,
    staleTime: 5 * 60_000,
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const id = proId!;
      const tz = isValidTimeZone(timeZone)
        ? timeZone
        : Intl.DateTimeFormat().resolvedOptions().timeZone;

      // 1) Caminho rápido: RPC `faturamento_overview` (docs/sql/
      //    faturamento_overview.sql) — uma única varredura no banco em vez
      //    de baixar até 10.000 linhas para somar no navegador.
      const rpc = await preparedRpc<OverviewRpc>("faturamento_overview", {
        p_professional_id: id,
        p_timezone: tz,
      });
      if (!rpc.error && rpc.data) {
        const achievedOn: Record<number, string> = {};
        for (const [key, value] of Object.entries(rpc.data.achievedOn ?? {})) {
          if (value) achievedOn[Number(key)] = value;
        }
        return {
          day: rpc.data.day ?? 0,
          week: rpc.data.week ?? 0,
          month: rpc.data.month ?? 0,
          total: rpc.data.total ?? 0,
          todayCount: rpc.data.todayCount ?? 0,
          achievedOn,
        } satisfies FaturamentoOverview;
      }
      if (rpc.error) {
        // Provavelmente a migração ainda não foi aplicada (ou fuso inválido):
        // cai no paginado abaixo, que sempre funciona.
        console.warn("[faturamento-overview] RPC indisponível, usando fallback:", rpc.error);
      }

      // 2) Fallback paginado (compatibilidade sem a migração).
      const [countResult, todayResult] = await Promise.all([
        supabase
          .from(db.agendamentos)
          .select("id", { count: "exact", head: true })
          .eq("professional_id", id)
          .eq("status", "completed"),
        supabase
          .from(db.agendamentos)
          .select("id, status")
          .eq("professional_id", id)
          .gte("starts_at", todayStart.toISOString())
          .lt("starts_at", todayEnd.toISOString()),
      ]);
      if (todayResult.error) throw todayResult.error;

      // Count indisponível → pagina sequencialmente (compatibilidade).
      const completed = countResult.error
        ? await fetchCompletedSequential(id)
        : await fetchCompletedPages(
            id,
            Math.min(Math.max(1, Math.ceil((countResult.count ?? 0) / PAGE)), MAX_PAGES),
          );

      const weekKey = shiftKey(todayKey, -6);
      const monthKey = `${todayKey.slice(0, 7)}-01`;
      let day = 0;
      let week = 0;
      let month = 0;
      let total = 0;
      const byDay = new Map<string, number>();
      for (const appt of completed) {
        const key = zonedDateKey(new Date(appt.starts_at), timeZone);
        const cents = appt.service_snapshot_price_cents;
        total += cents;
        if (key >= weekKey) week += cents;
        if (key >= monthKey) month += cents;
        if (key === todayKey) day += cents;
        byDay.set(key, (byDay.get(key) ?? 0) + cents);
      }

      // Data em que cada medalha foi conquistada (acumulado cronológico).
      const achievedOn: Record<number, string> = {};
      let running = 0;
      for (const key of [...byDay.keys()].sort()) {
        running += byDay.get(key)!;
        for (const medal of MEDALS) {
          if (achievedOn[medal.cents] === undefined && running >= medal.cents) {
            achievedOn[medal.cents] = key;
          }
        }
      }

      const todayCount = (todayResult.data ?? []).filter((a) => a.status !== "cancelled").length;
      return { day, week, month, total, achievedOn, todayCount };
    },
  });
}
