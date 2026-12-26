/**
 * Pausa/intervalo dentro do expediente (ex.: almoço 12:00–13:00) sem
 * tabela nem migration novas: a pausa é o vão entre duas faixas do
 * mesmo dia em `horarios` (loja) ou `disponibilidade_funcionario`
 * (pessoa). A pausa é uma opção (opcional) do próprio formulário de
 * criar/editar horário — nunca uma etapa separada depois de salvar:
 * ao salvar, o expediente com pausa já nasce dividido em duas faixas
 * (08:00–12:00 e 13:00–18:00); remover a pausa funde as duas faixas
 * vizinhas de volta numa só.
 *
 * Quem respeita o vão, sem mudança: `computeSlots` (página pública)
 * só oferece início cujo atendimento cabe inteiro numa faixa, e
 * `assertScheduleAvailable` (servidor) + o trigger no banco exigem o
 * agendamento inteiro dentro de uma única faixa — nada atravessa a
 * pausa, nem por POST direto.
 */

export interface FaixaHorario {
  id: string;
  start_time: string; // "HH:MM:SS"
  end_time: string;
}

export interface PausaDoDia {
  /** Faixa que termina quando a pausa começa. */
  antes: FaixaHorario;
  /** Faixa que começa quando a pausa termina. */
  depois: FaixaHorario;
  inicio: string; // "HH:MM"
  fim: string; // "HH:MM"
}

function minutos(hora: string): number {
  const [h, m] = hora.split(":").map(Number);
  return h * 60 + (m || 0);
}

const hhmm = (hora: string) => hora.slice(0, 5);

/** Faixas do dia ordenadas por início (cópia; não muta a entrada). */
export function ordenarFaixas<T extends FaixaHorario>(faixas: T[]): T[] {
  return [...faixas].sort(
    (a, b) =>
      minutos(a.start_time) - minutos(b.start_time) || minutos(a.end_time) - minutos(b.end_time),
  );
}

/** Vãos entre faixas vizinhas do dia = pausas já existentes. */
export function pausasDoDia(faixas: FaixaHorario[]): PausaDoDia[] {
  const ordenadas = ordenarFaixas(faixas);
  const pausas: PausaDoDia[] = [];
  for (let i = 0; i + 1 < ordenadas.length; i++) {
    const antes = ordenadas[i];
    const depois = ordenadas[i + 1];
    if (minutos(depois.start_time) > minutos(antes.end_time)) {
      pausas.push({
        antes,
        depois,
        inicio: hhmm(antes.end_time),
        fim: hhmm(depois.start_time),
      });
    }
  }
  return pausas;
}

export type FaixasDoHorario =
  | { ok: true; faixas: Array<{ start_time: string; end_time: string }> }
  | { ok: false; erro: string };

/**
 * Faixas a gravar para um horário `inicio`–`fim` ("HH:MM") com pausa
 * opcional, tudo no mesmo salvar do formulário de criar/editar
 * horário: sem pausa, uma faixa; com pausa dentro do expediente,
 * duas faixas com o vão da pausa entre elas. Pausa encostada numa
 * ponta só encurta o expediente. Recusa pausa fora do expediente,
 * invertida ou cobrindo o horário inteiro.
 */
export function faixasComPausa(
  inicio: string,
  fim: string,
  pausa?: { inicio: string; fim: string } | null,
): FaixasDoHorario {
  if (!inicio || !fim || minutos(fim) <= minutos(inicio)) {
    return { ok: false, erro: "O horário final deve ser depois do inicial." };
  }
  if (!pausa) {
    return { ok: true, faixas: [{ start_time: `${inicio}:00`, end_time: `${fim}:00` }] };
  }
  if (!pausa.inicio || !pausa.fim || minutos(pausa.fim) <= minutos(pausa.inicio)) {
    return { ok: false, erro: "O fim da pausa deve ser depois do início." };
  }
  if (minutos(pausa.inicio) < minutos(inicio) || minutos(pausa.fim) > minutos(fim)) {
    return { ok: false, erro: "A pausa precisa ficar dentro do horário de atendimento." };
  }
  if (minutos(pausa.inicio) === minutos(inicio) && minutos(pausa.fim) === minutos(fim)) {
    return {
      ok: false,
      erro: "Essa pausa fecharia o horário inteiro. Desligue a pausa ou ajuste os horários.",
    };
  }
  const faixas: Array<{ start_time: string; end_time: string }> = [];
  if (minutos(pausa.inicio) > minutos(inicio)) {
    faixas.push({ start_time: `${inicio}:00`, end_time: `${pausa.inicio}:00` });
  }
  if (minutos(pausa.fim) < minutos(fim)) {
    faixas.push({ start_time: `${pausa.fim}:00`, end_time: `${fim}:00` });
  }
  return { ok: true, faixas };
}

/* Segunda a domingo (o banco guarda 0 = domingo): o domingo é o
   último dia da sequência, então entra no mesmo grupo quando as
   faixas são idênticas às de sábado — seg–sáb iguais + domingo igual
   é um grupo só, "Todos os dias". */
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

/**
 * Agrupa dias consecutivos (seg→dom) com faixas idênticas — inclusive
 * todos fechados/sem faixa. A assinatura normaliza formato
 * ("08:00" = "08:00:00") e ordem das faixas, para o domingo não
 * ficar fora do grupo por diferença de gravação. Dias iguais mas
 * não consecutivos não juntam.
 */
export function agruparDiasIdenticos(
  rows: Array<{ weekday: number; start_time: string; end_time: string }>,
): number[][] {
  const signature = (wd: number) =>
    rows
      .filter((r) => r.weekday === wd)
      .map((r) => `${hhmm(r.start_time)}-${hhmm(r.end_time)}`)
      .sort()
      .join("|");
  const groups: number[][] = [];
  for (const wd of WEEK_ORDER) {
    const last = groups[groups.length - 1];
    if (last && signature(last[0]) === signature(wd)) last.push(wd);
    else groups.push([wd]);
  }
  return groups;
}

/** Rótulo do grupo: semana inteira idêntica lê "Todos os dias";
 *  senão "Segunda a sábado", "Sábado e domingo" ou o dia sozinho. */
export function rotuloGrupoDias(days: number[], weekdayNames: string[]): string {
  if (days.length === 7) return "Todos os dias";
  const first = weekdayNames[days[0]];
  if (days.length === 1) return first;
  const last = weekdayNames[days[days.length - 1]].toLowerCase();
  return days.length === 2 ? `${first} e ${last}` : `${first} a ${last}`;
}
