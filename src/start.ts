import { createStart, createCsrfMiddleware, createMiddleware } from "@tanstack/react-start";

import { renderErrorPage } from "./lib/error-page";
import { cspHeader, generateCspNonce, localSupabaseOrigin } from "./lib/csp";
import { attachSupabaseAuth } from "@/integrations/supabase/auth-attacher";

// Nonce CSP por requisição: nasce aqui, o router lê do contexto global
// (ssr.nonce carimba bootstrap/dehydration/HeadContent/Scripts e os
// scripts inline do __root) e o header volta na resposta HTML com o
// mesmo valor — script-src sem 'unsafe-inline' em produção.
// APP_ENABLE_CSP=0 desliga, =report emite Report-Only (ver lib/csp).
const cspNonceMiddleware = createMiddleware().server(async ({ next }) => {
  const cspNonce = generateCspNonce();
  const result = await next({ context: { cspNonce } });
  const response = result.response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("text/html")) return result;
  const header = cspHeader(process.env.APP_ENABLE_CSP, {
    nonce: cspNonce,
    localSupabaseOrigin: localSupabaseOrigin(process.env.SUPABASE_URL),
    dev: process.env.NODE_ENV !== "production",
  });
  if (!header) return result;
  const headers = new Headers(response.headers);
  headers.set(header[0], header[1]);
  return {
    ...result,
    response: new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    }),
  };
});

const errorMiddleware = createMiddleware().server(async ({ next }) => {
  try {
    return await next();
  } catch (error) {
    if (error != null && typeof error === "object" && "statusCode" in error) {
      throw error;
    }
    console.error(error);
    return new Response(renderErrorPage(), {
      status: 500,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }
});

// Start installs this automatically when src/start.ts is absent; defining the
// file opts out, so re-add it explicitly to keep server functions protected
// from cross-site requests.
const csrfMiddleware = createCsrfMiddleware({
  filter: (ctx) => ctx.handlerType === "serverFn",
});

export const startInstance = createStart(() => ({
  functionMiddleware: [attachSupabaseAuth],
  requestMiddleware: [cspNonceMiddleware, errorMiddleware, csrfMiddleware],
}));
