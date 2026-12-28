import { formatBRL, formatLongDate, formatTime } from "@/lib/booking";
import { whatsappUrlBR } from "@/lib/phone";
import type { Appt } from "./types";

export function whatsAppUrl(phone: string) {
  return whatsappUrlBR(phone);
}

export function whatsAppMsg(
  a: Appt,
  businessName: string,
  status: Appt["status"],
  customConfirmed: string | null,
  customCancelled: string | null,
  // Fuso do estabelecimento: a mensagem vai pro cliente com o horário
  // da loja, não o do aparelho de quem envia (viagem/fuso errado no
  // celular mudava data/hora da mensagem).
  timeZone?: string | null,
) {
  if (status === "completed") return "";
  const startsAt = new Date(a.starts_at);
  const date = formatLongDate(startsAt, timeZone);
  const time = formatTime(startsAt, timeZone);
  const vars: Record<string, string> = {
    "{nome}": a.client_name,
    "{negocio}": businessName,
    "{data}": date,
    "{horario}": time,
    "{servico}": a.service_snapshot_name,
    "{valor}": formatBRL(a.service_snapshot_price_cents),
  };
  const replace = (s: string) =>
    Object.entries(vars).reduce((acc, [k, v]) => acc.replaceAll(k, v), s);
  const template = status === "confirmed" ? customConfirmed : customCancelled;
  if (template?.trim()) return replace(template);
  if (status === "confirmed") {
    return `Ola ${a.client_name}! Seu agendamento na ${businessName} esta agendado!\n\nData: ${date}\nHorario: ${time}\nServico: ${a.service_snapshot_name}\nValor: ${formatBRL(a.service_snapshot_price_cents)}\n\nQualquer duvida, estamos a disposicao!`;
  }
  return `Ola ${a.client_name}! Notamos que voce cancelou seu agendamento na ${businessName}.\n\nSe precisar de ajuda ou quiser remarcar, e so nos chamar! Estamos aqui para o que precisar.`;
}
