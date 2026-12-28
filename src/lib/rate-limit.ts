/**
 * Rate limiting por IP no Worker (Cloudflare). Janela deslizante em memória.
 *
 * Importante: o deploy é Cloudflare Workers, então este limiter roda por
 * isolate. Para um limite distribuído (por usuário/IP de verdade, incluindo o
 * login que vai direto ao Supabase em `/auth/v1/token`), configure regras de
 * "Rate limiting" no dashboard do Cloudflare. Este módulo protege o SSR e as
 * rotas que passam pelo Worker.
 */

type Bucket = { count: number; windowStart: number };

const store = new Map<string, Bucket>();
const MAX_BUCKETS = 10_000;

export type RateLimitOptions = {
  /** Chave da política (ex.: "global", "auth"). */
  scope?: string;
  limit: number;
  windowMs: number;
};

export function clientIp(request: Request): string {
  // `cf-connecting-ip` é definido pela Cloudflare e não pode ser forjado pelo
  // cliente quando o Worker está atrás do proxy. `x-forwarded-for` é
  // controlável pelo chamador, então nunca é usado como chave de rate limit.
  const cf = request.headers.get("cf-connecting-ip")?.trim() ?? "";
  if (/^[0-9a-fA-F:.]{7,45}$/.test(cf)) return cf;
  return "unknown";
}

function pruneIfNeeded(now: number) {
  if (store.size < MAX_BUCKETS) return;
  for (const [key, bucket] of store) {
    if (now - bucket.windowStart >= 60_000) store.delete(key);
  }
}

export function rateLimit(
  key: string,
  { limit, windowMs }: Omit<RateLimitOptions, "scope">,
): { ok: boolean; retryAfterMs: number } {
  const now = Date.now();
  pruneIfNeeded(now);
  const bucket = store.get(key);
  if (!bucket || now - bucket.windowStart >= windowMs) {
    store.set(key, { count: 1, windowStart: now });
    return { ok: true, retryAfterMs: 0 };
  }
  if (bucket.count >= limit) {
    return { ok: false, retryAfterMs: windowMs - (now - bucket.windowStart) };
  }
  bucket.count += 1;
  return { ok: true, retryAfterMs: 0 };
}

export function rateLimitRequest(
  request: Request,
  { scope = "global", ...rest }: RateLimitOptions,
): { ok: boolean; retryAfterMs: number } {
  return rateLimit(`${clientIp(request)}:${scope}`, rest);
}

/** Limites padrão — generosos para não quebrar carregamento de página. */
export const GLOBAL_LIMIT = { scope: "global", limit: 600, windowMs: 60_000 } as const;

export function buildTooManyResponse(retryAfterMs: number): Response {
  return new Response(JSON.stringify({ error: "Too many requests. Please try again shortly." }), {
    status: 429,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "retry-after": String(Math.ceil(retryAfterMs / 1000)),
    },
  });
}

// ---------------------------------------------------------------------------
// Limite distribuído (sem infra nova): bucket atômico no Postgres do
// Supabase que já existe (RPC rate_limit_hit, migração
// 20261228020000). O limiter em memória é por isolate — atacante
// distribuído entre isolates/PoPs multiplica o teto; o bucket no banco
// é o teto real para as rotas sensíveis de criação.
//
// Degradação: migração ainda não aplicada, env ausente, timeout ou erro
// => vale só o limiter local (nunca quebra a rota, nunca libera além do
// teto local). Circuit-breaker de 60s evita pagar o timeout a cada
// request enquanto a RPC não existe. A chave gravada é SHA-256 de
// escopo+IP: nenhum IP cru fica no banco.
// ---------------------------------------------------------------------------

let distributedUnavailableUntil = 0;

async function hashedRateLimitKey(scope: string, ip: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${scope}:${ip}`));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function rateLimitRequestDistributed(
  request: Request,
  options: RateLimitOptions,
): Promise<{ ok: boolean; retryAfterMs: number }> {
  const local = rateLimitRequest(request, options);
  if (!local.ok) return local;

  const base = typeof process === "undefined" ? undefined : process.env.SUPABASE_URL;
  const key = typeof process === "undefined" ? undefined : process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key || Date.now() < distributedUnavailableUntil) return local;

  try {
    const headers: Record<string, string> = {
      apikey: key,
      "content-type": "application/json",
    };
    if (!key.startsWith("sb_secret_") && !key.startsWith("sb_publishable_")) {
      headers.authorization = `Bearer ${key}`;
    }
    const response = await fetch(`${base.replace(/\/$/, "")}/rest/v1/rpc/rate_limit_hit`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        p_key: await hashedRateLimitKey(options.scope ?? "global", clientIp(request)),
        p_limit: options.limit,
        p_window_ms: options.windowMs,
      }),
      signal: AbortSignal.timeout(1500),
    });
    if (!response.ok) throw new Error(`rate_limit_hit ${response.status}`);
    const rows = (await response.json()) as Array<{
      allowed?: boolean;
      retry_after_ms?: number;
    }>;
    const row = Array.isArray(rows) ? rows[0] : undefined;
    if (!row || typeof row.allowed !== "boolean") throw new Error("rate_limit_hit shape");
    return row.allowed
      ? { ok: true, retryAfterMs: 0 }
      : { ok: false, retryAfterMs: Math.max(1000, Number(row.retry_after_ms ?? options.windowMs)) };
  } catch {
    distributedUnavailableUntil = Date.now() + 60_000;
    return local;
  }
}
