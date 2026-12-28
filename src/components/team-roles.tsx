import { useState } from "react";
import { SheetSelect } from "@/components/sheet-select";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Users } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { ROLE_LABEL, useUserRole } from "@/hooks/use-user-role";
import { copyText } from "@/lib/clipboard";
import { inviteTeamMember, type TeamInviteResult, type TeamInviteRole } from "@/lib/team-api";

type Member = {
  user_id: string;
  email: string;
  role: string;
  mfa_enabled: boolean;
  password_changed_at: string | null;
};

const ROLES = ["admin", "editor", "user"] as const;

/** Lista e altera papéis. A RPC já bloqueia qualquer chamado não-admin. */
export function TeamRoles() {
  const { user } = useAuth();
  const { isAdmin } = useUserRole();
  const qc = useQueryClient();
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<TeamInviteRole>("user");
  const [inviteResult, setInviteResult] = useState<TeamInviteResult | null>(null);

  const invite = useMutation({
    mutationFn: () =>
      inviteTeamMember({ email: inviteEmail.trim().toLowerCase(), role: inviteRole }),
    onSuccess: (result) => {
      setInviteResult(result);
      setInviteEmail("");
      qc.invalidateQueries({ queryKey: ["team_members"] });
      toast.success("Convite criado.");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const {
    data: members,
    isLoading,
    isError,
  } = useQuery({
    queryKey: ["team_members"],
    queryFn: async (): Promise<Member[]> => {
      const { data, error } = await supabase.rpc("list_team_members");
      if (error) throw error;
      return (data ?? []) as Member[];
    },
  });

  const changeRole = useMutation({
    mutationFn: async ({ userId, role }: { userId: string; role: string }) => {
      const { data, error } = await supabase.rpc("set_user_role", {
        p_user_id: userId,
        p_role: role,
      });
      if (error) throw error;
      if (!data) throw new Error("Não foi possível alterar o papel deste usuário.");
    },
    onSuccess: () => {
      toast.success("Papel atualizado.");
      qc.invalidateQueries({ queryKey: ["team_members"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <section className="card-elevated min-w-0 space-y-5 p-4 sm:p-6">
      <div className="flex min-w-0 items-start gap-3 sm:items-center">
        <span className="ui-icon-bubble grid aspect-square h-10 w-10 flex-none shrink-0 place-items-center rounded-xl">
          <Users className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-lg font-bold tracking-tight">Equipe e permissões</h3>
          <p className="text-xs text-muted-foreground">
            Administradores podem editar tudo; editores podem gerenciar catálogo e horários.
          </p>
        </div>
      </div>

      {isAdmin && (
        <div className="rounded-xl border border-border p-4 space-y-3">
          <div>
            <p className="text-sm font-semibold">Convidar funcionário</p>
            <p className="text-xs text-muted-foreground">
              Ele recebe um link e só entra na equipe depois de aceitar o convite com o próprio
              e-mail.
            </p>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="email"
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="email@do-funcionario.com"
              autoComplete="email"
              aria-label="E-mail do funcionário"
              className="min-h-[48px] w-full min-w-0 flex-1 rounded-lg border border-border bg-background px-3 text-base sm:text-sm"
            />
            <SheetSelect
              title="Papel do convidado"
              value={inviteRole}
              onChange={(v) => setInviteRole(v === "editor" ? "editor" : "user")}
              options={[
                { value: "user", label: "Usuário (somente leitura)" },
                { value: "editor", label: "Editor (catálogo e horários)" },
              ]}
              className="w-full sm:w-64"
            />
            <button
              type="button"
              disabled={!inviteEmail.trim() || invite.isPending}
              onClick={() => invite.mutate()}
              className="btn-brand min-h-[48px] w-full disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-50 sm:w-auto"
            >
              {invite.isPending ? "Convidando..." : "Convidar"}
            </button>
          </div>
          {inviteResult && (
            <div className="rounded-lg bg-muted p-3 text-sm space-y-2">
              {inviteResult.alreadyMember ? (
                <p>
                  <strong className="break-all">{inviteResult.email}</strong> já faz parte da
                  equipe.
                </p>
              ) : (
                <>
                  <p>
                    Convite para <strong className="break-all">{inviteResult.email}</strong> como{" "}
                    {ROLE_LABEL[inviteResult.role as keyof typeof ROLE_LABEL] ?? inviteResult.role}.
                    O acesso só é liberado quando ele aceitar.
                  </p>
                  {inviteResult.acceptPath ? (
                    <>
                      <p className="flex flex-wrap items-center gap-2">
                        <code className="min-w-0 flex-1 break-all rounded bg-background px-2 py-1 font-mono text-xs">
                          {`${window.location.origin}${inviteResult.acceptPath}`}
                        </code>
                        <button
                          type="button"
                          onClick={async () => {
                            const ok = await copyText(
                              `${window.location.origin}${inviteResult.acceptPath}`,
                            );
                            if (ok) toast.success("Link copiado.");
                            else toast.error("Não foi possível copiar.");
                          }}
                          className="min-h-[36px] rounded-lg border border-border px-2 text-xs font-semibold"
                        >
                          Copiar link
                        </button>
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Compartilhe com o funcionário. O link vale por 7 dias, é de uso único e só
                        funciona entrando com o e-mail convidado.
                      </p>
                    </>
                  ) : null}
                </>
              )}
            </div>
          )}
        </div>
      )}

      {isLoading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground" aria-live="polite">
          <Loader2 className="h-4 w-4 animate-spin" /> Carregando equipe...
        </div>
      ) : isError ? (
        <p role="alert" className="text-sm text-destructive">
          Não foi possível carregar a equipe. Tente novamente.
        </p>
      ) : !members || members.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nenhum usuário encontrado.</p>
      ) : (
        <>
          <ul className="space-y-2.5 sm:hidden">
            {members.map((m) => {
              const isSelf = m.user_id === user?.id;
              return (
                <li key={m.user_id} className="min-w-0 rounded-2xl border border-border p-3.5">
                  <p className="break-all text-sm font-medium leading-snug">
                    {m.email}
                    {isSelf && <span className="ml-2 text-xs text-muted-foreground">(você)</span>}
                  </p>
                  <div className="mt-2.5 flex min-w-0 flex-wrap items-center gap-2">
                    <span
                      className={`ui-badge shrink-0 text-xs ${
                        m.mfa_enabled ? "text-[var(--success)]" : "text-[var(--warning)]"
                      }`}
                    >
                      2FA {m.mfa_enabled ? "ativo" : "inativo"}
                    </span>
                  </div>
                  <div className="mt-2.5 min-w-0">
                    <span className="mb-1 block text-xs font-semibold text-muted-foreground">
                      Papel
                    </span>
                    <SheetSelect
                      title="Papel"
                      ariaLabel={`Papel de ${m.email}`}
                      value={ROLES.includes(m.role as (typeof ROLES)[number]) ? m.role : "user"}
                      disabled={isSelf || changeRole.isPending}
                      onChange={(v) => changeRole.mutate({ userId: m.user_id, role: v })}
                      options={ROLES.map((r) => ({ value: r, label: ROLE_LABEL[r] ?? r }))}
                      className="w-full"
                    />
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="hidden overflow-x-auto scrollbar-slim sm:block">
            <table className="w-full min-w-[520px] text-sm">
              <thead className="bg-muted/50 text-left">
                <tr>
                  <th scope="col" className="px-3 py-2 font-semibold">
                    Usuário
                  </th>
                  <th scope="col" className="px-3 py-2 font-semibold">
                    2FA
                  </th>
                  <th scope="col" className="px-3 py-2 font-semibold">
                    Papel
                  </th>
                </tr>
              </thead>
              <tbody>
                {members.map((m) => {
                  const isSelf = m.user_id === user?.id;
                  return (
                    <tr key={m.user_id} className="border-b border-border/60 last:border-0">
                      <td className="px-3 py-3">
                        <span className="font-medium">{m.email}</span>
                        {isSelf && (
                          <span className="ml-2 text-xs text-muted-foreground">(você)</span>
                        )}
                      </td>
                      <td className="px-3 py-3">
                        <span
                          className={`ui-badge text-xs ${
                            m.mfa_enabled ? "text-[var(--success)]" : "text-[var(--warning)]"
                          }`}
                        >
                          {m.mfa_enabled ? "Ativo" : "Inativo"}
                        </span>
                      </td>
                      <td className="px-3 py-3">
                        <SheetSelect
                          title="Papel"
                          ariaLabel={`Papel de ${m.email}`}
                          value={ROLES.includes(m.role as (typeof ROLES)[number]) ? m.role : "user"}
                          disabled={isSelf || changeRole.isPending}
                          onChange={(v) => changeRole.mutate({ userId: m.user_id, role: v })}
                          options={ROLES.map((r) => ({ value: r, label: ROLE_LABEL[r] ?? r }))}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
