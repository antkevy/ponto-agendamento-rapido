import { supabaseAdmin } from "../integrations/supabase/client.server";
import {
  aal2Required,
  decodeJwtAal,
  hasVerifiedMfaFactor,
  MFA_AAL2_CHECK_FAILED_MESSAGE,
  MFA_AAL2_REQUIRED_MESSAGE,
} from "./mfa-aal";

/**
 * Barreira AAL2 no servidor para leitura sensível (admin da plataforma,
 * status do SaaS do dono, status Stripe Connect, convite de equipe).
 *
 * Como sabe se o usuário tem MFA — os dois sinais, qualquer um basta:
 * 1. `user_security.mfa_enabled`, o mesmo sinal que
 *    `public.session_is_compliant()` usa nas policies do banco;
 * 2. fator verificado no Supabase Auth (auth admin API), para o caso de
 *    a flag dessincronizar do cadastro real do autenticador.
 *
 * O claim `aal` vem do JWT já validado por `auth.getUser(token)` no
 * chamador. Sessão AAL2 passa direto, sem consulta extra. Quem não tem
 * MFA não é bloqueado. Se a consulta falhar, falha fechada (403) em vez
 * de liberar leitura sensível sem saber se há MFA.
 *
 * Nunca importar de rota/componente: usa service_role.
 */
export async function assertAal2IfMfaEnabled(input: {
  /** JWT da sessão, já validado por auth.getUser no chamador. */
  token: string;
  userId: string;
  /** Constrói o erro 403 no tipo que o endpoint já usa. */
  makeError: (status: number, message: string) => Error;
}): Promise<void> {
  const aal = decodeJwtAal(input.token);
  if (aal === "aal2") return;

  // user_security pode não estar nos tipos gerados em todos os ambientes;
  // ponte tipada mínima, mesmo padrão do platform-admin.server.ts.
  type SecurityRow = { mfa_enabled: boolean | null };
  const db = supabaseAdmin as unknown as {
    from: (table: string) => {
      select: (cols: string) => {
        eq: (
          col: string,
          value: unknown,
        ) => {
          maybeSingle: () => PromiseLike<{
            data: SecurityRow | null;
            error: { message: string; code?: string } | null;
          }>;
        };
      };
    };
    auth: typeof supabaseAdmin.auth;
  };

  const [security, authUser] = await Promise.all([
    db.from("user_security").select("mfa_enabled").eq("user_id", input.userId).maybeSingle(),
    db.auth.admin.getUserById(input.userId),
  ]);

  if (security.error || authUser.error) {
    throw input.makeError(403, MFA_AAL2_CHECK_FAILED_MESSAGE);
  }

  const mfaEnabled =
    security.data?.mfa_enabled === true || hasVerifiedMfaFactor(authUser.data.user?.factors);

  if (aal2Required({ aal, mfaEnabled })) {
    throw input.makeError(403, MFA_AAL2_REQUIRED_MESSAGE);
  }
}
