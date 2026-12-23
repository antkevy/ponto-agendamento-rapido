/**
 * Conta Connect criada em outro ambiente Stripe (teste/sandbox) não existe
 * para a chave live — e vice-versa. O retrieve responde resource_missing /
 * "No such account". Isso não é falha do Worker: é reconexão pendente.
 */
export type StripeKeyMode = "live" | "test" | "unknown";

export function stripeKeyMode(key: string | undefined): StripeKeyMode {
  if (!key) return "unknown";
  if (key.startsWith("sk_live_") || key.startsWith("rk_live_")) return "live";
  if (key.startsWith("sk_test_") || key.startsWith("rk_test_")) return "test";
  return "unknown";
}

type StripeErrorLike = {
  code?: unknown;
  statusCode?: unknown;
  status?: unknown;
  message?: unknown;
  raw?: { code?: unknown; message?: unknown };
};

export function isStripeAccountEnvironmentMismatch(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as StripeErrorLike;
  const code = typeof err.code === "string" ? err.code : err.raw?.code;
  const message =
    typeof err.message === "string"
      ? err.message
      : typeof err.raw?.message === "string"
        ? err.raw.message
        : "";
  const status = typeof err.statusCode === "number" ? err.statusCode : err.status;
  if (/no such account/i.test(message)) return true;
  return code === "resource_missing" && (status === 404 || /account/i.test(message));
}

export function environmentMismatchMessage(mode: StripeKeyMode): string {
  return mode === "live"
    ? "Sua conta Stripe foi criada no ambiente de teste. Conecte novamente para criar a conta real e receber pagamentos."
    : "Sua conta Stripe foi criada em outro ambiente. Conecte novamente para continuar.";
}

/**
 * Chave restrita sem permissão para contas Connect: a Stripe responde
 * 403 permission_error. Sem traduzir, o dono só vê "tente mais tarde"
 * para sempre, sem saber que precisa liberar a permissão na chave.
 */
export function isStripePermissionError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as StripeErrorLike & { type?: unknown; raw?: { type?: unknown } };
  const type = typeof err.type === "string" ? err.type : err.raw?.type;
  const status = typeof err.statusCode === "number" ? err.statusCode : err.status;
  return type === "permission_error" || status === 403;
}

export function stripePermissionMessage(): string {
  // O fluxo usa Accounts v2 (/v2/core/accounts e /v2/core/account_links),
  // cuja permissão na chave restrita é "Accounts v2" (escrita) — separada
  // das permissões v1 "Accounts"/"Account Links" da seção Connect, que
  // sozinhas não autorizam as chamadas v2 (403 permission_error).
  return "A chave Stripe do Agendaí está sem a permissão Accounts v2. No painel da Stripe (Desenvolvedores > Chaves de API), edite a chave restrita e libere Accounts v2 em Escrita — é uma permissão separada de Accounts e Account Links. Depois toque em Tentar de novo.";
}

/** Mensagem acionável (sem detalhe interno) para falha ao falar com a Stripe. */
export function stripeConnectErrorMessage(error: unknown): string {
  if (isStripePermissionError(error)) return stripePermissionMessage();
  const err = (error ?? {}) as StripeErrorLike & { type?: unknown };
  const status = typeof err.statusCode === "number" ? err.statusCode : err.status;
  const code = typeof err.code === "string" ? err.code : err.raw?.code;
  if (status === 401 || code === "api_key_expired" || err.type === "authentication_error") {
    return "A chave Stripe do Agendaí é inválida ou expirou. Gere uma nova chave restrita no painel da Stripe, atualize o secret STRIPE_SECRET_KEY e tente de novo.";
  }
  if (status === 429 || err.type === "rate_limit_error") {
    return "A Stripe limitou as consultas por alguns instantes. Aguarde um minuto e toque em Tentar de novo.";
  }
  if (err.type === "api_connection_error" || err.type === "api_error") {
    return "A Stripe não respondeu à consulta. Toque em Tentar de novo; se persistir, verifique o status da Stripe.";
  }
  return "A Stripe recusou a consulta da conta Connect. Toque em Tentar de novo; se persistir, confira a permissão Accounts v2 (Escrita) da chave restrita no painel da Stripe.";
}
