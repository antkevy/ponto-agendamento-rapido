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
