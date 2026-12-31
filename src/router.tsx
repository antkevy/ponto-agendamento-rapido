import { QueryCache, QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { getGlobalStartContext } from "@tanstack/react-start";
import { routeTree } from "./routeTree.gen";
import { supabase } from "@/integrations/supabase/client";

function isAuthError(error: unknown): boolean {
  const e = (error ?? {}) as { status?: unknown; code?: unknown; message?: unknown };
  const status = Number(e.status ?? 0);
  if (status === 401) return true;
  if (String(e.code ?? "") === "401") return true;
  const message = String(e.message ?? "").toLowerCase();
  return message.includes("jwt expired") || message.includes("invalid jwt");
}

/**
 * Nonce CSP da requisição (middleware em src/start.ts). No cliente e
 * fora do ciclo de request (prerender/teste) não há contexto: undefined
 * e o framework não carimba nada — o HTML servido já veio carimbado.
 */
function cspNonceFromContext(): string | undefined {
  try {
    const context = getGlobalStartContext() as { cspNonce?: unknown } | undefined;
    if (typeof context?.cspNonce === "string") return context.cspNonce;
  } catch {
    // Sem contexto de request: cai para a meta do HTML servido.
  }
  // Cliente: o servidor emite <meta property="csp-nonce"> com o nonce da
  // requisição. Ler o mesmo valor evita mismatch de hidratação nos
  // scripts carimbados (servidor com nonce, cliente sem).
  if (typeof document !== "undefined") {
    return (
      document.querySelector('meta[property="csp-nonce"]')?.getAttribute("content") ?? undefined
    );
  }
  return undefined;
}

export const getRouter = () => {
  const queryClient = new QueryClient({
    queryCache: new QueryCache({
      onError: (error) => {
        if (isAuthError(error)) {
          void supabase.auth.signOut();
        }
      },
    }),
    defaultOptions: {
      queries: {
        // Dados de painel mudam pouco entre visitas: manter 30s frescos evita
        // refazer todas as queries a cada navegação (staleTime 0 = refetch em
        // toda montagem, que era o padrão e deixava o site "lento").
        staleTime: 30_000,
        gcTime: 5 * 60_000,
        refetchOnWindowFocus: false,
        retry: (failureCount, error) => {
          if (isAuthError(error)) return false;
          return failureCount < 2;
        },
        retryDelay: (attempt) => Math.min(1_000 * 2 ** attempt, 5_000),
      },
    },
  });

  const router = createRouter({
    routeTree,
    context: { queryClient },
    // Carimba nonce nos scripts/styles/links do framework (bootstrap,
    // dehydration, HeadContent, Scripts) e emite <meta csp-nonce>.
    ssr: { nonce: cspNonceFromContext() },
    scrollRestoration: true,
    // Landing/entrar: chunk da rota baixa no hover/focus/touchstart, não só
    // no clique. "intent" (não viewport/render) para não baixar tudo sempre
    // no mobile com dados móveis.
    defaultPreload: "intent",
    // Alinhado ao staleTime das queries: sem isso o prefetch em idle/intent
    // era considerado velho na hora e a aba refazia o trabalho ao abrir.
    defaultPreloadStaleTime: 30_000,
  });

  return router;
};
