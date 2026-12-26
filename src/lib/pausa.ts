/**
 * Pausa/intervalo dentro do expediente (ex.: almoço 12:00–13:00) sem
 * tabela nem migration novas: a pausa é o vão entre duas faixas do
 * mesmo dia em `horarios` (loja) ou `disponibilidade_funcionario`
 * (pessoa). Criar a pausa divide a faixa que a contém em duas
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

export type PlanoPausa =
  | {
      ok: true;
      /** Faixa existente a encurtar (fim vira o início da pausa). */
      faixa: FaixaHorario;
      novoFim: string; // "HH:MM:SS"
      /** Segunda metade, a inserir; null quando a pausa encosta no fim. */
      novaFaixa: { start_time: string; end_time: string } | null;
      /** Novo início quando a pausa encosta no começo da faixa. */
      novoInicio?: string;
    }
  | { ok: false; erro: string };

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

/**
 * Plano para criar a pausa `inicio`–`fim` ("HH:MM") nas faixas de um
 * dia. A pausa precisa caber dentro de uma única faixa aberta (não
 * pode cobrir a faixa inteira — para fechar o dia existe o toggle —
 * nem atravessar um vão que já existe).
 */
export function planoPausa(faixas: FaixaHorario[], inicio: string, fim: string): PlanoPausa {
  if (!inicio || !fim || minutos(fim) <= minutos(inicio)) {
    return { ok: false, erro: "O fim da pausa deve ser depois do início." };
  }
  const faixa = ordenarFaixas(faixas).find(
    (f) => minutos(f.start_time) <= minutos(inicio) && minutos(fim) <= minutos(f.end_time),
  );
  if (!faixa) {
    return {
      ok: false,
      erro: "A pausa precisa ficar dentro de um horário de atendimento desse dia.",
    };
  }
  if (minutos(inicio) === minutos(faixa.start_time) && minutos(fim) === minutos(faixa.end_time)) {
    return {
      ok: false,
      erro: "Essa pausa fecharia o dia inteiro. Use o botão do dia para fechar.",
    };
  }
  if (minutos(inicio) === minutos(faixa.start_time)) {
    // Pausa encostada no começo: só empurra o início da faixa.
    return {
      ok: true,
      faixa,
      novoInicio: `${fim}:00`,
      novoFim: faixa.end_time,
      novaFaixa: null,
    };
  }
  if (minutos(fim) === minutos(faixa.end_time)) {
    // Pausa encostada no fim: só antecipa o fim da faixa.
    return { ok: true, faixa, novoFim: `${inicio}:00`, novaFaixa: null };
  }
  return {
    ok: true,
    faixa,
    novoFim: `${inicio}:00`,
    novaFaixa: { start_time: `${fim}:00`, end_time: faixa.end_time },
  };
}
