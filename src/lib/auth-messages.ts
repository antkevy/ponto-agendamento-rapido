/**
 * Mensagens de autenticação sem enumeração de e-mail
 * (auditoria 2026-12-22, item 12 / B-06).
 *
 * Cadastro e recuperação respondem igual exista ou não a conta:
 * quem tenta descobrir se um e-mail está cadastrado recebe sempre a
 * mesma frase. Só erros que não revelam existência (rate limit,
 * captcha, senha fraca) têm mensagem própria.
 *
 * Funções puras para teste unitário; as telas só exibem o resultado.
 */

export const SIGNUP_GENERIC_MESSAGE =
  "Se este e-mail puder ser cadastrado, você receberá as instruções para confirmar a conta. Verifique sua caixa de entrada (e o spam).";

export const RESET_GENERIC_MESSAGE =
  "Se houver uma conta com este e-mail, enviamos um link de recuperação. Verifique sua caixa de entrada (e o spam).";

export const RATE_LIMIT_MESSAGE = "Muitas tentativas. Aguarde alguns minutos e tente de novo.";

export const CAPTCHA_MESSAGE = "Confirme a verificação de segurança e tente de novo.";

export type AuthErrorKind =
  "rate-limit" | "captcha" | "weak-password" | "already-registered" | "other";

/** Classifica o erro do Supabase Auth sem expor a mensagem crua. */
export function classifyAuthError(
  error: { message?: string; code?: string } | null | undefined,
): AuthErrorKind {
  const raw = `${error?.code ?? ""} ${error?.message ?? ""}`.toLowerCase();
  if (/rate limit|too many requests|over_request_rate_limit|over_email_send_rate_limit/.test(raw)) {
    return "rate-limit";
  }
  if (/captcha/.test(raw)) return "captcha";
  if (/weak_password|password.*(weak|too short|should be at least)/.test(raw)) {
    return "weak-password";
  }
  if (/already registered|already exists|user_already_exists|email_exists/.test(raw)) {
    return "already-registered";
  }
  return "other";
}

export type SignupOutcome =
  | { kind: "session"; message: null }
  | { kind: "check-email"; message: string }
  | { kind: "error"; message: string };

/**
 * Decide o desfecho do cadastro:
 * - com sessão: conta nova criada e logada (confirmação de e-mail
 *   desligada no painel) — segue o fluxo normal de onboarding;
 * - sem sessão (confirmação ligada), usuário ofuscado pelo Supabase
 *   (identities vazias = e-mail já existia) ou erro "already
 *   registered": TODOS caem na mesma mensagem genérica, sem criar
 *   perfil nem navegar como se tivesse logado;
 * - rate limit/captcha/senha fraca: mensagem própria (não enumera).
 */
export function signupOutcome(input: {
  error?: { message?: string; code?: string } | null;
  hasSession: boolean;
  identitiesCount?: number | null;
}): SignupOutcome {
  if (input.error) {
    switch (classifyAuthError(input.error)) {
      case "already-registered":
        return { kind: "check-email", message: SIGNUP_GENERIC_MESSAGE };
      case "rate-limit":
        return { kind: "error", message: RATE_LIMIT_MESSAGE };
      case "captcha":
        return { kind: "error", message: CAPTCHA_MESSAGE };
      case "weak-password":
        return {
          kind: "error",
          message: "A senha não atende aos requisitos de segurança. Escolha uma senha mais forte.",
        };
      default:
        return { kind: "error", message: "Não foi possível criar a conta. Tente novamente." };
    }
  }
  if (input.hasSession && input.identitiesCount !== 0) {
    return { kind: "session", message: null };
  }
  return { kind: "check-email", message: SIGNUP_GENERIC_MESSAGE };
}

/**
 * Recuperação de senha: sucesso e "e-mail não existe" respondem
 * igual. Só rate limit/captcha aparecem como erro.
 */
export function resetOutcome(error?: { message?: string; code?: string } | null): {
  kind: "sent" | "error";
  message: string;
} {
  if (error) {
    const kind = classifyAuthError(error);
    if (kind === "rate-limit") return { kind: "error", message: RATE_LIMIT_MESSAGE };
    if (kind === "captcha") return { kind: "error", message: CAPTCHA_MESSAGE };
  }
  return { kind: "sent", message: RESET_GENERIC_MESSAGE };
}
