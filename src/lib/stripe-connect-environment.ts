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
  return "A chave Stripe do Agendaí está sem permissão para contas Connect. No painel da Stripe, libere as permissões de Connect (contas e links de conta) na chave restrita e tente de novo.";
}
