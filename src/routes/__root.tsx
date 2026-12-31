import type { ErrorComponentProps } from "@tanstack/react-router";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";
import { Toaster } from "sonner";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { publicRuntimeEnvScript } from "../lib/runtime-env";
import { THEME_BOOT_SCRIPT } from "../lib/theme-boot";
import { supabase } from "../integrations/supabase/client";
import { installPendingScroll } from "../lib/scroll-to-pending";
import { OfflineBanner } from "../components/offline-banner";

// Links de convite/recuperação do Supabase Auth caem na Site URL (raiz)
// com os tokens no hash (#access_token=...&type=invite|recovery). Este
// script roda no <head>, antes do app e do cliente Supabase consumirem e
// limparem o hash: marca a sessão como "definindo senha" e leva para
// /entrar preservando o hash, onde o formulário de nova senha aparece.
// Sem token ou fora desses tipos, não faz nada (sessão normal intacta).
const AUTH_LINK_BOOT_SCRIPT = `try{var h=window.location.hash;if(h){var p=new URLSearchParams(h.slice(1));var t=p.get("type");if((t==="invite"||t==="recovery")&&p.get("access_token")){window.sessionStorage.setItem("agendai_recovering","1");if(window.location.pathname!=="/entrar"){window.location.replace("/entrar"+h);}}}}catch(e){}`;

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Página não encontrada</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          A página que você procura não existe ou foi movida.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Ir para home
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          Esta página não carregou
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Algo deu errado do nosso lado. Você pode tentar atualizar a página ou voltar para a home.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Tentar novamente
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Ir para home
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      {
        name: "viewport",
        content: "width=device-width, initial-scale=1, viewport-fit=cover",
      },
      { name: "google", content: "notranslate" },
      { title: "Zodyn — Agendamento online simples para o seu negócio" },
      {
        name: "description",
        content:
          "Plataforma brasileira de agendamento online. Deixe seus clientes marcarem horário 24h por dia, sem WhatsApp, sem confusão.",
      },
      { property: "og:title", content: "Zodyn — Agendamento online simples" },
      {
        property: "og:description",
        content: "Sua agenda online, sempre aberta. Menos mensagens, mais clientes.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "theme-color", content: "#881337" },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      { rel: "icon", type: "image/svg+xml", href: "/favicon.svg?v=pb" },
      { rel: "apple-touch-icon", href: "/favicon.svg?v=pb" },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  // Mesmo nonce do header CSP (middleware em src/start.ts via router):
  // sem ele, script-src sem 'unsafe-inline' bloquearia os boots abaixo.
  const nonce = useRouter().options.ssr?.nonce;
  return (
    <html lang="pt-BR" suppressHydrationWarning>
      <head>
        {/* Tema antes da folha de estilo e da primeira pintura: a página
            já nasce clara (fundo branco) ou escura, sem flash. O script
            mexe na classe do <html> antes do React, daí o
            suppressHydrationWarning acima. */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: AUTH_LINK_BOOT_SCRIPT }} />
        <HeadContent />
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: publicRuntimeEnvScript() }} />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function SessionSync() {
  const queryClient = useQueryClient();

  useEffect(() => {
    const { data: sub } = supabase.auth.onAuthStateChange((event) => {
      // Só em troca real de usuário. TOKEN_REFRESHED não muda dado nenhum e
      // invalidar tudo nele refazia TODAS as queries do app sem motivo.
      if (event === "SIGNED_IN") {
        void queryClient.invalidateQueries();
      }
    });
    return () => sub.subscription.unsubscribe();
  }, [queryClient]);

  return null;
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();

  // Erro de validação/Turnstile/campo pendente: rola até o item, foca e
  // destaca (principalmente mobile, onde o pendente fica fora da tela).
  useEffect(() => installPendingScroll(), []);

  return (
    <QueryClientProvider client={queryClient}>
      <SessionSync />
      {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
      <Outlet />
      <OfflineBanner />
      <Toaster position="top-center" richColors closeButton />
    </QueryClientProvider>
  );
}
