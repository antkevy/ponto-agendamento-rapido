/**
 * Comprovantes de sinal / pagamento antecipado já confirmados.
 *
 * A fonte é a linha real de `payment_transactions` gravada no checkout do
 * sinal (`kind: "single"`, `status: "confirmed"` depois do webhook) com o
 * snapshot em `metadata` (`kind: "deposit"`, `finalized_at`, `paid_full`,
 * cliente, serviço e horário). Nada aqui inventa valor nem forma de
 * pagamento: o checkout aceita Pix/cartão conforme a conta Connect, então
 * o rótulo fala "sinal pago" / "total pago antecipado", sem cravar o meio.
 *
 * Módulo puro: usado pelo badge do menu (app-shell) e pela lista em
 * Dinheiro (app.faturamento) a partir da mesma consulta.
 */

export type DepositReceiptRow = {
  id: string;
  amount_cents: number;
  created_at?: string | null;
  metadata: Record<string, unknown> | null;
};

export type DepositReceipt = {
  id: string;
  amountCents: number;
  /** true = cliente pagou o total antecipado (prepay), não só o sinal. */
  paidFull: boolean;
  clientName: string;
  serviceName: string;
  /** Horário do atendimento (ISO), quando o snapshot traz. */
  startsAt: string | null;
  /** Quando o webhook/retorno confirmou o pagamento (ISO). */
  finalizedAt: string;
  agendamentoId: string | null;
};

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function isoOrNull(value: unknown): string | null {
  const raw = text(value);
  return raw && !Number.isNaN(Date.parse(raw)) ? raw : null;
}

/**
 * Filtra só comprovantes reais: metadata de sinal, finalizado e sem
 * conflito (conflito = sinal reembolsado, não é entrada). Ordena do
 * pagamento mais recente para o mais antigo.
 */
export function parseDepositReceipts(
  rows: readonly DepositReceiptRow[] | null | undefined,
): DepositReceipt[] {
  if (!rows) return [];
  const receipts: DepositReceipt[] = [];
  for (const row of rows) {
    const metadata = row.metadata;
    if (!metadata || metadata.kind !== "deposit") continue;
    if (metadata.conflict === true) continue;
    const finalizedAt = isoOrNull(metadata.finalized_at);
    if (!finalizedAt) continue;
    const amountCents =
      typeof row.amount_cents === "number" && Number.isFinite(row.amount_cents)
        ? Math.round(row.amount_cents)
        : 0;
    if (amountCents <= 0) continue;
    receipts.push({
      id: row.id,
      amountCents,
      paidFull: metadata.paid_full === true,
      clientName: text(metadata.client_name) || "Cliente",
      serviceName: text(metadata.service_snapshot_name) || "Atendimento",
      startsAt: isoOrNull(metadata.starts_at),
      finalizedAt,
      agendamentoId: text(metadata.agendamento_id) || null,
    });
  }
  return receipts.sort((a, b) => Date.parse(b.finalizedAt) - Date.parse(a.finalizedAt));
}

/** Chave do "já vi" do badge, por estabelecimento, neste aparelho. */
export function depositReceiptsSeenKey(professionalId: string): string {
  return `zodyn:sinais-vistos:${professionalId}`;
}

/**
 * Quantos comprovantes o dono ainda não viu neste aparelho. Sem marca
 * anterior (primeira vez), conta só os últimos 7 dias para o badge não
 * nascer cheio de pagamento antigo.
 */
export function unseenDepositReceiptCount(
  receipts: readonly DepositReceipt[],
  lastSeenIso: string | null | undefined,
  now: Date = new Date(),
): number {
  const lastSeen = isoOrNull(lastSeenIso);
  const since = lastSeen ? Date.parse(lastSeen) : now.getTime() - 7 * 24 * 60 * 60 * 1000;
  return receipts.filter((receipt) => Date.parse(receipt.finalizedAt) > since).length;
}
