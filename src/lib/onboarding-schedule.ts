/**
 * Horários do onboarding: conversão das linhas salvas para o rascunho da
 * tela e plano de substituição (o que inserir/atualizar/apagar) para o
 * salvamento refletir exatamente o que está na tela — inclusive dia
 * desativado ou horário alterado. Módulo puro, testável sem Supabase.
 */

export type DayDraft = {
  enabled: boolean;
  start: string;
  end: string;
  breakEnabled: boolean;
  breakStart: string;
  breakEnd: string;
};

export const DEFAULT_DAY: DayDraft = {
  enabled: false,
  start: "09:00",
  end: "18:00",
  breakEnabled: false,
  breakStart: "12:00",
  breakEnd: "13:00",
};

export type ScheduleRow = {
  id?: string;
  weekday: number;
  start_time: string;
  end_time: string;
};

export type ScheduleRange = { weekday: number; start_time: string; end_time: string };

/**
 * Linhas salvas -> rascunho por dia da semana. Dia com uma faixa só não
 * tem pausa (rows[1] não existe — era o crash do onboarding); dia com
 * 2+ faixas usa a primeira pausa entre a 1ª e a 2ª faixa.
 */
export function initialDays(existing: ScheduleRow[]): DayDraft[] {
  const days: DayDraft[] = Array.from({ length: 7 }, () => ({ ...DEFAULT_DAY }));
  for (let weekday = 0; weekday < 7; weekday += 1) {
    const rows = existing
      .filter((r) => r.weekday === weekday)
      .sort((a, b) => a.start_time.localeCompare(b.start_time));
    if (rows.length === 0) continue;
    const first = rows[0];
    const second = rows[1];
    const last = rows[rows.length - 1];
    days[weekday] = {
      enabled: true,
      start: first.start_time.slice(0, 5),
      end: last.end_time.slice(0, 5),
      breakEnabled: Boolean(second),
      breakStart: second ? first.end_time.slice(0, 5) : DEFAULT_DAY.breakStart,
      breakEnd: second ? second.start_time.slice(0, 5) : DEFAULT_DAY.breakEnd,
    };
  }
  return days;
}

function rangeKey(r: ScheduleRange): string {
  return `${r.weekday}-${r.start_time.slice(0, 5)}-${r.end_time.slice(0, 5)}`;
}

export type ScheduleReplacementPlan = {
  /** Faixas novas sem linha reaproveitável: INSERT. */
  insert: ScheduleRange[];
  /** Linhas existentes reaproveitadas com horário novo: UPDATE por id. */
  update: Array<{ id: string; range: ScheduleRange }>;
  /** Linhas que sobraram (dia desativado/duplicada): DELETE por id. */
  removeIds: string[];
};

/**
 * Plano mínimo para as linhas salvas virarem exatamente `desired`:
 * faixa idêntica fica, faixa alterada reaproveita uma linha existente
 * (UPDATE em vez de DELETE+INSERT), sobra é apagada e falta é inserida.
 * Sem id nas linhas existentes não há como atualizar/apagar: tudo que
 * não é idêntico vira INSERT (comportamento antigo, só como fallback).
 */
export function planScheduleReplacement(
  existing: ScheduleRow[],
  desired: ScheduleRange[],
): ScheduleReplacementPlan {
  const wanted = [...new Map(desired.map((r) => [rangeKey(r), r])).values()];
  const pool = [...existing];
  const insert: ScheduleRange[] = [];
  const update: ScheduleReplacementPlan["update"] = [];

  for (const range of wanted) {
    const exactIdx = pool.findIndex((r) => rangeKey(r) === rangeKey(range));
    if (exactIdx >= 0) {
      pool.splice(exactIdx, 1);
      continue;
    }
    const reusableIdx = pool.findIndex((r) => typeof r.id === "string" && r.id.length > 0);
    if (reusableIdx >= 0) {
      const [row] = pool.splice(reusableIdx, 1);
      update.push({ id: row.id as string, range });
    } else {
      insert.push(range);
    }
  }

  const removeIds = pool
    .map((r) => r.id)
    .filter((id): id is string => typeof id === "string" && id.length > 0);
  return { insert, update, removeIds };
}
