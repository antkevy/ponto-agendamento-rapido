import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { QRCodeSVG } from "qrcode.react";
import { ShieldCheck, ShieldOff, KeyRound, UserCog, Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { useUserRole, ROLE_LABEL } from "@/hooks/use-user-role";
import { TeamRoles } from "@/components/team-roles";
import { HelpLabel } from "@/components/help-tip";
import {
  isStrongPassword,
  passwordScore,
  passwordStrengthLabel,
  passwordStrengthHint,
  daysSincePasswordChange,
} from "@/lib/password";
import { isLeakedPassword, LEAKED_PASSWORD_MESSAGE } from "@/lib/password-breach";

type SecurityRow = {
  role: "admin" | "editor" | "user" | null;
  password_changed_at: string | null;
  mfa_enabled: boolean;
};

export function SecuritySettings() {
  const { user } = useAuth();
  const { role } = useUserRole();
  const qc = useQueryClient();

  const { data: row } = useQuery({
    queryKey: ["user_security", user?.id],
    enabled: Boolean(user),
    queryFn: async (): Promise<SecurityRow | null> => {
      const { data, error } = await supabase
        .from("user_security")
        .select("role, password_changed_at, mfa_enabled")
        .eq("user_id", user!.id)
        .maybeSingle();
      if (error) return null;
      return data as SecurityRow;
    },
  });

  const { data: factors } = useQuery({
    queryKey: ["mfa_factors", user?.id],
    enabled: Boolean(user),
    queryFn: async () => {
      const { data } = await supabase.auth.mfa.listFactors();
      return data?.all ?? [];
    },
  });

  const mfaActive = Boolean(
    factors?.some((f) => f.factor_type === "totp" && f.status === "verified"),
  );

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["mfa_factors"] });
    qc.invalidateQueries({ queryKey: ["user_security"] });
  };

  const [enrolling, setEnrolling] = useState(false);
  const [pending, setPending] = useState<{
    id: string;
    uri: string;
    secret: string;
  } | null>(null);
  const [mfaCode, setMfaCode] = useState("");

  const enable = useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.auth.mfa.enroll({
        factorType: "totp",
      });
      if (error) throw error;
      setPending({ id: data.id, uri: data.totp.uri, secret: data.totp.secret });
    },
    onError: () => toast.error("Não foi possível iniciar a configuração do 2FA."),
  });

  const verifyEnroll = useMutation({
    mutationFn: async () => {
      if (!pending) throw new Error("Sessão de configuração expirada.");
      const { data: challenge, error: chalErr } = await supabase.auth.mfa.challenge({
        factorId: pending.id,
      });
      if (chalErr) throw chalErr;
      const { error } = await supabase.auth.mfa.verify({
        factorId: pending.id,
        challengeId: challenge.id,
        code: mfaCode.trim(),
      });
      if (error) throw error;
      const { error: flagError } = await supabase.rpc("set_mfa_enabled", {
        p_enabled: true,
      });
      if (flagError) throw flagError;
    },
    onSuccess: () => {
      toast.success("Autenticação em dois fatores ativada!");
      setPending(null);
      setMfaCode("");
      refresh();
    },
    onError: () => toast.error("Código inválido. Confira os 6 dígitos do app autenticador."),
  });

  const disable = useMutation({
    mutationFn: async () => {
      const totp = factors?.filter((f) => f.factor_type === "totp") ?? [];
      for (const f of totp) {
        const { error } = await supabase.auth.mfa.unenroll({ factorId: f.id });
        if (error) throw error;
      }
      const { error: flagError } = await supabase.rpc("set_mfa_enabled", {
        p_enabled: false,
      });
      if (flagError) throw flagError;
    },
    onSuccess: () => {
      toast.success("Autenticação em dois fatores desativada.");
      refresh();
    },
    onError: () => toast.error("Não foi possível desativar o 2FA."),
  });

  const [pw, setPw] = useState({ current: "", next: "", confirm: "" });
  const changePassword = useMutation({
    mutationFn: async () => {
      if (pw.next !== pw.confirm) throw new Error("As senhas não coincidem.");
      if (!isStrongPassword(pw.next))
        throw new Error("Senha fraca. Use letras, números e símbolos (mín. 8 caracteres).");
      if (await isLeakedPassword(pw.next)) throw new Error(LEAKED_PASSWORD_MESSAGE);
      const { error: reauth } = await supabase.auth.signInWithPassword({
        email: user!.email ?? "",
        password: pw.current,
      });
      if (reauth) throw new Error("Senha atual incorreta.");
      const { error } = await supabase.auth.updateUser({
        password: pw.next,
        current_password: pw.current,
      });
      if (error) throw error;
      void supabase.rpc("touch_password_change").then(
        () => {},
        () => {},
      );
    },
    onSuccess: () => {
      toast.success("Senha atualizada!");
      setPw({ current: "", next: "", confirm: "" });
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const changedDays = row?.password_changed_at
    ? daysSincePasswordChange(row.password_changed_at)
    : null;
  const nextLabel = pw.next ? passwordStrengthLabel(passwordScore(pw.next)) : null;

  return (
    <div className="space-y-6">
      <div className="card-elevated space-y-5 p-5 sm:p-6">
        <div className="flex min-w-0 items-start gap-3 sm:items-center">
          <span className="ui-icon-bubble grid aspect-square h-10 w-10 flex-none shrink-0 place-items-center rounded-full">
            <UserCog className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="text-lg font-bold tracking-tight">
              <HelpLabel
                label="Seu papel"
                className="text-lg font-bold tracking-tight"
                purpose="define o que você pode ver e editar no painel; administrador gerencia equipe e segurança."
                how="não é preenchido aqui: o papel da equipe é alterado pelo administrador no bloco de papéis abaixo."
              />
            </h3>
            <p className="text-xs text-muted-foreground">
              Controla o que você pode editar dentro do painel.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="ui-badge">{role ? (ROLE_LABEL[role] ?? "Usuário") : "Usuário"}</span>
          {role === "admin" && (
            <span className="text-xs text-muted-foreground">
              Você administra este negócio e pode gerenciar equipe e segurança.
            </span>
          )}
          {role !== "admin" && (
            <span className="text-xs text-muted-foreground">
              Apenas o administrador pode gerenciar equipe e segurança.
            </span>
          )}
        </div>
      </div>

      {role === "admin" && <TeamRoles />}

      <div className="card-elevated space-y-5 p-5 sm:p-6">
        <div className="flex min-w-0 items-start gap-3 sm:items-center">
          <span className="ui-icon-bubble grid aspect-square h-10 w-10 flex-none shrink-0 place-items-center rounded-full">
            <ShieldCheck className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="text-lg font-bold tracking-tight">
              <HelpLabel
                label="Autenticação em dois fatores (2FA)"
                className="text-lg font-bold tracking-tight"
                purpose="pede um código do celular além da senha ao entrar, protegendo sua conta se a senha vazar."
                how="toque em Ativar 2FA, escaneie o QR code com Google Authenticator ou Authy e digite o código de 6 dígitos para confirmar."
              />
            </h3>
            <p className="text-xs text-muted-foreground">
              Código de 6 dígitos de um app autenticador (Google Authenticator, Authy...).
            </p>
          </div>
        </div>

        {mfaActive ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="inline-flex items-center gap-2 text-sm font-medium">
              <span className="h-2.5 w-2.5 rounded-full bg-[var(--success)]" /> Ativado
            </span>
            <button
              type="button"
              onClick={() => disable.mutate()}
              disabled={disable.isPending}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-full px-3 text-sm font-semibold text-[var(--destructive)] transition-colors duration-150 hover:bg-destructive/10 disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-50"
            >
              <ShieldOff className="h-4 w-4" />
              {disable.isPending ? "Desativando..." : "Desativar"}
            </button>
          </div>
        ) : pending ? (
          <div className="space-y-4">
            <div className="flex flex-col items-center gap-3">
              <div className="rounded-2xl border border-border bg-background p-3">
                <QRCodeSVG value={pending.uri} size={176} />
              </div>
              <p className="text-sm text-muted-foreground text-center max-w-sm">
                Escaneie o QR code com seu app autenticador e digite o código de 6 dígitos para
                confirmar.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row gap-3">
              <input
                aria-label="Código de verificação do aplicativo autenticador"
                value={mfaCode}
                onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="000000"
                className="min-h-[44px] w-full rounded-2xl border border-border bg-background px-3 py-2 text-center font-mono text-lg tracking-[0.3em] outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-40"
              />
              <button
                type="button"
                disabled={mfaCode.length !== 6 || verifyEnroll.isPending}
                onClick={() => verifyEnroll.mutate()}
                className="btn-brand inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full px-6 disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-50 sm:w-auto"
              >
                {verifyEnroll.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                Confirmar
              </button>
              <button
                type="button"
                disabled={verifyEnroll.isPending}
                onClick={() => setPending(null)}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full border border-border px-5 text-sm font-semibold transition-colors duration-150 hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-50"
              >
                Cancelar
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => enable.mutate()}
            disabled={enable.isPending}
            className="btn-brand inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full px-6 disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-50 sm:w-auto"
          >
            <ShieldCheck className="h-4 w-4" />
            {enable.isPending ? "Preparando..." : "Ativar 2FA"}
          </button>
        )}
      </div>

      <div className="card-elevated space-y-5 p-5 sm:p-6">
        <div className="flex min-w-0 items-start gap-3 sm:items-center">
          <span className="ui-icon-bubble grid aspect-square h-10 w-10 flex-none shrink-0 place-items-center rounded-full">
            <KeyRound className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="text-lg font-bold tracking-tight">
              <HelpLabel
                label="Trocar senha"
                className="text-lg font-bold tracking-tight"
                purpose="troca a senha de acesso ao painel."
                how="informe a senha atual, crie uma nova com letras, números e símbolos (mín. 8 caracteres), repita igual e toque em Atualizar senha."
              />
            </h3>
            <p className="text-xs text-muted-foreground">
              Use uma senha única e forte. Troque apenas se houver suspeita de comprometimento.
              {changedDays !== null && ` Última troca há ${changedDays} dia(s).`}
            </p>
          </div>
        </div>

        <div className="grid gap-4">
          <div>
            <p className="mb-1.5">
              <HelpLabel
                label="Senha atual"
                purpose="confirma que é você quem está trocando a senha."
                how="digite a senha que você usa hoje para entrar."
              />
            </p>
            <input
              aria-label="Senha atual"
              type="password"
              autoComplete="current-password"
              placeholder="Senha atual"
              value={pw.current}
              onChange={(e) => setPw({ ...pw, current: e.target.value })}
              className="min-h-[44px] w-full min-w-0 rounded-2xl border border-border bg-background px-4 py-2.5 text-base outline-none sm:text-sm transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>
          <div>
            <p className="mb-1.5">
              <HelpLabel
                label="Nova senha"
                purpose="será sua nova senha de acesso ao painel."
                how="use letras, números e símbolos, com pelo menos 8 caracteres, sem repetir senhas de outros sites."
              />
            </p>
            <input
              aria-label="Nova senha"
              type="password"
              autoComplete="new-password"
              placeholder="Nova senha"
              value={pw.next}
              onChange={(e) => setPw({ ...pw, next: e.target.value })}
              className="min-h-[44px] w-full min-w-0 rounded-2xl border border-border bg-background px-4 py-2.5 text-base outline-none sm:text-sm transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>
          <div>
            <p className="mb-1.5">
              <HelpLabel
                label="Confirmar nova senha"
                purpose="evita erro de digitação na nova senha."
                how="digite a nova senha de novo, exatamente igual."
              />
            </p>
            <input
              aria-label="Confirmar nova senha"
              type="password"
              autoComplete="new-password"
              placeholder="Confirmar nova senha"
              value={pw.confirm}
              onChange={(e) => setPw({ ...pw, confirm: e.target.value })}
              className="min-h-[44px] w-full min-w-0 rounded-2xl border border-border bg-background px-4 py-2.5 text-base outline-none sm:text-sm transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>
          {nextLabel && (
            <p
              className={`text-xs font-medium ${
                pw.next && isStrongPassword(pw.next)
                  ? "text-[var(--success)]"
                  : "text-muted-foreground"
              }`}
            >
              Força: {nextLabel}. {!isStrongPassword(pw.next) && passwordStrengthHint(pw.next)}
            </p>
          )}
          <button
            type="button"
            disabled={changePassword.isPending || !pw.current || !pw.next || !pw.confirm}
            onClick={() => changePassword.mutate()}
            className="btn-brand inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full px-6 disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-50 sm:w-auto"
          >
            {changePassword.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            Atualizar senha
          </button>
        </div>
      </div>
    </div>
  );
}
