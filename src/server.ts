import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";
import { accessLog, auditLog } from "./lib/audit";
import {
  buildTooManyResponse,
  clientIp,
  GLOBAL_LIMIT,
  rateLimitRequest,
  rateLimitRequestDistributed,
} from "./lib/rate-limit";
import { setPublicRuntimeEnv } from "./lib/runtime-env";
import {
  handleDepositCheckout,
  handleCouponValidate,
  handleDepositStatus,
  handleProductOrderCheckout,
  handleProductOrderStatus,
  handlePublicStoreConfig,
  handleStripeCheckout,
  handleStripeCheckoutStatus,
  handleStripeConnectStart,
  handleStripeConnectStatus,
  handleStripePortalSession,
  handleStripePlatformWebhook,
  handleStripePublishPlans,
  handleStripeSubscriptionCancel,
  handleStripeWebhook,
  StripeBillingError,
} from "./lib/stripe-billing.server";
import {
  handleClientSubscriptions,
  handleSubscriptionBenefits,
  handleSubscriptionBooking,
} from "./lib/subscription-booking.server";
import { handleTeamAccept, handleTeamInvite, TeamError } from "./lib/team.server";
import { handlePublicBooking, PublicBookingError } from "./lib/public-booking.server";
import { handlePlatformAdmin, PlatformAdminError } from "./lib/platform-admin.server";
import { describeStripeError, handleSaas, SaasBillingError } from "./lib/saas-billing.server";
import { handlePushRoute, maybeRunRemindersOpportunistic, PushError } from "./lib/push.server";
import { handleCashbackBalance } from "./lib/cashback.server";

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(response: Response): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isH3SwallowedErrorBody(body)) return response;

  console.error(consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`));
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function isH3SwallowedErrorBody(body: string): boolean {
  try {
    const payload = JSON.parse(body) as {
      unhandled?: unknown;
      message?: unknown;
    };
    return payload.unhandled === true && payload.message === "HTTPError";
  } catch {
    return false;
  }
}

/**
 * Headers de segurança aplicados em toda resposta. O Cloudflare Workers já
 * entrega HTTPS de ponta a ponta (SSL automático); o HSTS garante que o
 * navegador só use HTTPS daqui em diante.
 */
function withSecurityHeaders(response: Response, pathname?: string): Response {
  const headers = new Headers(response.headers);
  headers.set("strict-transport-security", "max-age=31536000; includeSubDomains; preload");
  headers.set("x-content-type-options", "nosniff");
  headers.set("x-frame-options", "DENY");
  headers.set("referrer-policy", "strict-origin-when-cross-origin");
  headers.set("permissions-policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()");
  // COOP preservando popups abertos pelo app (WhatsApp/Stripe); COEP
  // require-corp NÃO é usado: bloquearia Turnstile e imagens do Storage
  // sem ganho (não há SharedArrayBuffer/cross-origin isolation no app).
  headers.set("cross-origin-opener-policy", "same-origin-allow-popups");
  headers.set("cross-origin-resource-policy", "same-site");
  // HTML (SSR) nunca deve ser cacheado por CDN/navegador compartilhado.
  const contentType = headers.get("content-type") ?? "";
  if (contentType.includes("text/html") && !headers.has("cache-control")) {
    headers.set("cache-control", "private, no-store");
  }
  // Área logada/admin/API nunca indexável (robots.txt é só pedido; o
  // header vale mesmo se a URL vazar para um buscador).
  if (
    pathname &&
    (pathname === "/app" ||
      pathname.startsWith("/app/") ||
      pathname === "/admin" ||
      pathname.startsWith("/admin/") ||
      pathname.startsWith("/api/"))
  ) {
    headers.set("x-robots-tag", "noindex, nofollow");
  }
  // CSP enforcing por padrão (auditoria 2026-12-27): diretivas conferidas
  // contra tudo que o app carrega — fontes self-hosted (@fontsource),
  // imagens só do Storage (signed URLs) + tiles OSM/ArcGIS do seletor de
  // localização, Turnstile script+frame, Stripe só frame (checkout é
  // redirect). APP_ENABLE_CSP=report volta a Report-Only; =0 é o
  // kill-switch imediato se algo quebrar em produção.
  // 'unsafe-inline' em script cobre o bootstrap inline do TanStack/Vite
  // até haver nonce.
  const cspMode = process.env.APP_ENABLE_CSP;
  if (cspMode !== "0") {
    // Dev/E2E: Supabase local (mock do Playwright em 127.0.0.1:54321)
    // precisa entrar no connect-src, senão o CSP enforcing bloqueia o
    // fetch antes do mock responder. Em produção SUPABASE_URL é
    // *.supabase.co (já liberado) e nada muda.
    let localSupabase = "";
    try {
      const supabaseUrl = new URL(process.env.SUPABASE_URL ?? "");
      if (["localhost", "127.0.0.1", "::1"].includes(supabaseUrl.hostname)) {
        localSupabase = ` ${supabaseUrl.origin}`;
      }
    } catch {
      // SUPABASE_URL ausente/inválida: CSP segue só com as origens fixas.
    }
    const csp = [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com",
      "style-src 'self' 'unsafe-inline'",
      "font-src 'self' data:",
      "img-src 'self' data: blob: https://*.supabase.co https://tile.openstreetmap.org https://server.arcgisonline.com",
      `connect-src 'self' https://*.supabase.co wss://*.supabase.co https://nominatim.openstreetmap.org${localSupabase}`,
      "frame-src https://challenges.cloudflare.com https://*.stripe.com",
      "worker-src 'self' blob:",
      "manifest-src 'self'",
      "media-src 'self' blob:",
      "object-src 'none'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "upgrade-insecure-requests",
    ].join("; ");
    headers.set(
      cspMode === "report" ? "content-security-policy-report-only" : "content-security-policy",
      csp,
    );
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/** Garante que secrets vindos das bindings do Cloudflare cheguem ao processo. */
function mergeWorkerEnv(env: unknown) {
  if (typeof process === "undefined" || !env || typeof env !== "object") return;
  const bindings = env as Record<string, string | undefined>;
  for (const key of [
    "LOGTAIL_SOURCE_TOKEN",
    "APP_DATA_ENCRYPTION_KEY",
    "APP_ENABLE_CSP",
    "APP_SITE_URL",
    "APP_ENV",
    "SUPABASE_URL",
    "SUPABASE_PUBLISHABLE_KEY",
    "SUPABASE_SERVICE_ROLE_KEY",
    "TURNSTILE_SITE_KEY",
    "TURNSTILE_SECRET_KEY",
    "STRIPE_SECRET_KEY",
    "STRIPE_WEBHOOK_SECRET",
    "STRIPE_PLATFORM_WEBHOOK_SECRET",
    "VAPID_PRIVATE_KEY",
    "VAPID_SUBJECT",
    "PUSH_CRON_SECRET",
  ]) {
    if (bindings[key] && !process.env[key]) process.env[key] = bindings[key];
  }
}

function waitUntil(ctx: unknown, promise: Promise<unknown>) {
  const c = ctx as { waitUntil?: (p: Promise<unknown>) => void } | undefined;
  if (c && typeof c.waitUntil === "function") {
    c.waitUntil(promise.catch(() => {}));
  }
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

/**
 * Proxy da API Pwned Passwords (HIBP). Nunca recebe a senha — apenas o prefixo
 * de 5 caracteres do SHA-1 — e devolve os sufixos para comparação no cliente.
 */
async function handlePasswordCheck(request: Request): Promise<Response> {
  const url = new URL(request.url);
  // Só serve a própria página do app: exige origem ou referência do mesmo site.
  const origin = request.headers.get("origin");
  const referer = request.headers.get("referer");
  const sameSite =
    origin === url.origin ||
    (!origin && !!referer && URL.canParse(referer) && new URL(referer).origin === url.origin);
  if (!sameSite) return jsonResponse({ suffixes: [] }, 403);
  if (request.method !== "GET") return jsonResponse({ suffixes: [] }, 405);

  const prefix = (url.searchParams.get("prefix") ?? "").toUpperCase();
  if (!/^[0-9A-F]{5}$/.test(prefix)) return jsonResponse({ suffixes: [] }, 400);

  try {
    const response = await fetch(`https://api.pwnedpasswords.com/range/${prefix}`, {
      headers: {
        "User-Agent": "Zodyn-Password-Check",
        "Add-Padding": "true",
      },
      // Cache no edge: a faixa é pública e muda pouco.
      cf: { cacheTtl: 86400, cacheEverything: true },
    } as RequestInit & { cf: { cacheTtl: number; cacheEverything: boolean } });

    if (!response.ok) return jsonResponse({ suffixes: [] }, 502);

    const suffixes = (await response.text())
      .split(/\r?\n/)
      .map((line) => line.split(":")[0]?.trim().toUpperCase())
      .filter((value): value is string => Boolean(value));

    const json = jsonResponse({ suffixes });
    json.headers.set("cache-control", "public, max-age=86400");
    return json;
  } catch {
    return jsonResponse({ suffixes: [] }, 502);
  }
}

/** Rotas internas da equipe (convite para a agenda compartilhada). */
async function dispatchTeamRoute(request: Request, pathname: string): Promise<Response> {
  try {
    switch (pathname) {
      case "/api/team/invite":
        return await handleTeamInvite(request);
      case "/api/team/accept":
        return await handleTeamAccept(request);
      default:
        return jsonResponse({ error: "not_found" }, 404);
    }
  } catch (error) {
    const known = error instanceof TeamError;
    const status = known ? error.status : 500;
    console.error("[team]", pathname, error);
    return jsonResponse(
      {
        error:
          known && status < 500
            ? error.message
            : "Serviço temporariamente indisponível. Tente novamente em instantes.",
      },
      status,
    );
  }
}

async function dispatchStripeRoute(request: Request, pathname: string): Promise<Response> {
  try {
    switch (pathname) {
      case "/api/stripe/connect/start":
        return await handleStripeConnectStart(request);
      case "/api/stripe/connect/status":
        return await handleStripeConnectStatus(request);
      case "/api/stripe/plans/publish":
        return await handleStripePublishPlans(request);
      case "/api/stripe/subscriptions/cancel":
        return await handleStripeSubscriptionCancel(request);
      case "/api/stripe/checkout":
        return await handleStripeCheckout(request);
      case "/api/deposit/checkout":
        return await handleDepositCheckout(request);
      case "/api/deposit/status":
        return await handleDepositStatus(request);
      case "/api/store/config":
        return await handlePublicStoreConfig(request);
      case "/api/store/coupon/validate":
        return await handleCouponValidate(request);
      case "/api/store/checkout":
        return await handleProductOrderCheckout(request);
      case "/api/store/status":
        return await handleProductOrderStatus(request);
      case "/api/stripe/portal":
        return await handleStripePortalSession(request);
      case "/api/stripe/checkout-status":
        return await handleStripeCheckoutStatus(request);
      case "/api/public/stripe/webhook":
      case "/api/stripe/webhook":
        return await handleStripeWebhook(request);
      case "/api/public/stripe/platform-webhook":
      case "/api/stripe/platform-webhook":
        return await handleStripePlatformWebhook(request);
      case "/api/subscriptions/benefits":
        return await handleSubscriptionBenefits(request);
      case "/api/subscriptions/book":
        return await handleSubscriptionBooking(request);
      case "/api/subscriptions/mine":
        return await handleClientSubscriptions(request);
      default:
        return jsonResponse({ error: "not_found" }, 404);
    }
  } catch (error) {
    // PublicBookingError: captcha/pausa/janela dos guards compartilhados
    // (depósito, benefício, checkout de plano).
    const known = error instanceof StripeBillingError || error instanceof PublicBookingError;
    const status = known ? error.status : 500;
    console.error("[stripe]", pathname, error);
    // Nunca devolve detalhe interno. 5xx recebe mensagem genérica e clara.
    // Erro conhecido tem mensagem curada e acionável (ex.: permissão da
    // chave Stripe) — preservar mesmo em 5xx. Só o desconhecido é genérico.
    const message = known
      ? error.message
      : status >= 500
        ? "Serviço temporariamente indisponível. Tente novamente em instantes."
        : "Não foi possível concluir a solicitação.";
    return jsonResponse({ error: message }, status);
  }
}

/**
 * Rate limit específico dos caminhos públicos de criação (agendamento
 * avulso/com benefício, sinal, assinatura de plano): captcha é a barreira
 * principal; isto corta loop automatizado por IP antes de qualquer escrita
 * ou chamada ao Stripe. Teto distribuído no Postgres com fallback
 * local por isolate (ver rate-limit.ts).
 */
const CREATION_LIMITS: Record<string, { scope: string; limit: number; windowMs: number }> = {
  "/api/booking/create": { scope: "booking-create", limit: 20, windowMs: 5 * 60_000 },
  "/api/subscriptions/book": { scope: "subscription-book", limit: 20, windowMs: 5 * 60_000 },
  "/api/deposit/checkout": { scope: "deposit-checkout", limit: 20, windowMs: 5 * 60_000 },
  "/api/store/checkout": { scope: "store-checkout", limit: 20, windowMs: 5 * 60_000 },
  "/api/store/coupon/validate": { scope: "coupon-validate", limit: 30, windowMs: 5 * 60_000 },
  "/api/stripe/checkout": { scope: "plan-checkout", limit: 20, windowMs: 5 * 60_000 },
  // Portal do assinante valida código de 6 dígitos: limite apertado
  // contra força bruta (captcha também é exigido no handler).
  "/api/stripe/portal": { scope: "plan-portal", limit: 10, windowMs: 5 * 60_000 },
  "/api/saas/checkout": { scope: "saas-checkout", limit: 10, windowMs: 5 * 60_000 },
  "/api/saas/portal": { scope: "saas-portal", limit: 10, windowMs: 5 * 60_000 },
  "/api/subscriptions/mine": { scope: "subscriptions-mine", limit: 20, windowMs: 5 * 60_000 },
  "/api/subscriptions/benefits": {
    scope: "subscription-benefits",
    limit: 20,
    windowMs: 5 * 60_000,
  },
  "/api/push/subscribe": { scope: "push-subscribe", limit: 20, windowMs: 5 * 60_000 },
  "/api/push/owner-subscribe": { scope: "push-owner-subscribe", limit: 20, windowMs: 5 * 60_000 },
  "/api/cashback/balance": { scope: "cashback-balance", limit: 15, windowMs: 5 * 60_000 },
  "/api/team/invite": { scope: "team-invite", limit: 20, windowMs: 5 * 60_000 },
  // Token de convite: limite apertado contra força bruta.
  "/api/team/accept": { scope: "team-accept", limit: 10, windowMs: 5 * 60_000 },
};

async function creationRateLimitResponse(
  request: Request,
  pathname: string,
): Promise<Response | null> {
  const limit = CREATION_LIMITS[pathname];
  if (!limit) return null;
  // Teto distribuído no Postgres (fallback local sem a migração): o
  // limiter por isolate sozinho multiplica o limite entre PoPs.
  const result = await rateLimitRequestDistributed(request, limit);
  if (result.ok) return null;
  const response = jsonResponse(
    { error: "Muitas tentativas. Aguarde alguns minutos e tente novamente." },
    429,
  );
  response.headers.set("retry-after", String(Math.ceil(result.retryAfterMs / 1000)));
  return withSecurityHeaders(response, pathname);
}

async function dispatchBookingRoute(request: Request, pathname: string): Promise<Response> {
  try {
    switch (pathname) {
      case "/api/booking/create":
        return await handlePublicBooking(request);
      default:
        return jsonResponse({ error: "not_found" }, 404);
    }
  } catch (error) {
    const known = error instanceof PublicBookingError;
    const status = known ? error.status : 500;
    console.error("[booking]", pathname, error);
    return jsonResponse(
      {
        // 503 do captcha indisponível é mensagem segura p/ o cliente;
        // outro 5xx (config/interno) vira genérico, como nas demais rotas.
        error:
          known && (status < 500 || status === 503)
            ? error.message
            : "Não foi possível confirmar o agendamento. Tente novamente.",
      },
      status,
    );
  }
}

export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    mergeWorkerEnv(env);
    // Expose only public values to SSR and to the browser (via __root.tsx).
    setPublicRuntimeEnv({
      SUPABASE_URL: process.env.SUPABASE_URL ?? null,
      SUPABASE_PUBLISHABLE_KEY: process.env.SUPABASE_PUBLISHABLE_KEY ?? null,
      TURNSTILE_SITE_KEY: process.env.TURNSTILE_SITE_KEY ?? null,
    });
    const startedAt = performance.now();

    try {
      const url = new URL(request.url);

      // Webhooks Stripe verificam assinatura própria e não devem compartilhar
      // o limitador por IP do Worker (Stripe dispara de vários IPs). Há um
      // endpoint por escopo: contas conectadas e conta da plataforma.
      if (
        url.pathname === "/api/public/stripe/webhook" ||
        url.pathname === "/api/public/stripe/platform-webhook" ||
        url.pathname === "/api/stripe/webhook" ||
        url.pathname === "/api/stripe/platform-webhook"
      ) {
        return withSecurityHeaders(await dispatchStripeRoute(request, url.pathname), url.pathname);
      }

      const limited = rateLimitRequest(request, GLOBAL_LIMIT);
      if (!limited.ok) {
        const response = withSecurityHeaders(
          buildTooManyResponse(limited.retryAfterMs),
          url.pathname,
        );
        waitUntil(
          ctx,
          auditLog("http.rate_limited", "warn", {
            path: url.pathname,
            h_ip: clientIp(request),
            retry_after_ms: limited.retryAfterMs,
          }),
        );
        return response;
      }

      // Config pública necessária no navegador. A site key do Turnstile não é
      // sensível, então pode vir de um secret do Worker quando não há .env.
      if (url.pathname === "/api/site-config") {
        return withSecurityHeaders(
          jsonResponse({
            turnstileSiteKey: process.env.TURNSTILE_SITE_KEY ?? null,
          }),
          url.pathname,
        );
      }

      // Diagnóstico fechado ao público: mesmo só com booleanos, ele
      // mapeava quais secrets existem no Worker para qualquer visitante.
      // Conferência de configuração é pelo painel do Lovable/Supabase.
      if (url.pathname === "/api/diagnostics") {
        return withSecurityHeaders(jsonResponse({ error: "not_found" }, 404), url.pathname);
      }

      const creationLimited = await creationRateLimitResponse(request, url.pathname);
      if (creationLimited) return creationLimited;

      if (url.pathname.startsWith("/api/booking/")) {
        return withSecurityHeaders(await dispatchBookingRoute(request, url.pathname), url.pathname);
      }

      if (
        url.pathname.startsWith("/api/stripe/") ||
        url.pathname.startsWith("/api/subscriptions/") ||
        // Sem este prefixo, /api/deposit/* caía no SSR (404 HTML) e o sinal
        // nunca abria; o handler já existia em dispatchStripeRoute.
        url.pathname.startsWith("/api/deposit/") ||
        url.pathname.startsWith("/api/store/")
      ) {
        return withSecurityHeaders(await dispatchStripeRoute(request, url.pathname), url.pathname);
      }

      if (url.pathname.startsWith("/api/saas/")) {
        try {
          return withSecurityHeaders(await handleSaas(request, url.pathname), url.pathname);
        } catch (error) {
          const known = error instanceof SaasBillingError;
          const status = known ? error.status : 500;
          // Log estruturado (tipo/código/status/param da Stripe), sem segredo.
          console.error(
            "[saas]",
            url.pathname,
            JSON.stringify({
              ...describeStripeError(error),
              name: error instanceof Error ? error.name : undefined,
            }),
          );
          return withSecurityHeaders(
            jsonResponse(
              {
                error:
                  known && (status < 500 || error.expose)
                    ? error.message
                    : "Serviço temporariamente indisponível. Tente novamente em instantes.",
              },
              status,
            ),
            url.pathname,
          );
        }
      }

      if (url.pathname.startsWith("/api/team/")) {
        return withSecurityHeaders(await dispatchTeamRoute(request, url.pathname), url.pathname);
      }

      if (url.pathname.startsWith("/api/platform-admin/")) {
        try {
          return withSecurityHeaders(
            await handlePlatformAdmin(request, url.pathname),
            url.pathname,
          );
        } catch (error) {
          const known = error instanceof PlatformAdminError;
          const status = known ? error.status : 500;
          console.error("[platform-admin]", url.pathname, error);
          return withSecurityHeaders(
            jsonResponse(
              {
                error:
                  known && status < 500
                    ? error.message
                    : "Serviço temporariamente indisponível. Tente novamente em instantes.",
              },
              status,
            ),
            url.pathname,
          );
        }
      }

      if (url.pathname === "/api/cashback/balance") {
        return withSecurityHeaders(await handleCashbackBalance(request), url.pathname);
      }

      if (url.pathname.startsWith("/api/push/")) {
        try {
          return withSecurityHeaders(await handlePushRoute(request, url.pathname), url.pathname);
        } catch (error) {
          const known = error instanceof PushError;
          const status = known ? error.status : 500;
          console.error("[push]", url.pathname, error);
          return withSecurityHeaders(
            jsonResponse(
              {
                error: known
                  ? error.message
                  : "Notificações indisponíveis no momento. Tente novamente.",
              },
              status,
            ),
            url.pathname,
          );
        }
      }

      // k-anonymity: recebe só 5 chars do SHA-1 e devolve os sufixos da faixa.
      if (url.pathname === "/api/password-check") {
        return withSecurityHeaders(await handlePasswordCheck(request), url.pathname);
      }

      // Lembrete push oportunista (best-effort, throttle interno de
      // 10 min): visitas à página pública disparam a janela ~1h antes.
      // Pontualidade garantida vem do cron externo em
      // POST /api/push/reminders/run.
      if (request.method === "GET" && url.pathname.startsWith("/p/")) {
        waitUntil(ctx, maybeRunRemindersOpportunistic());
      }

      const handler = await getServerEntry();
      const response = await handler.fetch(request, env, ctx);
      const normalized = await normalizeCatastrophicSsrResponse(response);
      const final = withSecurityHeaders(normalized, url.pathname);

      waitUntil(
        ctx,
        accessLog(request, final, {
          durationMs: performance.now() - startedAt,
          ip: clientIp(request),
        }),
      );
      return final;
    } catch (error) {
      console.error(error);
      return withSecurityHeaders(
        new Response(renderErrorPage(), {
          status: 500,
          headers: { "content-type": "text/html; charset=utf-8" },
        }),
      );
    }
  },
};
