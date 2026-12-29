/**
 * Cashback do estabelecimento: o dono ativa, escolhe % geral e pode
 * sobrescrever por serviço. Cliente acumula saldo (por telefone) ao
 * concluir atendimento ou pagar pedido, e usa como desconto no próximo
 * agendamento/produto. Servidor recalcula; triggers no banco creditam/
 * debitam de forma idempotente (migração 20261224140000_cashback.sql).
 */

export type CashbackConfig = { enabled: boolean; percent: number };
export const CASHBACK_DISABLED: CashbackConfig = { enabled: false, percent: 0 };

function numOr(v: unknown, fb: number): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fb;
}
export function clampCashbackPercent(v: number): number {
  return Math.min(90, Math.max(0, v));
}
export function parseCashbackConfig(
  row: Record<string, unknown> | null | undefined,
): CashbackConfig {
  if (!row) return { ...CASHBACK_DISABLED };
  return {
    enabled: row.cashback_enabled === true,
    percent: clampCashbackPercent(numOr(row.cashback_percent, 0)),
  };
}
export function cashbackInstalled(row: Record<string, unknown> | null | undefined): boolean {
  return !!row && "cashback_enabled" in row;
}
/** % do serviço: override (inclusive 0 = sem cashback) vence o geral. */
export function cashbackPercentForService(
  config: CashbackConfig,
  serviceOverride: number | null | undefined,
): number {
  if (!config.enabled) return 0;
  if (typeof serviceOverride === "number" && Number.isFinite(serviceOverride)) {
    return clampCashbackPercent(serviceOverride);
  }
  return config.percent;
}
export function cashbackCreditCents(baseCents: number, percent: number): number {
  if (baseCents <= 0 || percent <= 0) return 0;
  return Math.floor((baseCents * clampCashbackPercent(percent)) / 100);
}
/** Uso limitado ao saldo e ao teto pagável (nunca abaixo do mínimo). */
export function cashbackUseCents(balanceCents: number, capCents: number): number {
  return Math.max(0, Math.min(Math.floor(balanceCents), Math.floor(capCents)));
}
/**
 * Uso exibido no checkout de produtos: mesmo teto do servidor
 * (saldo, fora a entrega, piso mínimo pagável). A tela mostra o total
 * já abatido; o servidor recalcula e é a fonte da verdade.
 */
export function cashbackCheckoutUseCents(input: {
  balanceCents: number;
  totalCents: number;
  deliveryFeeCents?: number;
  minTotalCents?: number;
}): number {
  const cap =
    Math.floor(input.totalCents) -
    Math.floor(input.deliveryFeeCents ?? 0) -
    Math.floor(input.minTotalCents ?? 50);
  return cashbackUseCents(input.balanceCents, cap);
}

/**
 * Decisão de revelar o saldo na página pública. Slug + telefone não
 * provam posse do número: sem captcha, qualquer um enumerava saldos
 * (rate-limit só desacelerava). Em produção, saldo só com Turnstile
 * verificado na mesma requisição (fail-closed, mesmo padrão do
 * booking); fora de produção, sem token segue o fluxo de dev do
 * booking, mas token presente precisa verificar. A config pública
 * (enabled/percent, sem saldo) não passa por aqui.
 */
export function cashbackBalanceReveal(input: {
  production: boolean;
  hasToken: boolean;
  captchaVerified: boolean;
}): boolean {
  if (input.hasToken) return input.captchaVerified;
  return !input.production;
}

export type CashbackMovement = { tipo: string; valor_cents: number };
export function cashbackBalanceCents(movements: CashbackMovement[]): number {
  return movements.reduce(
    (acc, m) => acc + (m.tipo === "credito" ? m.valor_cents : -m.valor_cents),
    0,
  );
}
