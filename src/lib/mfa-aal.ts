/**
 * Decisão pura de AAL2 (MFA) para endpoints servidor de leitura sensível.
 *
 * Regra (mesma de `public.session_is_compliant()` no banco): quem tem MFA
 * cadastrado só acessa com sessão AAL2 (senha + código do autenticador).
 * Quem NÃO tem MFA não é bloqueado por esta checagem — exigir cadastro de
 * MFA é decisão de produto separada.
 *
 * A parte servidor (consultar `user_security.mfa_enabled` e os fatores
 * verificados no Supabase Auth) fica em `mfa-aal.server.ts`.
 */

export const MFA_AAL2_REQUIRED_MESSAGE =
  "Complete a verificação em duas etapas (MFA) para continuar: saia e entre novamente informando o código do seu autenticador.";

export const MFA_AAL2_CHECK_FAILED_MESSAGE =
  "Não foi possível verificar a autenticação em duas etapas agora. Tente novamente em instantes.";

/**
 * Lê o claim `aal` do JWT. NÃO verifica assinatura: só pode ser usado
 * depois que o token já foi validado pelo Supabase Auth
 * (`supabaseAdmin.auth.getUser(token)`), como fazem os endpoints servidor.
 * Retorna null para token malformado/sem claim (tratado como AAL1).
 */
export function decodeJwtAal(token: string): string | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    const payload = JSON.parse(atob(padded)) as { aal?: unknown };
    return typeof payload.aal === "string" ? payload.aal : null;
  } catch {
    return null;
  }
}

/** true quando a sessão precisa completar o MFA antes de acessar. */
export function aal2Required(input: { aal: string | null; mfaEnabled: boolean }): boolean {
  return input.mfaEnabled && input.aal !== "aal2";
}

type MfaFactorLike = { status?: string | null; factor_type?: string | null } | null | undefined;

/** true se o usuário tem algum fator MFA verificado no Supabase Auth. */
export function hasVerifiedMfaFactor(
  factors: readonly MfaFactorLike[] | null | undefined,
): boolean {
  if (!factors) return false;
  return factors.some((factor) => factor?.status === "verified");
}
