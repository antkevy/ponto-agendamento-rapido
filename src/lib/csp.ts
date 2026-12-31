/**
 * CSP com nonce por requisição (fase 1, sem 'strict-dynamic').
 *
 * O nonce nasce no middleware de request (src/start.ts), carimba os
 * scripts inline do SSR (router ssr.nonce + __root) e volta no header
 * da resposta HTML. Respostas sem nonce (API, página de erro estática)
 * recebem a mesma política sem 'unsafe-inline' em script-src: nenhuma
 * delas tem script inline. Em dev, o Vite/HMR injeta inline, então
 * script-src mantém 'unsafe-inline' só fora de produção.
 *
 * style-src mantém 'unsafe-inline' de propósito: nonce não cobre
 * atributo style="" (usado em vários componentes) nem o <style> que
 * Radix/Sonner injetam em runtime. Risco de style inline é muito menor
 * que o de script; remover quebraria o layout.
 *
 * APP_ENABLE_CSP=0 é o kill-switch; =report volta a Report-Only.
 */

const NONCE_PATTERN = /^[A-Za-z0-9+/=_-]+$/;

/** 16 bytes de entropia, base64 — imprevisível e único por requisição. */
export function generateCspNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/**
 * Origem do Supabase local (dev/E2E, mock em 127.0.0.1:54321) para o
 * connect-src; em produção SUPABASE_URL é *.supabase.co, já liberado.
 */
export function localSupabaseOrigin(supabaseUrl: string | undefined): string | undefined {
  try {
    const url = new URL(supabaseUrl ?? "");
    return ["localhost", "127.0.0.1", "::1"].includes(url.hostname) ? url.origin : undefined;
  } catch {
    return undefined;
  }
}

export function buildContentSecurityPolicy(options: {
  nonce?: string;
  /** Origem do Supabase local (dev/E2E), liberada no connect-src. */
  localSupabaseOrigin?: string;
  /** Dev/HMR do Vite injeta script inline: mantém 'unsafe-inline'. */
  dev?: boolean;
}): string {
  const { nonce, localSupabaseOrigin, dev } = options;
  // Nonce fora do alfabeto base64 nunca entra no header (anti-injeção);
  // nesse caso a política sai sem nonce, não com valor arbitrário.
  const validNonce = nonce && NONCE_PATTERN.test(nonce) ? nonce : undefined;
  const scriptSrc = dev
    ? "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com"
    : validNonce
      ? `script-src 'self' 'nonce-${validNonce}' https://challenges.cloudflare.com`
      : "script-src 'self' https://challenges.cloudflare.com";
  return [
    "default-src 'self'",
    scriptSrc,
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    "img-src 'self' data: blob: https://*.supabase.co https://tile.openstreetmap.org https://server.arcgisonline.com",
    `connect-src 'self' https://*.supabase.co wss://*.supabase.co https://nominatim.openstreetmap.org${localSupabaseOrigin ? ` ${localSupabaseOrigin}` : ""}`,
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
}

/**
 * Header CSP conforme o modo: "0" desliga (kill-switch), "report"
 * emite Report-Only, qualquer outro valor (inclusive ausente) é
 * enforcing.
 */
export function cspHeader(
  mode: string | undefined,
  options: Parameters<typeof buildContentSecurityPolicy>[0],
): [name: string, value: string] | null {
  if (mode === "0") return null;
  return [
    mode === "report" ? "content-security-policy-report-only" : "content-security-policy",
    buildContentSecurityPolicy(options),
  ];
}
