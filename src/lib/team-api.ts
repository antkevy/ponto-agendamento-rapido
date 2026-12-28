import { supabase } from "@/integrations/supabase/client";

export type TeamInviteRole = "editor" | "user";

export type TeamInviteResult = {
  ok: true;
  alreadyMember: boolean;
  /** true = convite pendente aguardando aceite da pessoa convidada. */
  pending: boolean;
  email: string;
  role: string;
  userId: string | null;
  /** Link de aceite para compartilhar (token de uso único, 7 dias). */
  acceptPath: string | null;
  expiresAt: string | null;
  tempPassword: string | null;
};

/** Convida um funcionário para a mesma agenda (acesso com login). */
export async function inviteTeamMember(body: {
  email: string;
  role: TeamInviteRole;
}): Promise<TeamInviteResult> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  const response = await fetch("/api/team/invite", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const payload = (await response.json().catch(() => ({}))) as TeamInviteResult & {
    error?: string;
  };
  if (!response.ok) throw new Error(payload.error ?? "Não foi possível enviar o convite.");
  return payload;
}

export type TeamAcceptResult = {
  ok: true;
  role: string;
  businessName: string | null;
};

/** Aceite explícito do convite (autenticado com o e-mail convidado). */
export async function acceptTeamInvite(token: string): Promise<TeamAcceptResult> {
  const { data } = await supabase.auth.getSession();
  const accessToken = data.session?.access_token;
  const response = await fetch("/api/team/accept", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
    },
    body: JSON.stringify({ token }),
  });
  const payload = (await response.json().catch(() => ({}))) as TeamAcceptResult & {
    error?: string;
  };
  if (!response.ok) throw new Error(payload.error ?? "Não foi possível aceitar o convite.");
  return payload;
}
