import { supabase } from "@/integrations/supabase/client";

export type TeamInviteRole = "editor" | "user";

export type TeamInviteResult = {
  ok: true;
  alreadyMember: boolean;
  email: string;
  role: string;
  userId: string;
  /** Presente só quando o acesso foi criado agora (compartilhar uma vez). */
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
