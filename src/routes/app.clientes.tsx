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
import { formatBRL, zonedMonthBounds, zonedTodayKey } from "@/lib/booking";

/*
 * Clientes: quem já agendou com o negócio (tabela clientes, a mesma
 * que a Agenda usa). Busca por nome/telefone/e-mail, visitas reais
 * (agendamentos concluídos, casados pelo telefone) e atalho único
 * para a agenda — não há cadastro manual de cliente, então nenhum
 * botão "novo cliente" é inventado aqui.
 */
export const Route = createFileRoute("/app/clientes")({
  head: () =>
    privatePageMetadata("Clientes — Zodyn", "Veja os clientes do seu estabelecimento na Zodyn."),
  component: Page,
});

type Cliente = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  created_at: string | null;
};

/** Telefone só com dígitos, sem o DDI 55, para casar cliente x agendamento. */
function phoneKey(phone: string | null): string {
  const digits = (phone ?? "").replace(/\D/g, "");
  return digits.length > 11 && digits.startsWith("55") ? digits.slice(2) : digits;
}

/** Iniciais do primeiro e do último nome (ex.: "Rafael Santos" -> "RS"). */
function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  const first = parts[0].charAt(0);
  const last = parts.length > 1 ? parts[parts.length - 1].charAt(0) : "";
  return `${first}${last}`.toUpperCase();
}

function lastVisitLabel(lastAt: number): string {
  const days = Math.floor((Date.now() - lastAt) / 86400000);
  if (days <= 0) return "última vez hoje";
  if (days === 1) return "última vez ontem";
  return `última vez há ${days} dias`;
}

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
        .select("id, name, phone, email, created_at")
        .eq("professional_id", pro!.id)
        .order("name");
      if (error) throw error;
      return (data ?? []) as Cliente[];
    },
  });

  // Visitas = agendamentos concluídos por telefone. Se a consulta
  // falhar ou bater no teto, a lista segue sem o número (nunca um
  // total parcial disfarçado de exato).
  const { data: visits } = useQuery({
    queryKey: ["clientes-visitas", pro?.id],
    enabled: !!pro?.id,
    staleTime: 60_000,
    queryFn: async (): Promise<Map<
      string,
      { count: number; lastAt: number; totalCents: number }
    > | null> => {
      const LIMIT = 5000;
      const { data, error } = await supabase
        .from(db.agendamentos)
        .select("client_phone, starts_at, service_snapshot_price_cents")
        .eq("professional_id", pro!.id)
        .eq("status", "completed")
        .order("starts_at", { ascending: false })
        .limit(LIMIT);
      if (error || !data || data.length >= LIMIT) return null;
      const byPhone = new Map<string, { count: number; lastAt: number; totalCents: number }>();
      for (const row of data as {
        client_phone: string | null;
        starts_at: string;
        service_snapshot_price_cents: number;
      }[]) {
        const key = phoneKey(row.client_phone);
        if (!key) continue;
        const at = new Date(row.starts_at).getTime();
        const current = byPhone.get(key);
        if (current) {
          current.count += 1;
          current.totalCents += row.service_snapshot_price_cents ?? 0;
          if (at > current.lastAt) current.lastAt = at;
        } else {
          byPhone.set(key, {
            count: 1,
            lastAt: at,
            totalCents: row.service_snapshot_price_cents ?? 0,
          });
        }
      }
      return byPhone;
    },
  });

  // Novos este mês e selo "Nova": created_at dentro do mês civil atual
  // no fuso do profissional (nunca data inventada; sem created_at, sem selo).
  const monthBounds = useMemo(() => {
    const [year, month] = zonedTodayKey(pro?.timezone ?? null)
      .split("-")
      .map(Number);
    return zonedMonthBounds(year, month, pro?.timezone ?? null);
  }, [pro?.timezone]);
  const isNewThisMonth = (c: Cliente) => {
    if (!c.created_at) return false;
    const at = new Date(c.created_at).getTime();
    return at >= monthBounds.start.getTime() && at < monthBounds.end.getTime();
  };
  const newThisMonth = (data ?? []).filter(isNewThisMonth).length;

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
          <div className="skeleton h-[52px] w-full !rounded-full sm:max-w-xl" />
          <div className="skeleton h-20 !rounded-[18px]" />
          <div className="skeleton h-20 !rounded-[18px]" />
        </div>
      ) : !pro ? (
        <OnboardingCard />
      ) : (
        <div className="min-w-0 pb-4">
          <label className="relative block w-full sm:max-w-xl">
            <span className="sr-only">Buscar cliente</span>
            <Search
              aria-hidden
              className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar cliente"
              className="h-[48px] w-full rounded-full border border-border bg-card pl-11 pr-4 text-base shadow-[var(--shadow-card)] outline-none transition-colors placeholder:text-muted-foreground focus:border-medal focus:ring-2 focus:ring-ring/40 sm:h-[44px] sm:text-sm"
            />
          </label>

          {isError ? (
            <EmptyState
              variant="error"
              icon={AlertTriangle}
              title="Não foi possível carregar os clientes"
              description="Os dados não vieram do servidor. Isso não significa que você não tem clientes."
              className="mt-4 rounded-[18px]"
              action={
                <button
                  type="button"
                  onClick={() => void refetch()}
                  className="min-h-[44px] panel-btn bg-medal px-4 text-sm font-semibold text-medal-foreground transition-opacity hover:opacity-90"
                >
                  Tentar novamente
                </button>
              }
            />
          ) : isPending ? (
            <div className="mt-4 space-y-3" role="status" aria-label="Carregando clientes">
              <div className="skeleton h-20 !rounded-[18px]" />
              <div className="skeleton h-20 !rounded-[18px]" />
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
              className="mt-4 rounded-[18px]"
            />
          ) : (
            <>
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <p className="inline-flex items-center gap-1.5 rounded-full bg-secondary px-3 py-1.5 text-sm font-semibold text-medal">
                  <Users aria-hidden className="h-4 w-4 shrink-0" />
                  {filtered.length} {filtered.length === 1 ? "cliente" : "clientes"}
                  {search && data ? ` de ${data.length} no total` : ""}
                </p>
                <p className="inline-flex items-center rounded-full bg-success/10 px-3 py-1.5 text-sm font-semibold text-success">
                  {newThisMonth} {newThisMonth === 1 ? "novo" : "novos"} este mês
                </p>
              </div>
              <ul className="mt-3 grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-2">
                {filtered.map((c) => {
                  const visit = visits?.get(phoneKey(c.phone));
                  const nova = isNewThisMonth(c);
                  // Fiel = 5+ atendimentos concluídos reais (por telefone).
                  const fiel = (visit?.count ?? 0) >= 5;
                  const since = c.created_at
                    ? new Date(c.created_at).toLocaleDateString("pt-BR", {
                        month: "short",
                        year: "numeric",
                        timeZone: pro?.timezone ?? undefined,
                      })
                    : null;
                  return (
                    <li
                      key={c.id}
                      className="flex min-w-0 items-center gap-3 rounded-[18px] border border-border bg-card p-4 shadow-[var(--shadow-card)]"
                    >
                      <span
                        aria-hidden
                        className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-secondary text-base font-bold text-medal"
                      >
                        {initials(c.name)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="flex min-w-0 flex-wrap items-center gap-1.5 font-semibold leading-tight">
                          <span className="min-w-0 truncate" title={c.name}>
                            {c.name}
                          </span>
                          {nova && (
                            <span className="shrink-0 rounded-full bg-success/10 px-2 py-0.5 text-[11px] font-semibold text-success">
                              Nova
                            </span>
                          )}
                          {fiel && (
                            <span className="shrink-0 rounded-full bg-medal/10 px-2 py-0.5 text-[11px] font-semibold text-medal">
                              Fiel
                            </span>
                          )}
                        </p>
                        <p className="mt-0.5 truncate text-sm text-muted-foreground">
                          {c.phone ? displayPhoneBR(c.phone) : c.email || "Sem contato"}
                        </p>
                        {visit ? (
                          <p className="mt-0.5 truncate text-xs text-muted-foreground">
                            veio {visit.count} {visit.count === 1 ? "vez" : "vezes"} ·{" "}
                            {lastVisitLabel(visit.lastAt)}
                            {since ? ` · cliente desde ${since}` : ""}
                          </p>
                        ) : c.phone && c.email ? (
                          <p className="mt-0.5 truncate text-xs text-muted-foreground">
                            {c.email}
                            {since ? ` · cliente desde ${since}` : ""}
                          </p>
                        ) : since ? (
                          <p className="mt-0.5 truncate text-xs text-muted-foreground">
                            cliente desde {since}
                          </p>
                        ) : null}
                      </div>
                      {visit && (
                        <div className="shrink-0 text-right">
                          <p className="text-sm font-bold tabular-nums">
                            {formatBRL(visit.totalCents)}
                          </p>
                          <p className="text-[11px] text-muted-foreground">total gasto</p>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          )}

          {/* CTA único: sem cadastro manual de cliente, o caminho é a agenda.
              Largura total no mobile; o pb do AppShell livra a barra inferior. */}
          <Link
            to="/app/agendamentos"
            className="mt-5 flex min-h-[52px] w-full items-center justify-center gap-2 panel-btn bg-medal px-5 font-semibold text-medal-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:inline-flex sm:w-auto"
          >
            <Calendar className="h-4 w-4 shrink-0" /> Ver agenda
          </Link>
        </div>
      )}
    </AppShell>
  );
}
