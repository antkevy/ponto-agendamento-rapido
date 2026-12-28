import { privatePageMetadata } from "@/lib/page-metadata";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ChevronRight, Plus, Search, User, Users, X } from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/app-shell";
import { OnboardingCard } from "@/components/onboarding-card";
import { EmptyState } from "@/components/empty-state";
import { useMyProfessional } from "@/hooks/use-my-professional";
import { supabase } from "@/integrations/supabase/client";
import { db } from "@/lib/db-tables";
import { displayPhoneBR, formatPhoneBR, isValidPhoneBR, normalizeBRNumber } from "@/lib/phone";
import { formatBRL, zonedMonthBounds, zonedTodayKey } from "@/lib/booking";

/*
 * Clientes (referência mobile + desktop): quem já agendou com o negócio
 * (tabela clientes, a mesma que a Agenda usa) mais o cadastro manual
 * real pelo botão "Novo cliente" — insert direto em clientes com nome
 * e telefone (obrigatórios na tabela; telefone único por negócio).
 * Visitas reais = agendamentos concluídos casados pelo telefone.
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

/*
 * Avatar: mobile sempre rosa claro com iniciais vinho (referência);
 * desktop grande e colorido variado (vinho, pêssego, verde, azul,
 * lilás, amarelo suave), com variante escura neutra no dark.
 * A cor é determinística pelo nome+telefone, nunca aleatória a cada render.
 */
const AVATAR_COLORS = [
  "bg-secondary text-medal lg:bg-medal lg:text-medal-foreground",
  "bg-secondary text-medal lg:bg-[#f6c9a8] lg:text-[#7a3b12] dark:lg:bg-[#4a3220] dark:lg:text-[#f6c9a8]",
  "bg-secondary text-medal lg:bg-[#b7d8b0] lg:text-[#2f5d2a] dark:lg:bg-[#2c4030] dark:lg:text-[#b7d8b0]",
  "bg-secondary text-medal lg:bg-[#b9cbe0] lg:text-[#2c4a6b] dark:lg:bg-[#2b3644] dark:lg:text-[#b9cbe0]",
  "bg-secondary text-medal lg:bg-[#ddd0ec] lg:text-[#51356e] dark:lg:bg-[#38304a] dark:lg:text-[#ddd0ec]",
  "bg-secondary text-medal lg:bg-[#f2dfae] lg:text-[#6e5510] dark:lg:bg-[#453b20] dark:lg:text-[#f2dfae]",
];

function avatarColor(cliente: Cliente): string {
  const seed = `${cliente.name}|${cliente.phone ?? ""}`;
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}

/** "último há 9 dias" / "último ontem" / "último hoje" (referência). */
function lastVisitLabel(lastAt: number, capitalize = false): string {
  const days = Math.floor((Date.now() - lastAt) / 86400000);
  const label = days <= 0 ? "último hoje" : days === 1 ? "último ontem" : `último há ${days} dias`;
  return capitalize ? label.charAt(0).toUpperCase() + label.slice(1) : label;
}

function Page() {
  const { data: pro, isLoading } = useMyProfessional();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [formName, setFormName] = useState("");
  const [formPhone, setFormPhone] = useState("");
  const [formEmail, setFormEmail] = useState("");
  const [formError, setFormError] = useState("");
  const [selected, setSelected] = useState<Cliente | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  // Abrir pelo CTA do rodapé (mobile) ou do topo (desktop) leva o
  // formulário para a tela; ele mora logo abaixo da busca.
  useEffect(() => {
    if (formOpen) formRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [formOpen]);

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

  const { data: history, isPending: historyPending } = useQuery({
    queryKey: ["cliente-historico", pro?.id, selected?.id],
    enabled: !!pro?.id && !!selected,
    queryFn: async () => {
      const { data, error } = await supabase
        .from(db.agendamentos)
        .select(
          "id, starts_at, client_phone, service_snapshot_name, service_snapshot_price_cents, status",
        )
        .eq("professional_id", pro!.id)
        .order("starts_at", { ascending: false })
        .limit(1000);
      if (error) throw error;
      const key = phoneKey(selected!.phone);
      return (data ?? []).filter((r: { client_phone: string | null }) =>
        key ? phoneKey(r.client_phone) === key : false,
      ) as {
        id: string;
        starts_at: string;
        service_snapshot_name: string;
        service_snapshot_price_cents: number;
        status: string;
      }[];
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

  // Cadastro manual real: insert em clientes (nome + telefone dígitos
  // 10/11, como o booking grava; e-mail opcional). Telefone repetido
  // bate no UNIQUE (professional_id, phone) e vira aviso, sem duplicar.
  const createCliente = useMutation({
    mutationFn: async () => {
      const name = formName.trim();
      const phone = normalizeBRNumber(formPhone);
      const email = formEmail.trim();
      if (!name) throw new Error("Informe o nome do cliente.");
      if (!isValidPhoneBR(phone)) {
        throw new Error("Informe um telefone válido com DDD, ex.: (11) 98765-4321.");
      }
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw new Error("Esse e-mail não parece válido. Confira ou deixe em branco.");
      }
      if ((data ?? []).some((c) => phoneKey(c.phone) === phone)) {
        throw new Error("Já existe um cliente com esse telefone na lista.");
      }
      const { error } = await supabase.from(db.clientes).insert({
        professional_id: pro!.id,
        name,
        phone,
        email: email || null,
      });
      if (error) {
        if (error.code === "23505") {
          throw new Error("Já existe um cliente com esse telefone na lista.");
        }
        throw new Error(`Não foi possível cadastrar. ${error.message}`);
      }
    },
    onSuccess: () => {
      setFormOpen(false);
      setFormName("");
      setFormPhone("");
      setFormEmail("");
      setFormError("");
      toast.success("Cliente cadastrado.");
      void queryClient.invalidateQueries({ queryKey: ["clientes", pro?.id] });
    },
    onError: (error) => setFormError(error.message),
  });

  const novoClienteButton = (className: string) => (
    <button
      type="button"
      onClick={() => {
        setFormError("");
        setFormOpen((open) => !open);
      }}
      aria-expanded={formOpen}
      className={className}
    >
      <Plus className="h-4 w-4 shrink-0" /> Novo cliente
    </button>
  );

  return (
    <AppShell
      title="Clientes"
      actions={
        pro
          ? novoClienteButton(
              "hidden min-h-[48px] items-center justify-center gap-2 panel-btn bg-medal px-5 font-semibold text-medal-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:inline-flex",
            )
          : undefined
      }
    >
      {isLoading ? (
        <div className="space-y-3" role="status" aria-label="Carregando clientes">
          <div className="skeleton h-[52px] w-full !rounded-2xl" />
          <div className="skeleton h-20 !rounded-[18px]" />
          <div className="skeleton h-20 !rounded-[18px]" />
        </div>
      ) : !pro ? (
        <OnboardingCard />
      ) : (
        <div className="min-w-0 pb-[calc(6.5rem+env(safe-area-inset-bottom))] lg:pb-0">
          {/* Desktop: subtítulo da referência. Mobile não tem subtítulo:
              título grande, busca e chip rosa, nessa ordem. */}
          {data && (
            <p className="-mt-4 mb-5 hidden text-[15px] text-muted-foreground lg:-mt-6 lg:block">
              {data.length} {data.length === 1 ? "cliente cadastrado" : "clientes cadastrados"} •{" "}
              {newThisMonth} {newThisMonth === 1 ? "novo" : "novos"} este mês
            </p>
          )}

          {/* Novo cliente no topo e sticky no mobile (nunca no fim da
              lista, atrás da nav); desktop: topo à direita do título. */}
          {novoClienteButton(
            "sticky top-[76px] z-20 lg:top-2 mb-3 flex min-h-[56px] w-full items-center justify-center gap-2 panel-btn bg-medal px-5 text-base font-semibold text-medal-foreground shadow-[var(--shadow-card)] transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:hidden",
          )}
          <label className="relative block w-full">
            <span className="sr-only">Buscar cliente</span>
            <Search
              aria-hidden
              className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground"
            />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar cliente"
              className="h-[52px] w-full rounded-2xl border border-border bg-card pl-12 pr-4 text-base shadow-[var(--shadow-card)] outline-none transition-colors placeholder:text-muted-foreground focus:border-medal focus:ring-2 focus:ring-ring/40 sm:text-sm"
            />
          </label>

          {/* Chip rosa só no mobile (desktop mostra a contagem no subtítulo). */}
          {data && !isError && (
            <p className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-secondary px-3.5 py-2 text-sm font-semibold text-medal lg:hidden">
              <Users aria-hidden className="h-4 w-4 shrink-0" />
              {filtered.length} {filtered.length === 1 ? "cliente" : "clientes"}
              {search ? ` de ${data.length} no total` : ""}
            </p>
          )}

          {formOpen && (
            <form
              ref={formRef}
              className="mt-4 min-w-0 rounded-[18px] border border-border bg-card p-4 shadow-[var(--shadow-card)] sm:p-5 lg:max-w-3xl"
              onSubmit={(e) => {
                e.preventDefault();
                setFormError("");
                createCliente.mutate();
              }}
            >
              <div className="flex min-w-0 items-center justify-between gap-3">
                <h2 className="text-base font-bold tracking-tight">Novo cliente</h2>
                <button
                  type="button"
                  aria-label="Fechar cadastro de cliente"
                  onClick={() => setFormOpen(false)}
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-full transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="mt-3 grid min-w-0 gap-3 sm:grid-cols-2">
                <label className="block min-w-0">
                  <span className="text-sm font-semibold">Nome</span>
                  <input
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder="Nome do cliente"
                    autoComplete="name"
                    className="mt-1.5 h-[52px] w-full rounded-2xl border border-border bg-background px-4 text-base outline-none transition-colors placeholder:text-muted-foreground focus:border-medal focus:ring-2 focus:ring-ring/40 sm:text-sm"
                  />
                </label>
                <label className="block min-w-0">
                  <span className="text-sm font-semibold">Telefone (com DDD)</span>
                  <input
                    value={formPhone}
                    onChange={(e) => setFormPhone(formatPhoneBR(e.target.value))}
                    placeholder="(11) 98765-4321"
                    inputMode="tel"
                    autoComplete="tel"
                    className="mt-1.5 h-[52px] w-full rounded-2xl border border-border bg-background px-4 text-base outline-none transition-colors placeholder:text-muted-foreground focus:border-medal focus:ring-2 focus:ring-ring/40 sm:text-sm"
                  />
                </label>
                <label className="block min-w-0 sm:col-span-2">
                  <span className="text-sm font-semibold">E-mail (opcional)</span>
                  <input
                    value={formEmail}
                    onChange={(e) => setFormEmail(e.target.value)}
                    placeholder="cliente@email.com"
                    inputMode="email"
                    autoComplete="email"
                    className="mt-1.5 h-[52px] w-full rounded-2xl border border-border bg-background px-4 text-base outline-none transition-colors placeholder:text-muted-foreground focus:border-medal focus:ring-2 focus:ring-ring/40 sm:text-sm"
                  />
                </label>
              </div>
              {formError && (
                <p role="alert" className="mt-3 text-sm font-semibold text-destructive">
                  {formError}
                </p>
              )}
              <button
                type="submit"
                disabled={createCliente.isPending}
                className="mt-4 flex min-h-[52px] w-full items-center justify-center panel-btn bg-medal px-5 font-semibold text-medal-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40 disabled:saturate-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:inline-flex sm:w-auto"
              >
                {createCliente.isPending ? "Cadastrando…" : "Cadastrar cliente"}
              </button>
            </form>
          )}

          {isError ? (
            <EmptyState
              variant="error"
              icon={AlertTriangle}
              title="Não foi possível carregar os clientes"
              description="Os dados não vieram do servidor. Isso não significa que você não tem clientes."
              className="mx-auto mt-4 w-full rounded-[18px] lg:max-w-2xl"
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
                  : "Cadastre pelo botão Novo cliente ou aguarde alguém agendar pela sua página."
              }
              className="mx-auto mt-4 w-full rounded-[18px] lg:max-w-2xl"
            />
          ) : (
            <ul
              className={`mt-3 grid min-w-0 grid-cols-1 items-start gap-3 lg:mt-5 ${
                filtered.length === 1 ? "lg:max-w-[720px]" : "lg:grid-cols-2"
              }`}
            >
              {filtered.map((c) => {
                const visit = visits?.get(phoneKey(c.phone));
                const nova = isNewThisMonth(c);
                // Fiel = mais de 5 atendimentos concluídos reais (a
                // referência mostra o selo com 12 visitas, não com 5).
                const fiel = (visit?.count ?? 0) > 5;
                const since = c.created_at
                  ? new Date(c.created_at).toLocaleDateString("pt-BR", {
                      month: "short",
                      year: "numeric",
                      timeZone: pro?.timezone ?? undefined,
                    })
                  : null;
                return (
                  <li key={c.id}>
                    <button
                      type="button"
                      onClick={() => setSelected(c)}
                      className="flex w-full min-w-0 items-center gap-3.5 rounded-[18px] border border-border bg-card p-4 text-left shadow-[var(--shadow-card)] transition hover:border-medal/50 lg:gap-5 lg:p-5"
                    >
                      <span
                        aria-hidden
                        className={`grid h-[52px] w-[52px] shrink-0 place-items-center rounded-full text-base font-bold lg:h-16 lg:w-16 lg:text-xl ${avatarColor(c)}`}
                      >
                        {initials(c.name)}
                      </span>

                      {/* Mobile: nome + veio N vezes • último há N dias, ou a
                        pill verde de nova cliente; chevron à direita. */}
                      <div className="min-w-0 flex-1 lg:hidden">
                        <p
                          className="line-clamp-2 break-words font-semibold leading-tight"
                          title={c.name}
                        >
                          {c.name}
                        </p>
                        {visit ? (
                          <p className="mt-1 break-words text-sm leading-snug text-muted-foreground">
                            veio {visit.count} {visit.count === 1 ? "vez" : "vezes"} •{" "}
                            {lastVisitLabel(visit.lastAt)}
                          </p>
                        ) : nova ? (
                          <p className="mt-1.5">
                            <span className="inline-flex rounded-full bg-success/15 px-2.5 py-0.5 text-xs font-semibold text-success">
                              nova cliente
                            </span>
                          </p>
                        ) : (
                          <p className="mt-1 break-words text-sm leading-snug text-muted-foreground">
                            {c.phone ? displayPhoneBR(c.phone) : c.email || "Sem contato"}
                          </p>
                        )}
                        {/* Paridade de informação com o desktop:
                          contato e total/desde também no mobile. */}
                        <p className="mt-1 break-words text-sm leading-snug text-muted-foreground">
                          {visit
                            ? `${c.phone ? displayPhoneBR(c.phone) : c.email || "Sem contato"} • ${formatBRL(visit.totalCents)} total`
                            : since
                              ? `Ainda sem atendimento • cliente desde ${since}`
                              : "Ainda sem atendimento"}
                        </p>
                      </div>
                      <ChevronRight
                        aria-hidden
                        className="h-5 w-5 shrink-0 text-muted-foreground lg:hidden"
                      />

                      {/* Desktop: nome, telefone • pill de visitas, último/total
                        e pill Cliente fiel/Nova à direita. */}
                      <div className="hidden min-w-0 flex-1 lg:block">
                        <p className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
                          <span
                            className="line-clamp-2 min-w-0 break-words text-lg font-bold leading-tight"
                            title={c.name}
                          >
                            {c.name}
                          </span>
                          {(nova || fiel) && (
                            <span
                              className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold ${
                                nova ? "bg-success/15 text-success" : "bg-secondary text-medal"
                              }`}
                            >
                              {nova ? "Nova" : "Cliente fiel"}
                            </span>
                          )}
                        </p>
                        <p className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
                          <span className="inline-flex min-w-0 items-center gap-1.5">
                            <User aria-hidden className="h-4 w-4 shrink-0" />
                            <span className="break-all tabular-nums">
                              {c.phone ? displayPhoneBR(c.phone) : c.email || "Sem contato"}
                            </span>
                          </span>
                          {visit && (
                            <>
                              <span aria-hidden>•</span>
                              <span className="shrink-0 rounded-full bg-secondary px-2.5 py-0.5 text-xs font-semibold text-medal">
                                {visit.count} {visit.count === 1 ? "visita" : "visitas"}
                              </span>
                            </>
                          )}
                        </p>
                        <p className="mt-1.5 break-words text-sm leading-snug text-muted-foreground">
                          {visit
                            ? `${lastVisitLabel(visit.lastAt, true)} • ${formatBRL(visit.totalCents)} total`
                            : since
                              ? `Ainda sem atendimento • cliente desde ${since}`
                              : "Ainda sem atendimento"}
                        </p>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {selected && (
        <div
          className="fixed inset-0 z-[60] flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Detalhe de ${selected.name}`}
          onClick={() => setSelected(null)}
        >
          <div
            className="max-h-[88dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-card p-5 text-foreground shadow-2xl sm:rounded-3xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="break-words text-xl font-bold">{selected.name}</h2>
                <p className="mt-1 break-all text-sm text-muted-foreground">
                  {selected.phone
                    ? displayPhoneBR(selected.phone)
                    : selected.email || "Sem contato"}
                </p>
                {selected.email && selected.phone && (
                  <p className="break-all text-sm text-muted-foreground">{selected.email}</p>
                )}
              </div>
              <button
                type="button"
                aria-label="Fechar"
                onClick={() => setSelected(null)}
                className="grid h-11 w-11 shrink-0 place-items-center rounded-full hover:bg-muted"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {(() => {
              const v = visits?.get(phoneKey(selected.phone));
              return v ? (
                <p className="mt-3 text-sm font-semibold">
                  {v.count} {v.count === 1 ? "visita" : "visitas"} • {formatBRL(v.totalCents)} total
                  • {lastVisitLabel(v.lastAt)}
                </p>
              ) : (
                <p className="mt-3 text-sm text-muted-foreground">
                  Ainda sem atendimento concluído
                </p>
              );
            })()}
            <h3 className="mt-5 font-bold">Histórico</h3>
            {historyPending ? (
              <p className="mt-2 text-sm text-muted-foreground">Carregando…</p>
            ) : !history?.length ? (
              <p className="mt-2 text-sm text-muted-foreground">Nenhum agendamento encontrado.</p>
            ) : (
              <ul className="mt-2 divide-y divide-border">
                {history.map((h) => (
                  <li key={h.id} className="flex items-center justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <p className="break-words font-semibold">{h.service_snapshot_name}</p>
                      <p className="text-sm text-muted-foreground">
                        {new Date(h.starts_at).toLocaleString("pt-BR", {
                          dateStyle: "short",
                          timeStyle: "short",
                          timeZone: pro?.timezone ?? undefined,
                        })}{" "}
                        • {h.status}
                      </p>
                    </div>
                    <span className="shrink-0 font-semibold">
                      {formatBRL(h.service_snapshot_price_cents ?? 0)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </AppShell>
  );
}
