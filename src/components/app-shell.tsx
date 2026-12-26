import { Link, useLocation, useRouter } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { fetchIsPlatformAdmin } from "@/lib/platform-admin-api";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { useTheme } from "@/hooks/use-theme";
import { useIsMobile } from "@/hooks/use-mobile";
import { BrandLogo } from "@/components/brand-logo";
import { useMyProfessional } from "@/hooks/use-my-professional";
import { useSaasStatus } from "@/hooks/use-saas-status";
import { untypedFrom } from "@/lib/untyped-db";
import { useFaturamentoOverview } from "@/hooks/use-faturamento-overview";
import { RevenueMedalTopbarPill } from "@/components/faturamento/overview";
import {
  BarChart3,
  Briefcase,
  Calendar,
  CalendarClock,
  ChevronDown,
  Home,
  LogOut,
  Menu,
  Moon,
  MoreHorizontal,
  Repeat,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Sun,
  Ticket,
  Users,
  Wallet,
  X,
  type LucideIcon,
} from "lucide-react";

type NavLink = { to: string; label: string; icon: LucideIcon; exact?: boolean };

/*
 * Painel simples (conceito aprovado): a navegação principal tem só
 * 6 áreas — Início, Agenda, Catálogo, Clientes, Dinheiro e
 * Configurações. As telas que já existiam (Assinantes, Pedidos,
 * Cupons, Disponibilidade, Equipe e Relatório) continuam com as
 * mesmas rotas, agrupadas em "Mais" para não quebrar nenhum link.
 */
const primaryLinks: NavLink[] = [
  { to: "/app", label: "Início", icon: Home, exact: true },
  { to: "/app/agendamentos", label: "Agenda", icon: Calendar },
  { to: "/app/servicos", label: "Catálogo", icon: Briefcase },
  { to: "/app/clientes", label: "Clientes", icon: Users },
  { to: "/app/faturamento", label: "Dinheiro", icon: Wallet },
  { to: "/app/configuracoes", label: "Configurações", icon: Settings },
];

const moreLinks: NavLink[] = [
  { to: "/app/disponibilidade", label: "Horários", icon: CalendarClock },
  { to: "/app/equipe", label: "Equipe", icon: Users },
  { to: "/app/pedidos", label: "Pedidos", icon: ShoppingBag },
  { to: "/app/assinantes", label: "Assinantes", icon: Repeat },
  { to: "/app/cupons", label: "Cupons", icon: Ticket },
  { to: "/app/relatorio", label: "Relatório", icon: BarChart3 },
];

const platformAdminLink: NavLink = {
  to: "/admin",
  label: "Admin da plataforma",
  icon: ShieldCheck,
};

/*
 * Barra inferior mobile: 4 itens — Início, Agenda, Catálogo e Mais.
 * "Mais" abre o menu com Clientes, Dinheiro, Configurações e as
 * demais telas.
 */
const mobileLinks: NavLink[] = [
  { to: "/app", label: "Início", icon: Home, exact: true },
  { to: "/app/agendamentos", label: "Agenda", icon: Calendar },
  { to: "/app/servicos", label: "Catálogo", icon: Briefcase },
];

const allLinks: NavLink[] = [...primaryLinks, ...moreLinks];

let prefetchedMenuRoutes = false;

const navItemClass =
  "group relative flex min-h-[40px] items-center gap-3 rounded-full px-3.5 py-2 text-sm font-medium text-sidebar-foreground/70 transition-colors duration-150 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring data-[active=true]:bg-sidebar-accent data-[active=true]:font-semibold data-[active=true]:text-sidebar-foreground before:absolute before:left-0 before:top-1/2 before:h-5 before:w-[3px] before:-translate-y-1/2 before:rounded-full before:bg-sidebar-primary before:opacity-0 before:transition-opacity data-[active=true]:before:opacity-100";

export function AppShell({
  children,
  title,
  description,
  actions,
}: {
  children: ReactNode;
  title?: string;
  description?: string;
  actions?: ReactNode;
}) {
  const { user, loading } = useAuth();
  const router = useRouter();
  const { theme, toggle } = useTheme();
  const isMobile = useIsMobile();
  const [open, setOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  // Pill de medalha mobile: recolhida fica ao lado do ícone de tema;
  // expandida volta ao centro da topbar, como estava.
  const [medalExpanded, setMedalExpanded] = useState(false);
  // Link do admin da plataforma só aparece para quem é platform admin;
  // a barreira real é o servidor (/api/platform-admin/* confere de novo).
  const { data: isPlatformAdmin } = useQuery({
    queryKey: ["is-platform-admin", user?.id],
    queryFn: fetchIsPlatformAdmin,
    enabled: !!user,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });

  // Meta/medalha compacta, visível em todas as telas da dashboard: pill
  // na topbar mobile e, no desktop, a mesma pill pequenininha no canto
  // superior direito da linha do título. Mesma queryKey do
  // Painel/Faturamento (cache compartilhado,
  // staleTime de 5 min) e defer para não competir com o primeiro paint:
  // nenhuma busca pesada nova por tela.
  const { data: pro, isLoading: proLoading } = useMyProfessional();
  const { pathname } = useLocation();
  // Admin da plataforma SEM negócio: só usa o Admin da plataforma, então
  // o menu esconde as funções do negócio (pedido do Antony, 2026-12-21).
  // Quem tem negócio (inclusive admin com negócio) vê tudo como antes.
  // Enquanto carrega ou se a checagem falhar, comportamento atual.
  const adminOnly = isPlatformAdmin === true && !proLoading && !pro;
  // Plano da Zodyn: trial/atraso mostram aviso; acesso pausado deixa o
  // painel em leitura (regularização em Configurações > Plano sempre aberta).
  // Admin da plataforma nunca é bloqueado. Erro na checagem = liberado.
  const { data: saas } = useSaasStatus();
  const saasBlocked =
    !!pro && !adminOnly && isPlatformAdmin !== true && saas?.access.allowed === false;
  const saasWarning =
    !!pro &&
    !adminOnly &&
    saas &&
    (saas.access.state === "trial" || saas.access.state === "atraso_carencia");
  const onPlanTab =
    pathname === "/app/configuracoes" &&
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("tab") === "plano";
  const isBusinessRoute = pathname === "/app" || pathname.startsWith("/app/");
  const overviewQuery = useFaturamentoOverview(pro?.id, pro?.timezone ?? null, {
    defer: true,
  });
  // Badge de pedidos novos pagos no menu. Tolerante: sem a migração de
  // pedidos, a consulta falha e o badge simplesmente não aparece.
  const { data: newOrders } = useQuery({
    queryKey: ["pedidos-novos", pro?.id],
    enabled: !!pro?.id && !adminOnly,
    staleTime: 60_000,
    retry: false,
    queryFn: async () => {
      const { data, error } = await untypedFrom<Array<{ id: string }>>("pedidos")
        .select("id")
        .eq("professional_id", pro!.id)
        .eq("status", "novo")
        .eq("payment_status", "paid")
        .limit(99);
      if (error) return 0;
      return data?.length ?? 0;
    },
  });

  useEffect(() => {
    if (!loading && !user) router.navigate({ to: "/entrar" });
  }, [loading, user, router]);

  // Guarda central: admin sem negócio que abrir rota do negócio direto
  // (/app/*) volta para o /admin, sem tela vazia nem onboarding.
  useEffect(() => {
    if (adminOnly && isBusinessRoute) router.navigate({ to: "/admin" });
  }, [adminOnly, isBusinessRoute, router]);

  // Prefetch das abas do menu em idle: preload="intent" no mobile só
  // dispara no toque, tarde demais. Uma vez por sessão, fora do caminho
  // crítico, baixa os chunks das outras abas para a troca ser instantânea.
  useEffect(() => {
    if (!user || prefetchedMenuRoutes || adminOnly) return;
    prefetchedMenuRoutes = true;
    const idle =
      typeof window !== "undefined" && "requestIdleCallback" in window
        ? (cb: () => void) => window.requestIdleCallback(cb, { timeout: 3000 })
        : (cb: () => void) => window.setTimeout(cb, 1500);
    idle(() => {
      for (const l of allLinks) {
        void router.preloadRoute({ to: l.to as never }).catch(() => undefined);
      }
    });
  }, [user, router, adminOnly]);

  // Esc fecha o drawer mobile.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  async function handleSignOut() {
    await supabase.auth.signOut();
    router.navigate({ to: "/entrar" });
  }

  // Com a sessão em cache (use-auth), trocar de aba já chega aqui com
  // user preenchido e loading=false: sem skeleton. O skeleton só aparece
  // na primeira carga ou enquanto redireciona para /entrar sem sessão.
  if (loading || !user || (adminOnly && isBusinessRoute)) {
    return (
      <div className="grid min-h-screen place-items-center bg-background">
        <div className="skeleton h-6 w-40" role="status" aria-label="Carregando" />
      </div>
    );
  }

  // Controle de tema como era antes do upgrade: botão 44px, ícone sol/lua
  // de 20px em cor cheia, no topo da sidebar (desktop) e da barra mobile.
  // A escolha é gravada (localStorage) e vence o tema do sistema nas
  // próximas cargas; o ícone mostra o destino do toque e o rótulo diz o
  // tema atual, para ficar óbvio em qual tema a dashboard está.
  const themeButton = (
    <button
      type="button"
      onClick={toggle}
      aria-label={
        theme === "dark"
          ? "Tema escuro. Mudar para o tema claro"
          : "Tema claro. Mudar para o tema escuro"
      }
      title={theme === "dark" ? "Mudar para o tema claro" : "Mudar para o tema escuro"}
      className="grid min-h-[44px] min-w-[44px] place-items-center rounded-md p-2 text-foreground transition-colors duration-150 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {theme === "dark" ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
    </button>
  );

  const renderLink = (l: NavLink) => (
    <Link
      key={l.to}
      to={l.to as string}
      preload="intent"
      onClick={() => setOpen(false)}
      activeOptions={{ exact: l.exact }}
      activeProps={{ "data-active": "true" } as never}
      className={navItemClass}
    >
      <l.icon className="h-[18px] w-[18px] shrink-0" strokeWidth={2} />
      {l.label}
      {l.to === "/app/pedidos" && (newOrders ?? 0) > 0 && (
        <span className="ml-auto inline-flex min-h-[22px] min-w-[22px] items-center justify-center rounded-full bg-foreground px-1.5 text-[11px] font-bold tabular-nums text-background">
          {newOrders}
        </span>
      )}
    </Link>
  );

  return (
    <div className="min-h-screen overflow-x-clip bg-background">
      {/* Mobile top bar: logo, meta/medalha compacta no espaço central e
          tema/menu à direita. No desktop a mesma pill fica no canto
          superior direito da linha do título (abaixo), então aqui o
          header inteiro é lg:hidden e não há pill duplicada visível. */}
      <header className="sticky top-0 z-40 flex h-14 items-center gap-1.5 border-b border-border bg-background/95 px-3 backdrop-blur lg:hidden">
        <BrandLogo to={adminOnly ? "/admin" : "/app"} size="sm" className="shrink-0" />
        <div
          className={`flex min-w-0 flex-1 items-center ${medalExpanded ? "justify-center" : "justify-end"}`}
        >
          {pro && !overviewQuery.isError ? (
            <RevenueMedalTopbarPill
              totalCents={overviewQuery.data?.total}
              loading={!overviewQuery.data && !overviewQuery.isError}
              expandable
              onExpandedChange={setMedalExpanded}
            />
          ) : proLoading ? (
            // Reserva o espaço enquanto o estabelecimento carrega, para a
            // topbar não pular quando a pill entrar.
            <div aria-hidden className="skeleton h-11 w-11 shrink rounded-full" />
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {themeButton}
          <button
            type="button"
            onClick={() => setOpen(!open)}
            aria-label={open ? "Fechar menu" : "Abrir menu"}
            aria-expanded={open}
            aria-controls="sidebar-mobile"
            className="grid min-h-[40px] min-w-[40px] place-items-center rounded-lg text-foreground transition-colors duration-150 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </header>

      <div className="flex">
        {/* Backdrop mobile: fecha o menu ao tocar fora */}
        {open && (
          <div
            onClick={() => setOpen(false)}
            aria-hidden="true"
            className="fixed inset-0 z-20 animate-in bg-black/40 duration-200 fade-in-0 lg:hidden"
          />
        )}

        {/* Sidebar */}
        <aside
          id="sidebar-mobile"
          inert={isMobile && !open}
          className={`fixed inset-x-0 bottom-0 top-14 z-30 flex w-64 max-w-[85vw] flex-col overflow-y-auto border-r border-sidebar-border bg-sidebar text-sidebar-foreground shadow-xl transition-transform duration-200 ease-out lg:sticky lg:inset-auto lg:top-0 lg:h-screen lg:w-60 lg:translate-x-0 lg:shadow-none ${open ? "translate-x-0" : "pointer-events-none -translate-x-full lg:pointer-events-auto"}`}
        >
          <div className="hidden h-20 items-center justify-between border-b border-sidebar-border px-6 lg:flex">
            <BrandLogo to={adminOnly ? "/admin" : "/app"} />
            {themeButton}
          </div>

          <nav aria-label="Menu do painel" className="flex-1 px-3 py-4">
            {adminOnly ? (
              <div className="mb-5">
                <p className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-sidebar-foreground/45">
                  Plataforma
                </p>
                <div className="space-y-0.5">{renderLink(platformAdminLink)}</div>
              </div>
            ) : (
              <>
                <div className="space-y-0.5">{primaryLinks.map(renderLink)}</div>
                <button
                  type="button"
                  onClick={() => setMoreOpen(!moreOpen)}
                  aria-expanded={moreOpen}
                  className="mt-1 flex min-h-[40px] w-full items-center gap-3 rounded-full px-3.5 py-2 text-sm font-medium text-sidebar-foreground/70 transition-colors duration-150 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
                >
                  <MoreHorizontal className="h-[18px] w-[18px] shrink-0" strokeWidth={2} />
                  Mais
                  {(newOrders ?? 0) > 0 && !moreOpen && (
                    <span className="ml-auto inline-flex min-h-[22px] min-w-[22px] items-center justify-center rounded-full bg-foreground px-1.5 text-[11px] font-bold tabular-nums text-background">
                      {newOrders}
                    </span>
                  )}
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 transition-transform duration-150 ${moreOpen ? "rotate-180" : ""} ${(newOrders ?? 0) > 0 && !moreOpen ? "" : "ml-auto"}`}
                  />
                </button>
                {moreOpen && <div className="space-y-0.5 pl-3">{moreLinks.map(renderLink)}</div>}
                {pro?.slug && (
                  <a
                    href={`/p/${pro.slug}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-5 block rounded-3xl bg-sidebar-accent px-4 py-3 transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
                  >
                    <span className="flex items-center gap-2 text-sm font-semibold text-sidebar-foreground">
                      <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-success" />
                      Sua página está no ar
                    </span>
                    <span className="mt-0.5 block truncate text-xs text-sidebar-foreground/60">
                      zodyn.lovable.app/p/{pro.slug}
                    </span>
                  </a>
                )}
              </>
            )}
          </nav>

          {/* Rodapé da conta: admin (se houver) e sair */}
          <div className="border-t border-sidebar-border px-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3 lg:pb-3">
            {!adminOnly && isPlatformAdmin && renderLink(platformAdminLink)}
            <button
              type="button"
              onClick={handleSignOut}
              className="flex min-h-[40px] w-full items-center gap-3 rounded-full px-3.5 py-2 text-sm font-medium text-sidebar-foreground/70 transition-colors duration-150 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
            >
              <LogOut className="h-[18px] w-[18px] shrink-0" strokeWidth={2} />
              Sair
            </button>
            {user.email && (
              <p
                className="truncate px-3 pt-2 text-xs text-sidebar-foreground/45"
                title={user.email}
              >
                {user.email}
              </p>
            )}
          </div>
        </aside>

        <main className="min-w-0 flex-1">
          <div className="mx-auto w-full min-w-0 max-w-6xl px-4 pb-24 pt-4 sm:px-6 lg:px-10 lg:py-8 lg:pb-10">
            {(title || actions) && (
              <div className="mb-4 flex flex-wrap items-start justify-between gap-3 lg:mb-6">
                <div className="min-w-0">
                  {title && (
                    <h1 className="text-2xl font-bold tracking-tight text-foreground lg:text-[28px] lg:leading-9">
                      {title}
                    </h1>
                  )}
                  {description && (
                    <p className="mt-1 text-sm text-muted-foreground">{description}</p>
                  )}
                </div>
                <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                  {/* Desktop: meta/medalha pequenininha igual à do mobile,
                      bem no canto superior direito, antes das ações da tela.
                      No mobile ela vive na topbar, por isso hidden lg:flex. */}
                  {pro && !overviewQuery.isError ? (
                    <RevenueMedalTopbarPill
                      totalCents={overviewQuery.data?.total}
                      loading={!overviewQuery.data && !overviewQuery.isError}
                      className="hidden w-52 shrink-0 lg:flex"
                    />
                  ) : proLoading ? (
                    <div
                      aria-hidden
                      className="skeleton hidden h-11 w-52 shrink-0 rounded-full lg:block"
                    />
                  ) : null}
                  {actions}
                </div>
              </div>
            )}
            {(saasBlocked || saasWarning) && (
              <div
                role="alert"
                className={`mb-4 flex flex-wrap items-center gap-3 rounded-3xl border p-4 text-sm ${
                  saasBlocked
                    ? "border-destructive/40 bg-destructive/10 text-foreground"
                    : "border-border bg-card text-foreground"
                }`}
              >
                <p className="min-w-0 flex-1 leading-relaxed">
                  <strong>{saasBlocked ? "Painel em leitura. " : "Plano da Zodyn: "}</strong>
                  {saas?.access.message}
                </p>
                <Link
                  to="/app/configuracoes"
                  search={{ tab: "plano" } as never}
                  className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-full bg-foreground px-5 font-semibold text-background transition-opacity hover:opacity-90"
                >
                  {saasBlocked ? "Regularizar agora" : "Ver planos"}
                </Link>
              </div>
            )}
            {saasBlocked && !onPlanTab ? (
              <div aria-disabled="true" className="pointer-events-none select-none opacity-70">
                {children}
              </div>
            ) : (
              children
            )}
          </div>
        </main>
      </div>

      {/* Barra inferior mobile flutuante em pílula (linguagem Halden/Fernly):
          superfície sólida tokenizada, sem blur sobre a lista rolável. */}
      {/* Com o menu aberto, a barra inferior sai da frente: ela flutua
          sobre o rodapé da sidebar e cobria Configurações/Sair. */}
      <nav
        aria-label="Navegação principal"
        aria-hidden={open || undefined}
        inert={isMobile && open}
        className={`fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-40 grid ${adminOnly ? "grid-cols-2" : "grid-cols-4"} gap-1 rounded-full border border-border bg-card p-1.5 shadow-[var(--shadow-overlay)] transition-[transform,opacity] duration-200 ease-out lg:hidden ${open ? "pointer-events-none translate-y-[calc(100%+1rem)] opacity-0" : ""}`}
      >
        {(adminOnly ? [{ ...platformAdminLink, label: "Admin" }] : mobileLinks).map((l) => (
          <Link
            key={l.to}
            to={l.to as string}
            preload="intent"
            activeOptions={{ exact: l.exact }}
            activeProps={{ "data-active": "true" } as never}
            className="flex min-h-[52px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-full px-1 text-[11px] font-medium text-muted-foreground transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-[active=true]:bg-medal data-[active=true]:font-semibold data-[active=true]:text-medal-foreground"
          >
            <l.icon className="h-5 w-5 shrink-0" strokeWidth={2} />
            <span className="max-w-full truncate">{l.label}</span>
          </Link>
        ))}
        {!adminOnly && (
          <button
            type="button"
            onClick={() => {
              setMoreOpen(true);
              setOpen(true);
            }}
            aria-label="Mais opções do painel"
            className="flex min-h-[52px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-full px-1 text-[11px] font-medium text-muted-foreground transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <MoreHorizontal className="h-5 w-5 shrink-0" strokeWidth={2} />
            <span className="max-w-full truncate">Mais</span>
            {(newOrders ?? 0) > 0 && <span className="sr-only">{newOrders} pedidos novos</span>}
          </button>
        )}
        {adminOnly && (
          <button
            type="button"
            onClick={handleSignOut}
            className="flex min-h-[52px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-full px-1 text-[11px] font-medium text-muted-foreground transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <LogOut className="h-5 w-5 shrink-0" strokeWidth={2} />
            <span className="max-w-full truncate">Sair</span>
          </button>
        )}
      </nav>
    </div>
  );
}
