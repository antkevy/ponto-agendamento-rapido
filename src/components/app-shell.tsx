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

export function AppShell({ children, title }: { children: ReactNode; title?: string }) {
  const { user, loading } = useAuth();
  const router = useRouter();
  const { theme, toggle } = useTheme();
  const isMobile = useIsMobile();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!loading && !user) router.navigate({ to: "/entrar" });
  }, [loading, user, router]);

  async function handleSignOut() {
    await supabase.auth.signOut();
    router.navigate({ to: "/entrar" });
  }

  if (loading || !user) {
    return (
      <div className="min-h-screen grid place-items-center bg-background">
        <div className="skeleton h-6 w-40" />
      </div>
    );
  }

  const ThemeButton = (
    <button
      onClick={toggle}
      aria-label="Alternar tema"
      className="p-2 min-h-[44px] min-w-[44px] grid place-items-center rounded-md hover:bg-muted text-foreground"
    >
      {theme === "dark" ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
    </button>
  );

  return (
    <div className="min-h-screen bg-surface">
      {/* Mobile top bar */}
      <header className="lg:hidden sticky top-0 z-40 bg-background border-b border-border flex items-center justify-between px-4 h-14">
        <BrandLogo to="/app" size="sm" />
        <div className="flex items-center gap-1">
          {ThemeButton}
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
          className={`fixed lg:sticky top-14 lg:top-0 inset-x-0 lg:inset-auto bottom-0 lg:bottom-auto z-30 lg:h-screen w-3/5 max-w-72 lg:w-64 bg-sidebar border-r border-sidebar-border overflow-y-auto transition-transform duration-300 ease-in-out lg:translate-x-0 lg:pointer-events-auto ${open ? "translate-x-0" : "-translate-x-full pointer-events-none"}`}
        >
          <div className="hidden lg:flex items-center justify-between h-20 px-6 border-b border-sidebar-border">
            <BrandLogo to="/app" />
            {ThemeButton}
          </div>

          <nav className="p-3 space-y-1">
            {links.map((l) => (
              <Link
                key={l.to}
                to={l.to as string}
                onClick={() => setOpen(false)}
                activeOptions={{ exact: l.exact }}
                activeProps={{ "data-active": "true" } as never}
                className="group flex items-center gap-3 px-3 py-3 rounded-lg text-sm font-medium text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground transition-colors min-h-[44px] data-[active=true]:bg-sidebar-primary data-[active=true]:text-sidebar-primary-foreground data-[active=true]:shadow-sm"
              >
                <l.icon className="h-4 w-4" />
                {l.label}
              </Link>
            ))}
            <button
              onClick={handleSignOut}
              className="w-full flex items-center gap-3 px-3 py-3 rounded-lg text-sm font-medium text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground transition-colors min-h-[44px]"
            >
              <LogOut className="h-4 w-4" />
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
        className="lg:hidden fixed inset-x-0 bottom-0 z-40 bg-background border-t border-border pb-[env(safe-area-inset-bottom)] [transform:translateZ(0)]"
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
                onClick={() => setOpen(false)}
                activeOptions={{ exact: l.exact }}
                activeProps={{ "data-active": "true" } as never}
                className="group flex flex-col items-center justify-center gap-1 min-h-[56px] py-1.5 text-[10px] font-medium text-muted-foreground data-[active=true]:text-foreground"
              >
                <span className="grid place-items-center h-7 w-12 rounded-full transition-colors group-data-[active=true]:bg-accent/15">
                  <l.icon className="h-[22px] w-[22px]" strokeWidth={2} />
                </span>
                {l.label}
              </Link>
            ))}
          <Button
            variant="ghost"
            aria-label="Abrir demais páginas"
            onClick={() => setOpen(true)}
            className="flex flex-col gap-1 min-h-14 h-auto py-1.5 text-[10px] text-muted-foreground rounded-none"
          >
            <MoreHorizontal className="h-[22px] w-[22px]" />
            Mais
          </Button>
        </div>
      </nav>
    </div>
  );
}
