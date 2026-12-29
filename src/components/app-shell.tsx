import { Link, useLocation, useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";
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
  depositReceiptsSeenKey,
  parseDepositReceipts,
  unseenDepositReceiptCount,
  type DepositReceiptRow,
} from "@/lib/deposit-receipts";
import {
  buildPanelNotifications,
  freshNotifications,
  notificationsSeenKey,
  unseenNotificationCount,
  type AppointmentNotificationRow,
  type OrderNotificationRow,
  type PanelNotification,
} from "@/lib/notifications";
import {
  Banknote,
  BarChart3,
  Bell,
  Calendar,
  CalendarCheck2,
  CalendarClock,
  ChevronRight,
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
  "group relative flex min-h-[52px] items-center gap-3.5 rounded-xl px-4 py-2.5 text-[15px] font-medium text-sidebar-foreground/75 transition-colors duration-150 hover:bg-sidebar-accent/70 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring data-[active=true]:bg-sidebar-accent data-[active=true]:font-semibold data-[active=true]:text-sidebar-accent-foreground";

export function AppShell({
  children,
  title,
  description,
  descriptionAside,
  actions,
}: {
  children: ReactNode;
  title?: string;
  description?: string;
  /** Elemento na mesma linha do subtítulo (ex.: pill "página no ar"). */
  descriptionAside?: ReactNode;
  actions?: ReactNode;
}) {
  const { user, loading } = useAuth();
  const router = useRouter();
  const { theme, toggle } = useTheme();
  const isMobile = useIsMobile();
  const [open, setOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  useEffect(() => {
    if (!accountOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAccountOpen(false);
    };
    const onPointer = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest("[data-account-menu]")) setAccountOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [accountOpen]);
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
  // Plano do Zodyn: trial/atraso mostram aviso; acesso pausado deixa o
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

  // Badge de sinal/total antecipado pago ainda não visto neste aparelho.
  // Fonte real: payment_transactions confirmada pelo webhook (a mesma
  // lista de comprovantes em Dinheiro). "Visto" é local (sem tabela
  // nova): abrir Dinheiro marca; em outro aparelho o badge pode repetir
  // até abrir lá também. Refetch de 1 min = aviso na hora com painel aberto.
  const queryClient = useQueryClient();
  const { data: newDeposits } = useQuery({
    queryKey: ["sinais-novos", pro?.id],
    enabled: !!pro?.id && !adminOnly,
    staleTime: 30_000,
    refetchInterval: 60_000,
    retry: false,
    queryFn: async () => {
      const { data, error } = await untypedFrom<DepositReceiptRow[]>("payment_transactions")
        .select("id,amount_cents,created_at,metadata")
        .eq("professional_id", pro!.id)
        .eq("status", "confirmed")
        .eq("kind", "single")
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) return 0;
      let lastSeen: string | null = null;
      try {
        lastSeen = window.localStorage.getItem(depositReceiptsSeenKey(pro!.id));
      } catch {
        lastSeen = null;
      }
      return unseenDepositReceiptCount(parseDepositReceipts(data ?? []), lastSeen);
    },
  });
  useEffect(() => {
    if (!pro?.id || pathname !== "/app/faturamento" || !(newDeposits ?? 0)) return;
    try {
      window.localStorage.setItem(depositReceiptsSeenKey(pro.id), new Date().toISOString());
    } catch {
      // Sem storage o badge só não zera neste aparelho; lista segue certa.
    }
    void queryClient.invalidateQueries({ queryKey: ["sinais-novos", pro.id] });
  }, [pathname, pro?.id, newDeposits, queryClient]);

  // Notificações dentro do site: novo agendamento, cancelamento,
  // sinal/total pago e pedido pago aparecem ao vivo no sino (badge +
  // lista) e em toast, sem recarregar. Fonte: linhas reais do próprio
  // estabelecimento (RLS por professional_id, sem tabela nova).
  // Realtime acelera quando a publicação está ativa; o poll de 15s é a
  // garantia. Chave estável por evento = nunca duplica toast/badge.
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifSeenAt, setNotifSeenAt] = useState<string | null>(null);
  const notifBaselineRef = useRef<number>(Date.now());
  const toastedRef = useRef<Set<string>>(new Set());
  const { data: notifications } = useQuery({
    queryKey: ["notificacoes", pro?.id, saas?.access.state, saas?.access.daysLeft],
    enabled: !!pro?.id && !adminOnly,
    staleTime: 10_000,
    refetchInterval: 15_000,
    refetchOnWindowFocus: true,
    retry: false,
    queryFn: async (): Promise<PanelNotification[]> => {
      const [appointments, deposits, orders] = await Promise.all([
        untypedFrom<AppointmentNotificationRow[]>("agendamentos")
          .select("id,client_name,service_snapshot_name,starts_at,status,created_at,updated_at")
          .eq("professional_id", pro!.id)
          .order("updated_at", { ascending: false })
          .limit(30),
        untypedFrom<DepositReceiptRow[]>("payment_transactions")
          .select("id,amount_cents,created_at,metadata")
          .eq("professional_id", pro!.id)
          .eq("status", "confirmed")
          .eq("kind", "single")
          .order("created_at", { ascending: false })
          .limit(30),
        untypedFrom<OrderNotificationRow[]>("pedidos")
          .select("id,client_name,total_cents,payment_status,status,created_at")
          .eq("professional_id", pro!.id)
          .eq("payment_status", "paid")
          .order("created_at", { ascending: false })
          .limit(20),
      ]);
      return buildPanelNotifications({
        appointments: appointments.error ? [] : (appointments.data ?? []),
        deposits: deposits.error ? [] : (deposits.data ?? []),
        orders: orders.error ? [] : (orders.data ?? []),
        billing:
          saas && isPlatformAdmin !== true
            ? {
                state: saas.access.state,
                allowed: saas.access.allowed,
                daysLeft: saas.access.daysLeft,
                message: saas.access.message,
              }
            : null,
      });
    },
  });
  useEffect(() => {
    if (!pro?.id) return;
    try {
      setNotifSeenAt(window.localStorage.getItem(notificationsSeenKey(pro.id)));
    } catch {
      setNotifSeenAt(null);
    }
  }, [pro?.id]);
  const unseenNotifications = unseenNotificationCount(notifications ?? [], notifSeenAt);
  useEffect(() => {
    if (!notifications?.length) return;
    for (const notification of freshNotifications(
      notifications,
      notifBaselineRef.current,
      toastedRef.current,
    )) {
      toastedRef.current.add(notification.key);
      toast(notification.title, {
        description: notification.body,
        action: {
          label: "Ver",
          onClick: () =>
            router.navigate({
              to: notification.to as never,
              search: notification.search as never,
            }),
        },
      });
    }
  }, [notifications, router]);
  useEffect(() => {
    if (!pro?.id || adminOnly) return;
    const invalidate = () =>
      void queryClient.invalidateQueries({ queryKey: ["notificacoes", pro.id] });
    const channel = supabase
      .channel(`notificacoes-${pro.id}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "agendamentos",
          filter: `professional_id=eq.${pro.id}`,
        },
        invalidate,
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "pedidos",
          filter: `professional_id=eq.${pro.id}`,
        },
        invalidate,
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "payment_transactions",
          filter: `professional_id=eq.${pro.id}`,
        },
        invalidate,
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [pro?.id, adminOnly, queryClient]);
  useEffect(() => {
    if (!notifOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setNotifOpen(false);
    };
    const onPointer = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest("[data-notifications]")) setNotifOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [notifOpen]);
  const openNotifications = () => {
    setNotifOpen((value) => !value);
    if (!notifOpen && pro?.id) {
      const now = new Date().toISOString();
      try {
        window.localStorage.setItem(notificationsSeenKey(pro.id), now);
      } catch {
        // Sem storage o badge só não zera neste aparelho.
      }
      // Mantém os pontos de "novo" visíveis nesta abertura; o badge
      // zera na próxima leitura da marca.
      window.setTimeout(() => setNotifSeenAt(now), 400);
    }
  };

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

  // Esc fecha o drawer mobile; aberto, trava o scroll do body para a
  // página atrás não rolar junto (só o drawer rola, com overscroll).
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
    };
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
      <div className="zodyn-panel grid min-h-screen place-items-center bg-background">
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

  const isCurrentLink = (l: NavLink) =>
    l.exact ? pathname === l.to : pathname === l.to || pathname.startsWith(`${l.to}/`);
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
      <span className="min-w-0 flex-1 truncate">{l.label}</span>
      {l.to === "/app/pedidos" && (newOrders ?? 0) > 0 && (
        <span className="inline-flex min-h-[22px] min-w-[22px] shrink-0 items-center justify-center rounded-full bg-medal px-1.5 text-[11px] font-bold tabular-nums text-medal-foreground">
          {newOrders}
        </span>
      )}
      {l.to === "/app/faturamento" && (newDeposits ?? 0) > 0 && (
        <span
          className="inline-flex min-h-[22px] min-w-[22px] shrink-0 items-center justify-center rounded-full bg-medal px-1.5 text-[11px] font-bold tabular-nums text-medal-foreground"
          aria-label={`${newDeposits} sinais pagos novos`}
        >
          {newDeposits}
        </span>
      )}
    </Link>
  );

  const businessName = pro?.business_name?.trim() || "Sua loja";
  const initials =
    businessName
      .replace(/([a-zà-ÿ])([A-ZÀ-Þ])/g, "$1 $2")
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w.charAt(0))
      .join("")
      .toUpperCase() || "SL";
  const planLabel =
    saas?.subscription.status === "trialing" || saas?.access.state === "trial"
      ? "Teste grátis"
      : saas?.subscription.planName
        ? `Plano ${saas.subscription.planName}`
        : "Plano do Zodyn";
  const onConfig = pathname.startsWith("/app/configuracoes");
  const maisActive = !mobileLinks.some((l) =>
    l.exact ? pathname === l.to : pathname.startsWith(l.to),
  );
  // Qual aba do "Mais" está aberta (Clientes/Dinheiro/Configurações/…):
  // a barra inferior mostra esse nome em vez de só acender o "Mais".
  const maisCurrent = maisActive ? allLinks.find((l) => isCurrentLink(l)) : undefined;
  const notificationIcon = (kind: PanelNotification["kind"]): LucideIcon =>
    kind === "agendamento_novo"
      ? CalendarCheck2
      : kind === "agendamento_cancelado"
        ? X
        : kind === "pagamento" || kind === "cobranca"
          ? Banknote
          : ShoppingBag;
  const renderBell = () => (
    <div data-notifications className="relative shrink-0">
      <button
        type="button"
        onClick={openNotifications}
        aria-expanded={notifOpen}
        aria-label={
          unseenNotifications > 0 ? `Notificações, ${unseenNotifications} novas` : "Notificações"
        }
        className="relative grid h-11 w-11 shrink-0 place-items-center rounded-full border border-border bg-card text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Bell className="h-5 w-5" strokeWidth={2} />
        {unseenNotifications > 0 && (
          <span className="absolute -right-0.5 -top-0.5 inline-flex min-h-[20px] min-w-[20px] items-center justify-center rounded-full bg-medal px-1 text-[11px] font-bold tabular-nums text-medal-foreground">
            {unseenNotifications > 9 ? "9+" : unseenNotifications}
          </span>
        )}
      </button>
    </div>
  );

  return (
    <div className="zodyn-panel min-h-screen overflow-x-clip">
      {notifOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            data-notifications
            role="menu"
            aria-label="Notificações recentes"
            className="zodyn-panel fixed inset-x-4 top-[76px] z-[100] max-h-[min(70dvh,520px)] overflow-y-auto rounded-2xl border border-border bg-card p-2 text-foreground shadow-2xl lg:inset-x-auto lg:left-[308px] lg:top-6 lg:w-[360px]"
          >
            <div className="flex items-center justify-between gap-2 px-3 pb-1 pt-2">
              <p className="text-sm font-bold text-foreground">Notificações</p>
              {unseenNotifications > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const now = new Date().toISOString();
                    if (pro?.id) {
                      try {
                        window.localStorage.setItem(notificationsSeenKey(pro.id), now);
                      } catch {
                        // Sem storage o badge só não zera neste aparelho.
                      }
                    }
                    setNotifSeenAt(now);
                  }}
                  className="min-h-[36px] shrink-0 rounded-full px-2 text-xs font-semibold text-medal hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  Marcar todas como lidas
                </button>
              )}
            </div>
            {(notifications ?? []).length === 0 ? (
              <p className="px-3 py-4 text-sm text-muted-foreground">
                Nada por aqui ainda. Novo agendamento, cancelamento e pagamento aparecem aqui na
                hora.
              </p>
            ) : (
              (notifications ?? []).map((notification) => {
                const Icon = notificationIcon(notification.kind);
                const isNew = unseenNotificationCount([notification], notifSeenAt) > 0;
                return (
                  <Link
                    key={notification.key}
                    to={notification.to as never}
                    search={notification.search as never}
                    onClick={() => setNotifOpen(false)}
                    className="flex min-h-[52px] items-start gap-3 rounded-xl px-3 py-2.5 transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-sidebar-accent text-medal">
                      <Icon className="h-4 w-4" strokeWidth={2} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2 text-sm font-semibold leading-snug text-foreground">
                        <span className="min-w-0 flex-1">{notification.title}</span>
                        {isNew && (
                          <span
                            aria-label="Nova"
                            className="h-2 w-2 shrink-0 rounded-full bg-medal"
                          />
                        )}
                      </span>
                      <span className="mt-0.5 block break-words text-[13px] leading-snug text-muted-foreground">
                        {notification.body}
                      </span>
                      <span className="mt-0.5 block text-xs text-muted-foreground/80">
                        {new Date(notification.at).toLocaleString("pt-BR", {
                          day: "2-digit",
                          month: "2-digit",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    </span>
                  </Link>
                );
              })
            )}
          </div>,
          document.body,
        )}

      {/* Mobile: logo + sino (engrenagem em Configurações), como nas
          referências. O menu completo abre pelo "Mais" inferior. */}
      <header className="sticky top-0 z-[47] flex h-[68px] items-center justify-between gap-3 bg-background/95 px-5 backdrop-blur lg:hidden">
        <BrandLogo to={adminOnly ? "/admin" : "/app"} size="md" className="shrink-0" />
        {adminOnly ? (
          themeButton
        ) : (
          <div className="flex shrink-0 items-center gap-2">
            {renderBell()}
            {onConfig && (
              <Link
                to="/app/configuracoes"
                search={{ tab: "loja" } as never}
                aria-label="Configurar minha loja"
                className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-border bg-card text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Settings className="h-5 w-5" strokeWidth={2} />
              </Link>
            )}
          </div>
        )}
      </header>

      <div className="flex">
        {open && (
          <div
            onClick={() => setOpen(false)}
            aria-hidden="true"
            className="fixed inset-0 z-[45] animate-in bg-black/40 duration-200 fade-in-0 lg:hidden"
          />
        )}

        <aside
          id="sidebar-mobile"
          inert={isMobile && !open}
          className={`fixed left-0 top-[68px] z-[46] flex h-[calc(100dvh-68px)] w-[292px] max-w-[86vw] flex-col overflow-hidden border-r border-sidebar-border bg-sidebar text-sidebar-foreground shadow-xl transition-transform duration-200 ease-out lg:sticky lg:inset-auto lg:top-0 lg:h-dvh lg:w-[292px] lg:shrink-0 lg:translate-x-0 lg:shadow-none ${open ? "translate-x-0" : "pointer-events-none -translate-x-full lg:pointer-events-auto"}`}
        >
          <div className="flex items-start justify-between px-6 pb-0 pt-3 lg:pb-2 lg:pt-8">
            <div className="hidden lg:block">
              <BrandLogo to={adminOnly ? "/admin" : "/app"} size="lg" />
            </div>
            {!adminOnly && <div className="ml-auto hidden lg:block">{renderBell()}</div>}
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Fechar menu"
              className="ml-auto grid h-11 w-11 place-items-center rounded-full text-sidebar-foreground/70 hover:bg-sidebar-accent lg:hidden"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Só o nav rola (min-h-0 + overflow próprio): antes o aside
              rolava com rodapé sticky e nav flex-1 encolhido, então os
              12 itens vazavam por cima do rodapé e o último (Relatório)
              ficava cortado/sobreposto em telas baixas. */}
          <nav
            aria-label="Menu do painel"
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4"
          >
            {adminOnly ? (
              <div className="mb-5">
                <p className="px-4 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-sidebar-foreground/45">
                  Plataforma
                </p>
                <div className="space-y-1">{renderLink(platformAdminLink)}</div>
              </div>
            ) : (
              <>
                <div className="space-y-1">
                  {primaryLinks.map((l, i) => (
                    <div key={l.to} className={i < 3 ? "hidden lg:block" : ""}>
                      {renderLink(l)}
                    </div>
                  ))}
                </div>
                {/* Paridade: as demais telas (Horários, Equipe,
                    Pedidos, Assinantes, Cupons, Relatório) aparecem
                    no drawer mobile e também na sidebar desktop —
                    antes o desktop só chegava nelas por URL direta
                    ou pelo checklist da loja (Horários/Equipe). */}
                <div className="space-y-1">
                  {moreLinks.map((l) => (
                    <div key={l.to}>{renderLink(l)}</div>
                  ))}
                </div>
              </>
            )}
          </nav>

          <div className="z-10 shrink-0 space-y-3 bg-sidebar px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-2 lg:pb-6">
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
                    {saasBlocked ? "Sua página está pausada" : "Sua página está ativa"}
                  </span>
                  {/* URL em 1 linha truncada: quebrar com
                      overflow-wrap:anywhere partia o slug no meio da
                      palavra e empurrava o rodapé. Inteira no title. */}
                  <span
                    title={`zodyn.lovable.app/p/${pro.slug}`}
                    className="mt-0.5 block truncate text-xs leading-snug text-sidebar-foreground/60"
                  >
                    zodyn.lovable.app/p/{pro.slug}
                  </span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-sidebar-foreground/50" />
              </a>
            )}
            <div data-account-menu className="relative border-t border-sidebar-border pt-3">
              {accountOpen && (
                <div className="absolute inset-x-0 bottom-full z-10 mb-2 space-y-1 rounded-2xl border border-border bg-popover p-2 shadow-[var(--shadow-overlay)]">
                  {user.email && (
                    <p
                      className="break-words px-3 py-1.5 text-xs leading-snug text-muted-foreground [overflow-wrap:anywhere] line-clamp-2"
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
                  {/* Nome em 1 linha truncada (inteiro no title):
                      quebrar anywhere partia o nome e desalinhava a conta. */}
                  <span title={businessName} className="block truncate font-semibold leading-tight">
                    {businessName}
                  </span>
                  <span className="mt-0.5 block truncate text-[13px] leading-snug text-sidebar-foreground/55">
                    {adminOnly ? "Admin da plataforma" : planLabel}
                  </span>
                </span>
                <MoreHorizontal className="h-5 w-5 shrink-0 text-sidebar-foreground/55" />
              </button>
            </div>
          </div>
        </aside>

        <main className="min-w-0 flex-1">
          <div className="mx-auto w-full min-w-0 max-w-[1440px] px-5 pb-32 pt-5 sm:px-6 lg:px-10 lg:py-9 lg:pb-12">
            {(title || actions) && (
              <div className="mb-5 flex flex-wrap items-start justify-between gap-3 lg:mb-7 lg:gap-x-6 lg:gap-y-3">
                <div className="min-w-0 flex-1">
                  {title && (
                    <h1 className="break-words text-[28px] font-bold leading-[1.15] tracking-tight text-foreground [overflow-wrap:anywhere] lg:text-[34px]">
                      {title}
                    </h1>
                  )}
                  {(description || descriptionAside) && (
                    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 lg:gap-x-5">
                      {description && (
                        <p className="min-w-0 text-sm leading-relaxed text-muted-foreground lg:text-[15px]">
                          {description}
                        </p>
                      )}
                      {descriptionAside}
                    </div>
                  )}
                </div>
                {actions && (
                  <div className="flex shrink-0 flex-wrap items-center justify-end gap-2.5">
                    {actions}
                  </div>
                )}
              </div>
            )}
            {saas?.stripeModeLock && !adminOnly && (
              <div
                role="alert"
                className="mb-5 flex flex-wrap items-center gap-3 rounded-2xl border border-destructive/40 bg-destructive/10 p-4 text-sm text-foreground"
              >
                <p className="min-w-0 flex-1 leading-relaxed">
                  <strong>Stripe em modo de teste em produção. </strong>
                  As cobranças estão bloqueadas até a chave live ser configurada nos secrets do
                  Worker.
                </p>
              </div>
            )}
            {(saasBlocked || (saasWarning && pathname !== "/app")) && (
              <div
                role="alert"
                className={`mb-5 flex flex-wrap items-center gap-3 rounded-2xl border p-4 text-sm ${
                  saasBlocked
                    ? "border-destructive/40 bg-destructive/10 text-foreground"
                    : "border-border bg-card text-foreground"
                }`}
              >
                <p className="min-w-0 flex-1 leading-relaxed">
                  <strong>{saasBlocked ? "Painel em leitura. " : "Plano do Zodyn: "}</strong>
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
              <div
                aria-disabled="true"
                className="pointer-events-none cursor-not-allowed select-none opacity-50 saturate-50"
              >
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
            className="relative flex min-h-[68px] min-w-0 flex-col items-center justify-center gap-1 px-1 text-[13px] font-medium text-muted-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-[active=true]:font-semibold data-[active=true]:text-medal dark:data-[active=true]:text-foreground after:absolute after:bottom-1.5 after:h-[3px] after:w-9 after:rounded-full after:bg-medal after:opacity-0 data-[active=true]:after:opacity-100"
          >
            <l.icon className="h-6 w-6 shrink-0" strokeWidth={2} />
            <span className="max-w-full truncate">{l.label}</span>
          </Link>
        ))}
        {!adminOnly && (
          <button
            type="button"
            onClick={() => {
              setOpen(true);
            }}
            aria-label={
              maisCurrent
                ? `Mais opções do painel — você está em ${maisCurrent.label}`
                : "Mais opções do painel"
            }
            aria-current={maisActive ? "page" : undefined}
            data-active={maisActive || undefined}
            className="relative flex min-h-[68px] min-w-0 flex-col items-center justify-center gap-1 px-1 text-[13px] font-medium text-muted-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-[active=true]:font-semibold data-[active=true]:text-medal dark:data-[active=true]:text-foreground after:absolute after:bottom-1.5 after:h-[3px] after:w-9 after:rounded-full after:bg-medal after:opacity-0 data-[active=true]:after:opacity-100"
          >
            <MoreHorizontal className="h-6 w-6 shrink-0" strokeWidth={2} />
            <span className="max-w-full truncate">{maisCurrent ? maisCurrent.label : "Mais"}</span>
            {maisCurrent && <span className="sr-only">(aba atual, dentro de Mais)</span>}
            {((newOrders ?? 0) > 0 || (newDeposits ?? 0) > 0 || unseenNotifications > 0) && (
              <span
                className="absolute right-[calc(50%-18px)] top-2 h-2 w-2 rounded-full bg-medal"
                aria-hidden
              />
            )}
            {(newOrders ?? 0) > 0 && <span className="sr-only">{newOrders} pedidos novos</span>}
            {(newDeposits ?? 0) > 0 && (
              <span className="sr-only">{newDeposits} sinais pagos novos</span>
            )}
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
