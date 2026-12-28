/**
 * Decisão pura do aceite de convite de equipe (consentimento).
 *
 * Convidar NÃO concede acesso: cria convite pendente com token de uso
 * único. O acesso (team_members) só nasce quando a pessoa convidada,
 * autenticada com o MESMO e-mail do convite, aceita explicitamente.
 * A parte servidor (hash do token, banco) fica em team.server.ts.
 */

export const TEAM_INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Token: 32 bytes aleatórios em base64url (43 caracteres). */
export function isValidInviteToken(token: unknown): token is string {
  return typeof token === "string" && /^[A-Za-z0-9_-]{43}$/.test(token);
}

export type InviteAcceptDecision =
  { ok: true } | { ok: false; reason: "ja_aceito" | "expirado" | "email_diferente" };

export function inviteAcceptDecision(input: {
  acceptedAt: string | null;
  expiresAt: string;
  inviteEmail: string;
  userEmail: string | null | undefined;
  nowMs: number;
}): InviteAcceptDecision {
  if (input.acceptedAt) return { ok: false, reason: "ja_aceito" };
  const expiresMs = Date.parse(input.expiresAt);
  if (!Number.isFinite(expiresMs) || expiresMs <= input.nowMs) {
    return { ok: false, reason: "expirado" };
  }
  const userEmail = (input.userEmail ?? "").trim().toLowerCase();
  if (!userEmail || userEmail !== input.inviteEmail.trim().toLowerCase()) {
    return { ok: false, reason: "email_diferente" };
  }
  return { ok: true };
}
