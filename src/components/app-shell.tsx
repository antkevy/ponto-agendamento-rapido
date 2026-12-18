import { Link, useRouter } from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { useTheme } from "@/hooks/use-theme";
import { useIsMobile } from "@/hooks/use-mobile";
import { BrandLogo } from "@/components/brand-logo";
import { Button } from "@/components/ui/button";
import {
  Calendar,
  LayoutDashboard,
  Briefcase,
  Settings,
  LogOut,
  Menu,
  Moon,
  Sun,
  X,
  BarChart3,
  Wallet,
  Repeat,
  MoreHorizontal,
} from "lucide-react";
import { useState } from "react";

const links: Array<{ to: string; label: string; icon: typeof Calendar; exact?: boolean }> = [
  { to: "/app", label: "Painel", icon: LayoutDashboard, exact: true },
  { to: "/app/agendamentos", label: "Agendamentos", icon: Calendar },
  { to: "/app/servicos", label: "Serviços", icon: Briefcase },
  { to: "/app/relatorio", label: "Relatório", icon: BarChart3 },
  { to: "/app/faturamento", label: "Faturamento", icon: Wallet },
  { to: "/app/assinantes", label: "Assinantes", icon: Repeat },
  { to: "/app/configuracoes", label: "Configurações", icon: Settings },
];

let prefetchedMenuRoutes = false;

export function AppShell({ children, title }: { children: ReactNode; title?: string }) {
  const { user, loading } = useAuth();
  const router = useRouter();
  const { theme, toggle } = useTheme();
  const isMobile = useIsMobile();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!loading && !user) router.navigate({ to: "/entrar" });
  }, [loading, user, router]);

  // Prefetch das abas do menu em idle: preload="intent" no mobile só
  // dispara no toque, tarde demais. Uma vez por sessão, fora do caminho
  // crítico, baixa os chunks das outras abas para a troca ser instantânea.
  useEffect(() => {
    if (!user || prefetchedMenuRoutes) return;
    prefetchedMenuRoutes = true;
    const idle =
      typeof window !== "undefined" && "requestIdleCallback" in window
        ? (cb: () => void) => window.requestIdleCallback(cb, { timeout: 3000 })
        : (cb: () => void) => window.setTimeout(cb, 1500);
    idle(() => {
      for (const l of links) {
        void router.preloadRoute({ to: l.to as never }).catch(() => undefined);
      }
    });
  }, [user, router]);

  async function handleSignOut() {
    await supabase.auth.signOut();
    router.navigate({ to: "/entrar" });
  }

  // Com a sessão em cache (use-auth), trocar de aba já chega aqui com
  // user preenchido e loading=false: sem skeleton. O skeleton só aparece
  // na primeira carga ou enquanto redireciona para /entrar sem sessão.
  if (loading || !user) {
    return (
      <div className="min-h-screen grid place-items-center bg-background">
        <div className="skeleton h-6 w-40" />
      </div>
    );
  }

  // Switch de tema adaptado de: https://uiverse.io/Creatlydev/massive-quail-70
  // From Uiverse.io by Creatlydev - https://uiverse.io/Creatlydev/massive-quail-70
  // MIT License, Copyright (c) Creatlydev (Samir Yangua Ruiz)
  const ThemeSwitch = (
    <label
      htmlFor="theme-switch"
      className="relative w-10 h-10 cursor-pointer select-none"
    >
      <input
        type="checkbox"
        id="theme-switch"
        className="hidden"
        onChange={toggle}
        aria-label="Alternar tema"
      />
      <div class="relative group">
        <svg
          className="icon icon--moon absolute left-0 top-0 w-5 h-5 text-sidebar-foreground transition-transform group-data-[state=dark]:rotate-180"
          viewBox="0 0 24 24"
          fill="currentColor"
          width="24"
          height="24"
        >
          <path
            fill-rule="evenodd"
            d="M9.528 1.718a.75.75 0 01.162.819A8.97 8.97 0 009 6a9 9 0 009 9 8.97 8.97 0 003.463-.69.75.75 0 01.981.98 10.503 10.503 0 01-9.694 6.46c-5.799 0-10.5-4.701-10.5-10.5 0-4.368 2.667-8.112 6.46-9.694a.75.75 0 01.818.162z"
            clip-rule="evenodd"
          ></path>
        </svg>

        <svg
          className="icon icon--sun absolute left-0 top-0 w-5 h-5 text-sidebar-foreground transition-transform group-data-[state=dark]:rotate-360"
          viewBox="0 0 24 24"
          fill="currentColor"
          width="24"
          height="24"
        >
          <path
            d="M12 2.25a.75.75 0 01.75.75v2.25a.75.75 0 01-1.5 0V3a.75.75 0 01.75-.75zM7.5 12a4.5 4.5 0 119 0 4.5 4.5 0 01-9 0zM18.894 6.166a.75.75 0 00-1.06-1.06l-1.591 1.59a.75.75 0 101.06 1.061l1.591-1.59zM21.75 12a.75.75 0 01-.75.75h-2.25a.75.75 0 010-1.5H21a.75.75 0 01.75.75zM17.834 18.894a.75.75 0 001.06-1.06l-1.59-1.591a.75.75 0 10-1.061 1.06l1.59 1.591zM12 18a.75.75 0 01.75.75V21a.75.75 0 01-1.5 0v-2.25A.75.75 0 0112 18zM7.758 17.303a.75.75 0 00-1.061-1.06l-1.591 1.59a.75.75 0 001.06 1.061l1.591-1.59zM6 12a.75.75 0 01-.75.75H3a.75.75 0 010-1.5h2.25A.75.75 0 016 12zM6.697 7.757a.75.75 0 001.06-1.06l-1.59-1.591a.75.75 0 00-1.061 1.06l1.59 1.591z"
          ></path>
        </svg>
      </div>
    </label>
  );

  return (
    <div className="min-h-screen bg-surface">
      {/* Mobile top bar */}
      <header className="lg:hidden sticky top-0 z-40 bg-background border-b border-border flex items-center justify-between px-4 h-14">
        <BrandLogo to="/app" size="sm" />
        <div className="flex items-center gap-1">
          {ThemeSwitch}
          <button
            type="button"
            onClick={() => setOpen(!open)}
            aria-label="Menu"
            aria-expanded={open}
            aria-controls="sidebar-mobile"
            className="p-2 min-h-[44px] min-w-[44px] grid place-items-center rounded-md hover:bg-muted text-foreground"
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
            className="lg:hidden fixed inset-0 z-20 bg-black/40 animate-in fade-in-0 duration-200"
          />
        )}

        {/* Sidebar */}
        <aside
          id="sidebar-mobile"
          inert={isMobile && !open}
          className={`fixed lg:sticky top-14 lg:top-0 inset-x-0 lg:inset-auto bottom-0 lg:bottom-auto z-30 lg:h-screen w-3/5 max-w-72 lg:w-64 overflow-y-auto border-r border-sidebar-border bg-sidebar text-sidebar-foreground shadow-2xl transition-transform duration-300 ease-in-out lg:translate-x-0 lg:pointer-events-auto ${open ? "translate-x-0" : "-translate-x-full pointer-events-none"}`}
        >
          <div className="hidden lg:flex items-center justify-between h-20 px-6 border-b border-sidebar-border">
            <BrandLogo to="/app" />
            {ThemeButton}
          </div>

          <nav className="p-3 space-y-1">
            <p className="px-3 pb-1 pt-2 text-[10px] font-black uppercase tracking-[0.2em] text-sidebar-foreground/60">
              Menu do painel
            </p>
            {links.map((l) => (
              <Link
                key={l.to}
                to={l.to as string}
                preload="intent"
                onClick={() => setOpen(false)}
                activeOptions={{ exact: l.exact }}
                activeProps={{ "data-active": "true" } as never}
                className="group flex items-center gap-3 px-3 py-2.5 rounded-xl border border-transparent text-sm font-semibold text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring transition-all min-h-[44px] data-[active=true]:border-sidebar-primary/20 data-[active=true]:bg-sidebar-primary/15 data-[active=true]:text-sidebar-primary"
              >
                <l.icon className="h-4 w-4 shrink-0" />
                {l.label}
              </Link>
            ))}
            <button
              onClick={handleSignOut}
              className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-semibold text-sidebar-foreground/60 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring transition-all min-h-[44px]"
            >
              <LogOut className="h-4 w-4 shrink-0" />
              Sair
            </button>
          </nav>
        </aside>

        <main className="flex-1 min-w-0">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-10 pt-6 pb-24 lg:py-10 lg:pb-10">
            {title && (
              <h1 className="text-3xl lg:text-4xl font-black tracking-tight text-foreground mb-6 animate-fade-in-up">
                {title}
              </h1>
            )}
            {children}
          </div>
        </main>
      </div>

      {/* Bottom tab bar (mobile) */}
      <nav
        aria-label="Navegação principal"
        className="lg:hidden fixed inset-x-0 bottom-0 z-40 border-t border-sidebar-border bg-sidebar text-sidebar-foreground pb-[env(safe-area-inset-bottom)] shadow-[0_-8px_32px_rgba(0,0,0,0.12)] dark:shadow-[0_-8px_32px_rgba(0,0,0,0.5)] [transform:translateZ(0)]"
      >
        <div className="grid grid-cols-5">
          {links
            .filter((l) =>
              ["/app", "/app/agendamentos", "/app/servicos", "/app/assinantes"].includes(l.to),
            )
            .map((l) => (
              <Link
                key={l.to}
                to={l.to as string}
                preload="intent"
                onClick={() => setOpen(false)}
                activeOptions={{ exact: l.exact }}
                activeProps={{ "data-active": "true" } as never}
                className="group flex flex-col items-center justify-center gap-1 min-h-[56px] py-1.5 text-[10px] font-medium text-sidebar-foreground/60 data-[active=true]:text-sidebar-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sidebar-ring"
              >
                <span className="grid place-items-center h-7 w-12 rounded-full transition-colors group-data-[active=true]:bg-sidebar-primary/15">
                  <l.icon className="h-[22px] w-[22px]" strokeWidth={2} />
                </span>
                {l.label}
              </Link>
            ))}
          <Button
            variant="ghost"
            aria-label="Abrir demais páginas"
            onClick={() => setOpen(true)}
            className="flex flex-col gap-1 min-h-14 h-auto py-1.5 text-[10px] text-sidebar-foreground/60 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sidebar-ring rounded-none"
          >
            <MoreHorizontal className="h-[22px] w-[22px]" />
            Mais
          </Button>
        </div>
      </nav>
    </div>
  );
}
