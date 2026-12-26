import { privatePageMetadata } from "@/lib/page-metadata";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { AlertTriangle, Calendar, Search, Users } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { OnboardingCard } from "@/components/onboarding-card";
import { EmptyState } from "@/components/empty-state";
import { useMyProfessional } from "@/hooks/use-my-professional";
import { supabase } from "@/integrations/supabase/client";
import { db } from "@/lib/db-tables";
import { displayPhoneBR } from "@/lib/phone";

/*
 * Clientes: quem já agendou com o negócio (tabela clientes, a mesma
 * que a Agenda usa). Antes esta rota só redirecionava para a Agenda;
 * agora é a tela simples do painel — busca por nome/telefone/e-mail
 * e atalho para a agenda. Nenhuma rota antiga quebra.
 */
export const Route = createFileRoute("/app/clientes")({
  head: () =>
    privatePageMetadata("Clientes — Zodyn", "Veja os clientes do seu estabelecimento na Zodyn."),
  component: Page,
});

type Cliente = { id: string; name: string; phone: string | null; email: string | null };

function Page() {
  const { data: pro, isLoading } = useMyProfessional();
  const [search, setSearch] = useState("");

  const { data, isPending, isError, refetch } = useQuery({
    queryKey: ["clientes", pro?.id],
    enabled: !!pro?.id,
    staleTime: 60_000,
    queryFn: async (): Promise<Cliente[]> => {
      const { data, error } = await supabase
        .from(db.clientes)
        .select("id, name, phone, email")
        .eq("professional_id", pro!.id)
        .order("name");
      if (error) throw error;
      return (data ?? []) as Cliente[];
    },
  });

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    const rows = data ?? [];
    if (!term) return rows;
    return rows.filter((c) =>
      [c.name, c.phone ?? "", c.email ?? ""].some((v) => v.toLowerCase().includes(term)),
    );
  }, [data, search]);

  return (
    <AppShell title="Clientes" description="Quem já agendou com você.">
      {isLoading ? (
        <div className="space-y-3" role="status" aria-label="Carregando clientes">
          <div className="skeleton h-[52px] w-full !rounded-full sm:max-w-md" />
          <div className="skeleton h-20 !rounded-3xl" />
          <div className="skeleton h-20 !rounded-3xl" />
        </div>
      ) : !pro ? (
        <OnboardingCard />
      ) : (
        <>
          <label className="relative block w-full sm:max-w-md">
            <span className="sr-only">Buscar cliente</span>
            <Search
              aria-hidden
              className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por nome, telefone ou e-mail"
              className="min-h-[52px] w-full rounded-full border border-border bg-card pl-11 pr-4 text-sm shadow-[var(--shadow-card)] outline-none transition-colors placeholder:text-muted-foreground focus:border-medal focus:ring-2 focus:ring-ring/40"
            />
          </label>

          {isError ? (
            <EmptyState
              variant="error"
              icon={AlertTriangle}
              title="Não foi possível carregar os clientes"
              description="Os dados não vieram do servidor. Isso não significa que você não tem clientes."
              className="mt-4 rounded-3xl"
              action={
                <button
                  type="button"
                  onClick={() => void refetch()}
                  className="min-h-[44px] rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90"
                >
                  Tentar novamente
                </button>
              }
            />
          ) : isPending ? (
            <div className="mt-4 space-y-3" role="status" aria-label="Carregando clientes">
              <div className="skeleton h-20 !rounded-3xl" />
              <div className="skeleton h-20 !rounded-3xl" />
            </div>
          ) : filtered.length === 0 ? (
            <EmptyState
              icon={Users}
              title={search ? "Nenhum cliente com essa busca" : "Nenhum cliente ainda"}
              description={
                search
                  ? "Tente outro nome, telefone ou e-mail."
                  : "Quando alguém agendar pela sua página, o cliente aparece aqui."
              }
              className="mt-4 rounded-3xl"
            />
          ) : (
            <>
              <p className="mt-4 text-sm text-muted-foreground">{filtered.length} cliente(s)</p>
              <ul className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {filtered.map((c) => (
                  <li
                    key={c.id}
                    className="flex min-w-0 items-center gap-3 rounded-3xl border border-border bg-card p-4 shadow-[var(--shadow-card)]"
                  >
                    <span
                      aria-hidden
                      className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-medal/10 text-sm font-bold text-medal"
                    >
                      {c.name.trim().slice(0, 2).toUpperCase() || "?"}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold leading-tight">{c.name}</p>
                      <p className="truncate text-sm text-muted-foreground">
                        {c.phone ? displayPhoneBR(c.phone) : c.email || "Sem contato"}
                      </p>
                      {c.phone && c.email && (
                        <p className="truncate text-xs text-muted-foreground">{c.email}</p>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
              <Link
                to="/app/agendamentos"
                className="mt-5 inline-flex min-h-[48px] items-center gap-2 rounded-full bg-medal px-5 font-semibold text-medal-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Calendar className="h-4 w-4" /> Ver agenda
              </Link>
            </>
          )}
        </>
      )}
    </AppShell>
  );
}
