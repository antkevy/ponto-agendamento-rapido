/**
 * Sinal via Pix no agendamento: helpers compartilhados entre o navegador e o
 * Worker. Este módulo é puro (sem Supabase/Stripe) e pode ser importado dos
 * dois lados.
 */

export type DepositType = "fixed" | "percent" | "full";

export type DepositConfig = {
  enabled: boolean;
  type: DepositType;
  /** Centavos quando type = "fixed"; porcentagem (1-100) quando "percent". */
  value: number;
  /** Horas mínimas antes do atendimento para cancelar com devolução. */
  cancelHours: number;
  /** Cliente pode optar por pagar o valor total antecipado (Pix/cartão). */
  prepayEnabled: boolean;
};

export const DEPOSIT_DISABLED: DepositConfig = {
  enabled: false,
  type: "percent",
  value: 30,
  cancelHours: 24,
  prepayEnabled: false,
};

/** Lê a configuração de sinal de uma linha de profissionais (tolerante a schema ausente). */
export function parseDepositConfig(row: Record<string, unknown> | null | undefined): DepositConfig {
  if (!row) return { ...DEPOSIT_DISABLED };
  const type: DepositType =
    row.deposit_type === "fixed" || row.deposit_type === "full" ? row.deposit_type : "percent";
  const value =
    typeof row.deposit_value === "number" && Number.isFinite(row.deposit_value)
      ? Math.max(0, Math.round(row.deposit_value))
      : DEPOSIT_DISABLED.value;
  const cancelHours =
    typeof row.deposit_cancel_hours === "number" && Number.isFinite(row.deposit_cancel_hours)
      ? Math.min(720, Math.max(0, Math.round(row.deposit_cancel_hours)))
      : DEPOSIT_DISABLED.cancelHours;
  return {
    enabled: row.deposit_enabled === true,
    type,
    value,
    cancelHours,
    prepayEnabled: row.prepay_enabled === true,
  };
}

/** Valor do sinal em centavos para um total de agendamento. */
export function depositAmountCents(config: DepositConfig, totalCents: number): number {
  if (!config.enabled || totalCents <= 0) return 0;
  if (config.type === "full") return totalCents;
  if (config.type === "percent") {
    const percent = Math.min(100, Math.max(1, Math.round(config.value)));
    return Math.min(totalCents, Math.round((totalCents * percent) / 100));
  }
  return Math.min(totalCents, Math.max(0, Math.round(config.value)));
}

/** Janela máxima de antecedência do sinal (mesma do agendamento público). */
export const MAX_DEPOSIT_ADVANCE_MS = 120 * 24 * 60 * 60 * 1000;
export const MAX_DEPOSIT_DURATION_MS = 24 * 60 * 60 * 1000;
export const MAX_DEPOSIT_ITEMS = 20;
/** Teto do total do agendamento com sinal (R$ 100.000,00). */
export const MAX_DEPOSIT_TOTAL_CENTS = 100_000_00;

/**
 * Valida a janela do sinal no servidor: futuro, antecedência máxima e
 * duração máxima. Sem isto, a API direta criava checkout para horário
 * passado ou anos à frente. Retorna a mensagem de erro ou null.
 */
export function validateDepositWindow(
  startsAt: Date | null,
  endsAt: Date | null,
  nowMs: number = Date.now(),
): string | null {
  if (
    !startsAt ||
    !endsAt ||
    Number.isNaN(startsAt.getTime()) ||
    Number.isNaN(endsAt.getTime()) ||
    endsAt <= startsAt ||
    endsAt.getTime() - startsAt.getTime() > MAX_DEPOSIT_DURATION_MS
  ) {
    return "Horário inválido.";
  }
  if (startsAt.getTime() <= nowMs) return "Escolha um horário futuro para o agendamento.";
  if (startsAt.getTime() > nowMs + MAX_DEPOSIT_ADVANCE_MS) {
    return "Escolha um horário dentro dos próximos 120 dias.";
  }
  return null;
}

/** Texto curto da regra configurada ("30% do valor", "R$ 20,00 fixo", ...). */
export function depositRuleLabel(config: DepositConfig): string {
  if (config.type === "full") return "valor total do atendimento";
  if (config.type === "percent") {
    return `${Math.min(100, Math.max(1, Math.round(config.value)))}% do valor`;
  }
  return "valor fixo";
}

/** Converte "123,45" para centavos, rejeitando entrada inválida/parcial. */
export function parsePriceBRL(value: string): number | null {
  const clean = value.trim().replace(/\s/g, "");
  if (!/^\d{1,7}(?:[.,]\d{1,2})?$/.test(clean)) return null;
  return Math.round(Number(clean.replace(",", ".")) * 100);
}

// ---------------------------------------------------------------------------
// API do navegador (as rotas /api/deposit/* vivem no Worker)
// ---------------------------------------------------------------------------

export type DepositCheckoutInput = {
  slug: string;
  service_ids: string[];
  product_ids: string[];
  employee_id: string | null;
  starts_at: string;
  ends_at: string;
  client_name: string;
  client_phone: string;
  client_email?: string;
  notes?: string;
  /** Turnstile verificado no servidor na mesma requisição (uso único). */
  captchaToken?: string | null;
  /** Pagar o total antecipado em vez do sinal (ou sem sinal). */
  pay_full?: boolean;
  use_cashback?: boolean;
};

export type DepositCheckoutResult = {
  url: string;
  sessionId: string;
  depositCents: number;
};

export type DepositStatus = {
  status: string;
  paid: boolean;
  accessCode: string | null;
  appointmentId: string | null;
  startsAt: string | null;
  serviceName: string | null;
  priceCents: number | null;
  conflict: boolean;
};

async function readPayload<T>(response: Response): Promise<T> {
  const payload = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) {
    throw new Error(payload.error ?? "Não foi possível concluir a operação.");
  }
  return payload;
}

export async function startDepositCheckout(
  body: DepositCheckoutInput,
): Promise<DepositCheckoutResult> {
  const response = await fetch("/api/deposit/checkout", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return readPayload<DepositCheckoutResult>(response);
}

export async function getDepositStatus(sessionId: string, slug: string): Promise<DepositStatus> {
  const params = new URLSearchParams({ session_id: sessionId, slug });
  const response = await fetch(`/api/deposit/status?${params.toString()}`);
  return readPayload<DepositStatus>(response);
}
