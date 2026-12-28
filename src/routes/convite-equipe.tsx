import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Loader2, Users } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { acceptTeamInvite } from "@/lib/team-api";

export const Route = createFileRoute("/convite-equipe")({
  validateSearch: (search: Record<string, unknown>): { token?: string } => ({
    token: typeof search.token === "string" ? search.token : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Convite de equipe — Zodyn" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: TeamInviteAccept,
});

const TOKEN_STORAGE_KEY = "zodyn-team-invite-token";

function TeamInviteAccept() {
  const { token: tokenFromUrl } = Route.useSearch();
  const { user, loading } = useAuth();
  const [token, setToken] = useState<string | null>(tokenFromUrl ?? null);
  const [state, setState] = useState<"idle" | "accepting" | "done" | "error">("idle");
  const [message, setMessage] = useState<string | null>(null);

  // Guarda o token para sobreviver ao login/cadastro e voltar aqui.
  useEffect(() => {
    if (tokenFromUrl) {
      sessionStorage.setItem(TOKEN_STORAGE_KEY, tokenFromUrl);
      setToken(tokenFromUrl);
    } else {
      setToken(sessionStorage.getItem(TOKEN_STORAGE_KEY));
    }
  }, [tokenFromUrl]);

  async function accept() {
    if (!token) return;
    setState("accepting");
    setMessage(null);
    try {
      const result = await acceptTeamInvite(token);
      sessionStorage.removeItem(TOKEN_STORAGE_KEY);
      setState("done");
      setMessage(
        result.businessName
          ? `Você entrou para a equipe de ${result.businessName}.`
          : "Você entrou para a equipe.",
      );
    } catch (error) {
      setState("error");
      setMessage(error instanceof Error ? error.message : "Não foi possível aceitar o convite.");
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-4 py-10">
      <section className="card-elevated space-y-4 p-5 sm:p-6">
        <div className="flex items-center gap-3">
          <span className="ui-icon-bubble grid aspect-square h-10 w-10 flex-none place-items-center rounded-xl">
            <Users className="h-5 w-5" />
          </span>
          <h1 className="text-lg font-bold tracking-tight">Convite de equipe</h1>
        </div>

        {!token ? (
          <p className="text-sm text-muted-foreground">
            Link de convite incompleto. Peça um novo link para quem te convidou.
          </p>
        ) : state === "done" ? (
          <>
            <p className="text-sm">{message}</p>
            <Link to="/app" className="btn-brand flex min-h-[48px] items-center justify-center">
              Ir para o painel
            </Link>
          </>
        ) : loading ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Verificando sua conta...
          </p>
        ) : !user ? (
          <>
            <p className="text-sm text-muted-foreground">
              Para aceitar, entre (ou crie sua conta) com o mesmo e-mail que recebeu o convite e
              volte a este link. Nada é liberado antes do seu aceite.
            </p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Link
                to="/entrar"
                className="btn-brand flex min-h-[48px] flex-1 items-center justify-center"
              >
                Entrar
              </Link>
              <Link
                to="/cadastrar"
                className="flex min-h-[48px] flex-1 items-center justify-center rounded-lg border border-border text-sm font-semibold"
              >
                Criar conta
              </Link>
            </div>
          </>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              Você está entrando como <strong className="break-all">{user.email}</strong>. Ao
              aceitar, você passa a acessar a agenda compartilhada do estabelecimento que te
              convidou.
            </p>
            {message ? (
              <p role="alert" className="text-sm text-destructive">
                {message}
              </p>
            ) : null}
            <button
              type="button"
              disabled={state === "accepting"}
              onClick={accept}
              className="btn-brand min-h-[48px] w-full disabled:cursor-not-allowed disabled:opacity-40"
            >
              {state === "accepting" ? "Aceitando..." : "Aceitar convite"}
            </button>
          </>
        )}
      </section>
    </main>
  );
}
