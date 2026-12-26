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
import {
  Banknote,
  BarChart3,
  Bell,
  Calendar,
  CalendarCheck2,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Home,
  LayoutGrid,
  LogOut,
  Moon,
  MoreHorizontal,
  Repeat,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Sun,
  Ticket,
  Users,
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
  { to: "/app/servicos", label: "Catálogo", icon: LayoutGrid },
  { to: "/app/clientes", label: "Clientes", icon: Users },
  { to: "/app/faturamento", label: "Dinheiro", icon: Banknote },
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
  { to: "/app/servicos", label: "Catálogo", icon: LayoutGrid },
];

const allLinks: NavLink[] = [...primaryLinks, ...moreLinks];

let prefetchedMenuRoutes = false;

const navItemClass =
  "group relative flex min-h-[52px] items-center gap-3.5 rounded-xl px-4 py-2.5 text-[15px] font-medium text-sidebar-foreground/75 transition-colors duration-150 hover:bg-sidebar-accent/70 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring data-[active=true]:bg-sidebar-accent data-[active=true]:font-semibold data-[active=true]:text-medal";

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
  const [accountOpen, setAccountOpen] = useState(false);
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
      className="grid h-11 w-11 place-items-center rounded-full border border-border bg-card text-foreground transition-colors duration-150 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
      <l.icon className="h-5 w-5 shrink-0" strokeWidth={2} />
      {l.label}
      {l.to === "/app/pedidos" && (newOrders ?? 0) > 0 && (
        <span className="ml-auto inline-flex min-h-[22px] min-w-[22px] items-center justify-center rounded-full bg-medal px-1.5 text-[11px] font-bold tabular-nums text-medal-foreground">
          {newOrders}
        </span>
      )}
    </Link>
  );

  const businessName = pro?.business_name?.trim() || "Sua loja";
  const initials = businessName.trim().slice(0, 2).toUpperCase() || "SL";
  const planLabel =
    saas?.subscription.status === "trialing" || saas?.access.state === "trial"
      ? "Teste grátis"
      : saas?.subscription.planName
        ? `Plano ${saas.subscription.planName}`
        : "Plano da Zodyn";
  const crumb =
    allLinks.find((l) => (l.exact ? pathname === l.to : pathname.startsWith(l.to)))?.label ??
    (pathname.startsWith("/admin") ? "Admin da plataforma" : "Início");
  const onConfig = pathname.startsWith("/app/configuracoes");
  const bell = (
    <Link
      to={(newOrders ?? 0) > 0 ? "/app/pedidos" : "/app/configuracoes"}
      search={(newOrders ?? 0) > 0 ? undefined : ({ tab: "loja" } as never)}
      aria-label={(newOrders ?? 0) > 0 ? `${newOrders} pedidos novos` : "Pendências da sua loja"}
      className="relative grid h-11 w-11 shrink-0 place-items-center rounded-full border border-border bg-card text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Bell className="h-5 w-5" strokeWidth={2} />
      {(newOrders ?? 0) > 0 && (
        <span aria-hidden className="absolute right-2.5 top-2.5 h-2 w-2 rounded-full bg-medal" />
      )}
    </Link>
  );

  return (
    <div className="zodyn-panel min-h-screen overflow-x-clip">
      {/* Mobile: logo + sino (engrenagem em Configurações), como nas
          referências. O menu completo abre pelo "Mais" inferior. */}
      <header className="sticky top-0 z-40 flex h-[68px] items-center justify-between gap-3 bg-background/95 px-5 backdrop-blur lg:hidden">
        <BrandLogo to={adminOnly ? "/admin" : "/app"} size="md" className="shrink-0" />
        {adminOnly ? (
          themeButton
        ) : onConfig ? (
          <Link
            to="/app/configuracoes"
            search={{ tab: "loja" } as never}
            aria-label="Configurar minha loja"
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-border bg-card text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Settings className="h-5 w-5" strokeWidth={2} />
          </Link>
        ) : (
          bell
        )}
      </header>

      <div className="flex">
        {open && (
          <div
            onClick={() => setOpen(false)}
            aria-hidden="true"
            className="fixed inset-0 z-20 animate-in bg-black/40 duration-200 fade-in-0 lg:hidden"
          />
        )}

        <aside
          id="sidebar-mobile"
          inert={isMobile && !open}
          className={`fixed bottom-0 left-0 top-[68px] z-30 flex w-[292px] max-w-[86vw] flex-col overflow-y-auto border-r border-sidebar-border bg-sidebar text-sidebar-foreground shadow-xl transition-transform duration-200 ease-out lg:sticky lg:inset-auto lg:top-0 lg:h-screen lg:w-[292px] lg:shrink-0 lg:translate-x-0 lg:shadow-none ${open ? "translate-x-0" : "pointer-events-none -translate-x-full lg:pointer-events-auto"}`}
        >
          <div className="flex items-start justify-between px-6 pb-2 pt-6 lg:pt-8">
            <div>
              <BrandLogo to={adminOnly ? "/admin" : "/app"} size="lg" />
              <p className="mt-1 pl-0.5 text-[13px] text-sidebar-foreground/55">
                agendamento simples
              </p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Fechar menu"
              className="grid h-10 w-10 place-items-center rounded-full text-sidebar-foreground/70 hover:bg-sidebar-accent lg:hidden"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <nav aria-label="Menu do painel" className="flex-1 px-4 py-4">
            {adminOnly ? (
              <div className="mb-5">
                <p className="px-4 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-sidebar-foreground/45">
                  Plataforma
                </p>
                <div className="space-y-1">{renderLink(platformAdminLink)}</div>
              </div>
            ) : (
              <>
                <div className="space-y-1">{primaryLinks.map(renderLink)}</div>
                <button
                  type="button"
                  onClick={() => setMoreOpen(!moreOpen)}
                  aria-expanded={moreOpen}
                  className="mt-1 flex min-h-[52px] w-full items-center gap-3.5 rounded-xl px-4 py-2.5 text-[15px] font-medium text-sidebar-foreground/75 transition-colors hover:bg-sidebar-accent/70 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
                >
                  <MoreHorizontal className="h-5 w-5 shrink-0" strokeWidth={2} />
                  Mais
                  {(newOrders ?? 0) > 0 && !moreOpen && (
                    <span className="ml-auto inline-flex min-h-[22px] min-w-[22px] items-center justify-center rounded-full bg-medal px-1.5 text-[11px] font-bold tabular-nums text-medal-foreground">
                      {newOrders}
                    </span>
                  )}
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 transition-transform duration-150 ${moreOpen ? "rotate-180" : ""} ${(newOrders ?? 0) > 0 && !moreOpen ? "" : "ml-auto"}`}
                  />
                </button>
                {moreOpen && <div className="space-y-1 pl-3">{moreLinks.map(renderLink)}</div>}
              </>
            )}
          </nav>

          <div className="space-y-3 px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-2 lg:pb-6">
            {!adminOnly && pro?.slug && (
              <a
                href={`/p/${pro.slug}`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-3 rounded-2xl bg-sidebar-accent px-4 py-3.5 transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
              >
                <CalendarCheck2 className="h-5 w-5 shrink-0 text-medal" strokeWidth={2} />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold leading-tight text-sidebar-foreground">
                    Sua página está ativa
                  </span>
                  <span className="mt-0.5 block truncate text-xs text-sidebar-foreground/60">
                    zodyn.lovable.app/p/{pro.slug}
                  </span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-sidebar-foreground/50" />
              </a>
            )}
            {!adminOnly && (
              <Link
                to="/app/configuracoes"
                search={{ tab: "loja" } as never}
                onClick={() => setOpen(false)}
                className="flex items-center gap-3 rounded-xl px-2 py-1.5 text-sm transition-colors hover:bg-sidebar-accent/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
              >
                <CircleHelp className="h-5 w-5 shrink-0 text-sidebar-foreground/60" />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium leading-tight">Precisa de ajuda?</span>
                  <span className="block text-xs text-sidebar-foreground/55">
                    Veja o que falta configurar
                  </span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-sidebar-foreground/50" />
              </Link>
            )}
            <div className="relative border-t border-sidebar-border pt-3">
              {accountOpen && (
                <div className="absolute inset-x-0 bottom-full z-10 mb-2 space-y-1 rounded-2xl border border-border bg-popover p-2 shadow-[var(--shadow-overlay)]">
                  {user.email && (
                    <p
                      className="truncate px-3 py-1.5 text-xs text-muted-foreground"
                      title={user.email}
                    >
                      {user.email}
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={toggle}
                    className="flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3 text-sm font-medium hover:bg-muted"
                  >
                    {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
                    {theme === "dark" ? "Tema claro" : "Tema escuro"}
                  </button>
                  {!adminOnly && isPlatformAdmin && renderLink(platformAdminLink)}
                  <button
                    type="button"
                    onClick={handleSignOut}
                    className="flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3 text-sm font-medium hover:bg-muted"
                  >
                    <LogOut className="h-4 w-4" /> Sair
                  </button>
                </div>
              )}
              <button
                type="button"
                onClick={() => setAccountOpen(!accountOpen)}
                aria-expanded={accountOpen}
                aria-label="Conta e opções"
                className="flex w-full items-center gap-3 rounded-xl px-2 py-1.5 text-left transition-colors hover:bg-sidebar-accent/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
              >
                <span
                  aria-hidden
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-medal text-sm font-bold text-medal-foreground"
                >
                  {initials}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold leading-tight">{businessName}</span>
                  <span className="block truncate text-[13px] text-sidebar-foreground/55">
                    {adminOnly ? "Admin da plataforma" : planLabel}
                  </span>
                </span>
                <MoreHorizontal className="h-5 w-5 shrink-0 text-sidebar-foreground/55" />
              </button>
            </div>
          </div>
        </aside>

        <main className="min-w-0 flex-1">
          {/* Desktop: breadcrumb + sino + conta, como na referência de
              Configurações. */}
          <div className="sticky top-0 z-30 hidden h-[68px] items-center gap-4 border-b border-border bg-background/95 px-10 backdrop-blur lg:flex">
            <p className="min-w-0 flex-1 truncate text-[15px] text-muted-foreground">
              Painel{" "}
              <span aria-hidden className="mx-1.5">
                ›
              </span>
              <span className="font-semibold text-foreground">{crumb}</span>
            </p>
            {!adminOnly && bell}
            <span aria-hidden className="h-8 w-px bg-border" />
            <button
              type="button"
              onClick={() => setAccountOpen(!accountOpen)}
              aria-label="Conta e opções"
              className="flex items-center gap-2.5 rounded-full py-1 pl-1 pr-2 transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span
                aria-hidden
                className="grid h-10 w-10 place-items-center rounded-full bg-medal text-[13px] font-bold text-medal-foreground"
              >
                {initials}
              </span>
              <span className="max-w-40 truncate text-[15px] font-semibold">{businessName}</span>
              <ChevronDown className="h-4 w-4 text-muted-foreground" />
            </button>
          </div>
          <div className="mx-auto w-full min-w-0 max-w-[1440px] px-5 pb-32 pt-5 sm:px-6 lg:px-10 lg:py-9 lg:pb-12">
            {(title || actions) && (
              <div className="mb-5 flex flex-wrap items-start justify-between gap-3 lg:mb-7">
                <div className="min-w-0">
                  {title && (
                    <h1 className="text-[32px] font-bold leading-[1.12] tracking-tight text-foreground lg:text-[38px]">
                      {title}
                    </h1>
                  )}
                  {description && (
                    <p className="mt-1.5 text-[15px] leading-relaxed text-muted-foreground">
                      {description}
                    </p>
                  )}
                </div>
                {actions && (
                  <div className="flex shrink-0 flex-wrap items-center justify-end gap-2.5">
                    {actions}
                  </div>
                )}
              </div>
            )}
            {(saasBlocked || saasWarning) && (
              <div
                role="alert"
                className={`mb-5 flex flex-wrap items-center gap-3 rounded-2xl border p-4 text-sm ${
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
                  className="panel-btn inline-flex min-h-[44px] shrink-0 items-center justify-center bg-medal px-5 font-semibold text-medal-foreground transition-opacity hover:opacity-90"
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

      {/* Barra inferior mobile plana, largura total, ativo vinho com
          sublinhado — referência mobile. */}
      <nav
        aria-label="Navegação principal"
        aria-hidden={open || undefined}
        inert={isMobile && open}
        className={`fixed inset-x-0 bottom-0 z-40 grid ${adminOnly ? "grid-cols-2" : "grid-cols-4"} border-t border-border bg-card/95 pb-[env(safe-area-inset-bottom)] backdrop-blur transition-transform duration-200 ease-out lg:hidden ${open ? "pointer-events-none translate-y-full" : ""}`}
      >
        {(adminOnly ? [{ ...platformAdminLink, label: "Admin" }] : mobileLinks).map((l) => (
          <Link
            key={l.to}
            to={l.to as string}
            preload="intent"
            activeOptions={{ exact: l.exact }}
            activeProps={{ "data-active": "true" } as never}
            className="relative flex min-h-[68px] min-w-0 flex-col items-center justify-center gap-1 px-1 text-[13px] font-medium text-muted-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-[active=true]:font-semibold data-[active=true]:text-medal after:absolute after:bottom-1.5 after:h-[3px] after:w-9 after:rounded-full after:bg-medal after:opacity-0 data-[active=true]:after:opacity-100"
          >
            <l.icon className="h-6 w-6 shrink-0" strokeWidth={2} />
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
            className="relative flex min-h-[68px] min-w-0 flex-col items-center justify-center gap-1 px-1 text-[13px] font-medium text-muted-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <MoreHorizontal className="h-6 w-6 shrink-0" strokeWidth={2} />
            <span className="max-w-full truncate">Mais</span>
            {(newOrders ?? 0) > 0 && (
              <span
                className="absolute right-[calc(50%-18px)] top-2 h-2 w-2 rounded-full bg-medal"
                aria-hidden
              />
            )}
            {(newOrders ?? 0) > 0 && <span className="sr-only">{newOrders} pedidos novos</span>}
          </button>
        )}
        {adminOnly && (
          <button
            type="button"
            onClick={handleSignOut}
            className="flex min-h-[68px] min-w-0 flex-col items-center justify-center gap-1 px-1 text-[13px] font-medium text-muted-foreground"
          >
            <LogOut className="h-6 w-6 shrink-0" strokeWidth={2} />
            <span className="max-w-full truncate">Sair</span>
          </button>
        )}
      </nav>
    </div>
  );
}
