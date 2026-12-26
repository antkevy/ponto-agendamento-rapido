import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";
import { accessLog, auditLog } from "./lib/audit";
import { buildTooManyResponse, clientIp, GLOBAL_LIMIT, rateLimitRequest } from "./lib/rate-limit";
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
  stripeConfigStatus,
  StripeBillingError,
} from "./lib/stripe-billing.server";
import {
  handleClientSubscriptions,
  handleSubscriptionBenefits,
  handleSubscriptionBooking,
} from "./lib/subscription-booking.server";
import { handleTeamInvite, TeamError } from "./lib/team.server";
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
function withSecurityHeaders(response: Response): Response {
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
  // CSP: APP_ENABLE_CSP=1 força (enforcing); =0 desliga (kill-switch);
  // ausente/"report" = Report-Only por padrão, para coletar violações em
  // produção antes de forçar. 'unsafe-inline' em script cobre o bootstrap
  // inline do TanStack/Vite até haver nonce; Turnstile precisa de script+frame.
  const cspMode = process.env.APP_ENABLE_CSP;
  if (cspMode !== "0") {
    const csp = [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com",
      "style-src 'self' 'unsafe-inline'",
      "font-src 'self' data:",
      "img-src 'self' data: blob: https://*.supabase.co https://tile.openstreetmap.org",
      "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://nominatim.openstreetmap.org",
      "frame-src https://challenges.cloudflare.com https://*.stripe.com",
      "worker-src 'self' blob:",
      "object-src 'none'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "upgrade-insecure-requests",
    ].join("; ");
    headers.set(
      cspMode === "1" ? "content-security-policy" : "content-security-policy-report-only",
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
 * ou chamada ao Stripe. Por isolate, como o limiter global.
 */
const CREATION_LIMITS: Record<string, { scope: string; limit: number; windowMs: number }> = {
  "/api/booking/create": { scope: "booking-create", limit: 20, windowMs: 5 * 60_000 },
  "/api/subscriptions/book": { scope: "subscription-book", limit: 20, windowMs: 5 * 60_000 },
  "/api/deposit/checkout": { scope: "deposit-checkout", limit: 20, windowMs: 5 * 60_000 },
  "/api/store/checkout": { scope: "store-checkout", limit: 20, windowMs: 5 * 60_000 },
  "/api/store/coupon/validate": { scope: "coupon-validate", limit: 30, windowMs: 5 * 60_000 },
  "/api/stripe/checkout": { scope: "plan-checkout", limit: 20, windowMs: 5 * 60_000 },
  "/api/push/subscribe": { scope: "push-subscribe", limit: 20, windowMs: 5 * 60_000 },
  "/api/push/owner-subscribe": { scope: "push-owner-subscribe", limit: 20, windowMs: 5 * 60_000 },
  "/api/cashback/balance": { scope: "cashback-balance", limit: 30, windowMs: 5 * 60_000 },
};

function creationRateLimitResponse(request: Request, pathname: string): Response | null {
  const limit = CREATION_LIMITS[pathname];
  if (!limit) return null;
  const result = rateLimitRequest(request, limit);
  if (result.ok) return null;
  const response = jsonResponse(
    { error: "Muitas tentativas. Aguarde alguns minutos e tente novamente." },
    429,
  );
  response.headers.set("retry-after", String(Math.ceil(result.retryAfterMs / 1000)));
  return withSecurityHeaders(response);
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
        return withSecurityHeaders(await dispatchStripeRoute(request, url.pathname));
      }

      const limited = rateLimitRequest(request, GLOBAL_LIMIT);
      if (!limited.ok) {
        const response = withSecurityHeaders(buildTooManyResponse(limited.retryAfterMs));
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
        );
      }

      // Diagnóstico sem valores: ajuda a confirmar quais configurações chegaram.
      if (url.pathname === "/api/diagnostics") {
        return withSecurityHeaders(
          jsonResponse({
            ok: true,
            build: {
              VITE_SUPABASE_URL: Boolean(import.meta.env.VITE_SUPABASE_URL),
              VITE_SUPABASE_PUBLISHABLE_KEY: Boolean(import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY),
            },
            worker: {
              SUPABASE_URL: Boolean(process.env.SUPABASE_URL),
              SUPABASE_PUBLISHABLE_KEY: Boolean(process.env.SUPABASE_PUBLISHABLE_KEY),
              TURNSTILE_SITE_KEY: Boolean(process.env.TURNSTILE_SITE_KEY),
              TURNSTILE_SECRET_KEY: Boolean(process.env.TURNSTILE_SECRET_KEY),
              APP_SITE_URL: Boolean(process.env.APP_SITE_URL),
              APP_ENABLE_CSP: process.env.APP_ENABLE_CSP ?? "report",
              APP_DATA_ENCRYPTION_KEY: Boolean(process.env.APP_DATA_ENCRYPTION_KEY),
              VAPID_PRIVATE_KEY: Boolean(process.env.VAPID_PRIVATE_KEY),
              PUSH_CRON_SECRET: Boolean(process.env.PUSH_CRON_SECRET),
              LOGTAIL_SOURCE_TOKEN: Boolean(process.env.LOGTAIL_SOURCE_TOKEN),
              ...stripeConfigStatus(),
            },
          }),
        );
      }

      const creationLimited = creationRateLimitResponse(request, url.pathname);
      if (creationLimited) return creationLimited;

      if (url.pathname.startsWith("/api/booking/")) {
        return withSecurityHeaders(await dispatchBookingRoute(request, url.pathname));
      }

      if (
        url.pathname.startsWith("/api/stripe/") ||
        url.pathname.startsWith("/api/subscriptions/") ||
        // Sem este prefixo, /api/deposit/* caía no SSR (404 HTML) e o sinal
        // nunca abria; o handler já existia em dispatchStripeRoute.
        url.pathname.startsWith("/api/deposit/") ||
        url.pathname.startsWith("/api/store/")
      ) {
        return withSecurityHeaders(await dispatchStripeRoute(request, url.pathname));
      }

      if (url.pathname.startsWith("/api/saas/")) {
        try {
          return withSecurityHeaders(await handleSaas(request, url.pathname));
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
          );
        }
      }

      if (url.pathname.startsWith("/api/team/")) {
        return withSecurityHeaders(await dispatchTeamRoute(request, url.pathname));
      }

      if (url.pathname.startsWith("/api/platform-admin/")) {
        try {
          return withSecurityHeaders(await handlePlatformAdmin(request, url.pathname));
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
          );
        }
      }

      if (url.pathname === "/api/cashback/balance") {
        return withSecurityHeaders(await handleCashbackBalance(request));
      }

      if (url.pathname.startsWith("/api/push/")) {
        try {
          return withSecurityHeaders(await handlePushRoute(request, url.pathname));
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
          );
        }
      }

      // k-anonymity: recebe só 5 chars do SHA-1 e devolve os sufixos da faixa.
      if (url.pathname === "/api/password-check") {
        return withSecurityHeaders(await handlePasswordCheck(request));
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
      const final = withSecurityHeaders(normalized);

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
