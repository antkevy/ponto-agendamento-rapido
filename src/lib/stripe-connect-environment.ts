/**
 * Conta Connect criada em outro ambiente Stripe (teste/sandbox) não existe
 * para a chave live — e vice-versa. O retrieve responde resource_missing /
 * "No such account" ou, com chave restrita live sobre conta sandbox,
 * 403 account_invalid (StripePermissionError). Isso não é falta de
 * permissão na chave: é reconexão pendente.
 */
export type StripeKeyMode = "live" | "test" | "unknown";

export function stripeKeyMode(key: string | undefined): StripeKeyMode {
  if (!key) return "unknown";
  if (key.startsWith("sk_live_") || key.startsWith("rk_live_")) return "live";
  if (key.startsWith("sk_test_") || key.startsWith("rk_test_")) return "test";
  return "unknown";
}

type StripeErrorLike = {
  code?: unknown;
  statusCode?: unknown;
  status?: unknown;
  message?: unknown;
  requestId?: unknown;
  param?: unknown;
  raw?: { code?: unknown; message?: unknown; requestId?: unknown; param?: unknown };
};

export function isStripeAccountEnvironmentMismatch(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as StripeErrorLike;
  const code = typeof err.code === "string" ? err.code : err.raw?.code;
  const message =
    typeof err.message === "string"
      ? err.message
      : typeof err.raw?.message === "string"
        ? err.raw.message
        : "";
  const status = typeof err.statusCode === "number" ? err.statusCode : err.status;
  if (/no such account/i.test(message)) return true;
  if (code === "account_invalid") return true;
  return code === "resource_missing" && (status === 404 || /account/i.test(message));
}

/**
 * Retrieve da conta salva: o único parâmetro é o id. A Stripe responde
 * 400/403/404 quando essa conta não existe para a chave atual (ex.:
 * conta sandbox consultada com chave live restrita: 403 account_invalid
 * numa tentativa, 400 invalid_request noutra). Nesse caminho específico
 * é mismatch de ambiente — reconectar —, não erro de parâmetro nosso.
 */
export function isStripeAccountRetrieveMismatch(error: unknown): boolean {
  if (isStripeAccountEnvironmentMismatch(error)) return true;
  if (!error || typeof error !== "object") return false;
  const err = error as StripeErrorLike;
  const status = typeof err.statusCode === "number" ? err.statusCode : err.status;
  return status === 400 || status === 403 || status === 404;
}

export function environmentMismatchMessage(mode: StripeKeyMode): string {
  return mode === "live"
    ? "Sua conta Stripe foi criada no ambiente de teste. Conecte novamente para criar a conta real e receber pagamentos."
    : "Sua conta Stripe foi criada em outro ambiente. Conecte novamente para continuar.";
}

/**
 * Chave restrita sem permissão para contas Connect: a Stripe responde
 * 403 permission_error. Sem traduzir, o dono só vê "tente mais tarde"
 * para sempre, sem saber que precisa liberar a permissão na chave.
 */
export function isStripePermissionError(error: unknown): boolean {
  if (isStripeAccountEnvironmentMismatch(error)) return false;
  if (!error || typeof error !== "object") return false;
  const err = error as StripeErrorLike & { type?: unknown; raw?: { type?: unknown } };
  const type = typeof err.type === "string" ? err.type : err.raw?.type;
  const status = typeof err.statusCode === "number" ? err.statusCode : err.status;
  return type === "permission_error" || status === 403;
}

/** Código + request id da Stripe (sem segredo) para diagnosticar na tela. */
export function stripeErrorDetail(error: unknown): string {
  if (!error || typeof error !== "object") return "";
  const err = error as StripeErrorLike & { type?: unknown; raw?: { type?: unknown } };
  const parts: string[] = [];
  const status = typeof err.statusCode === "number" ? err.statusCode : err.status;
  if (typeof status === "number") parts.push(String(status));
  const code = typeof err.code === "string" ? err.code : err.raw?.code;
  if (typeof code === "string" && /^[a-z0-9_]+$/i.test(code) && !/^(rk|sk)_/i.test(code))
    parts.push(code);
  const type = typeof err.type === "string" ? err.type : err.raw?.type;
  if (typeof type === "string" && /^[a-z0-9_]+$/i.test(type) && type !== code) parts.push(type);
  const req = typeof err.requestId === "string" ? err.requestId : err.raw?.requestId;
  if (typeof req === "string" && /^req_[A-Za-z0-9]+$/.test(req)) parts.push(req);
  const param = typeof err.param === "string" ? err.param : err.raw?.param;
  if (typeof param === "string" && /^[a-z0-9_.[\]]+$/i.test(param)) parts.push(`param: ${param}`);
  const rawMessage =
    typeof err.message === "string"
      ? err.message
      : typeof err.raw?.message === "string"
        ? err.raw.message
        : "";
  const message = rawMessage
    .replace(/\b(?:rk|sk)_(?:live|test)_[A-Za-z0-9]+/g, "[chave]")
    .replace(/\bacct_[A-Za-z0-9]+/g, "[conta]")
    .trim()
    .slice(0, 240);
  if (message && (typeof status === "number" || typeof type === "string"))
    parts.push(`"${message}"`);
  return parts.length ? ` (Stripe: ${parts.join(", ")})` : "";
}

export function stripePermissionMessage(error?: unknown): string {
  // O fluxo Connect usa a API v1 (/v1/accounts e /v1/account_links):
  // a chave restrita não oferece Escrita em "Accounts v2", mas oferece
  // Accounts/Account Links (v1) em Escrita.
  return (
    "A chave Stripe da Zodyn está sem permissão para contas Connect. No painel da Stripe (Desenvolvedores > Chaves de API), edite a chave restrita e libere Accounts e Account Links em Escrita. Depois toque em Tentar de novo." +
    stripeErrorDetail(error)
  );
}

/** Mensagem acionável (sem detalhe interno) para falha ao falar com a Stripe. */
export function stripeConnectErrorMessage(error: unknown): string {
  if (isStripeAccountEnvironmentMismatch(error)) {
    return environmentMismatchMessage("unknown") + stripeErrorDetail(error);
  }
  if (isStripePermissionError(error)) return stripePermissionMessage(error);
  const err = (error ?? {}) as StripeErrorLike & { type?: unknown };
  const status = typeof err.statusCode === "number" ? err.statusCode : err.status;
  const code = typeof err.code === "string" ? err.code : err.raw?.code;
  if (status === 401 || code === "api_key_expired" || err.type === "authentication_error") {
    return (
      "A chave Stripe da Zodyn é inválida ou expirou. Gere uma nova chave restrita no painel da Stripe, atualize o secret STRIPE_SECRET_KEY e tente de novo." +
      stripeErrorDetail(error)
    );
  }
  if (status === 429 || err.type === "rate_limit_error") {
    return (
      "A Stripe limitou as consultas por alguns instantes. Aguarde um minuto e toque em Tentar de novo." +
      stripeErrorDetail(error)
    );
  }
  if (err.type === "api_connection_error" || err.type === "api_error") {
    return (
      "A Stripe não respondeu à consulta. Toque em Tentar de novo; se persistir, verifique o status da Stripe." +
      stripeErrorDetail(error)
    );
  }
  return (
    "A Stripe recusou a consulta da conta Connect. Toque em Tentar de novo; se persistir, confira as permissões Accounts e Account Links (Escrita) da chave restrita no painel da Stripe." +
    stripeErrorDetail(error)
  );
}

// ---------------------------------------------------------------------------
// Trava de modo (auditoria 18 brechas, item 10/prioridade 7): produção tem
// que ser live. Chave de teste (sk_test_/rk_test_) em produção recusava nada
// e rodava silenciosa — checkout "funcionava" sem cobrar de verdade.
//
// Como detecta produção (sinais que o código já tinha + hostname):
// - o mesmo sinal do captcha (public-booking.server.ts): build de produção
//   (import.meta.env.PROD) ou NODE_ENV=production;
// - hostname local (localhost/127.0.0.1/::1/*.localhost/*.local) NUNCA é
//   produção: dev local e preview local com chave sandbox seguem livres,
//   mesmo com build PROD;
// - APP_ENV explícito manda nos dois sentidos (production/prod/live liga;
//   development/dev/test/sandbox/staging/preview desliga — ex.: preview
//   público de sandbox), mas não vence hostname local.
// Sem sinal nenhum (build dev fora de localhost, ex.: LAN) = não produção:
// sandbox legítimo de desenvolvimento não quebra.
// ---------------------------------------------------------------------------

export type StripeRuntimeSignals = {
  buildProd?: boolean;
  nodeEnv?: string | undefined;
  hostname?: string | null | undefined;
  appEnv?: string | undefined;
};

export function isLocalHostname(hostname: string | null | undefined): boolean {
  if (!hostname) return false;
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host === "::1" ||
    /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)
  );
}

export function isProductionRuntime(signals: StripeRuntimeSignals): boolean {
  if (isLocalHostname(signals.hostname)) return false;
  const appEnv = (signals.appEnv ?? "").trim().toLowerCase();
  if (["production", "prod", "live"].includes(appEnv)) return true;
  if (["development", "dev", "test", "sandbox", "staging", "preview"].includes(appEnv)) {
    return false;
  }
  return signals.buildProd === true || signals.nodeEnv === "production";
}

/** true = chave de teste rodando em produção: cobrança deve ser recusada. */
export function stripeModeLockActive(
  key: string | undefined,
  signals: StripeRuntimeSignals,
): boolean {
  return stripeKeyMode(key) === "test" && isProductionRuntime(signals);
}

export const STRIPE_TEST_MODE_IN_PRODUCTION_MESSAGE =
  "Pagamentos indisponíveis: a Stripe está configurada em modo de teste em produção, então nenhuma cobrança real seria feita. Troque STRIPE_SECRET_KEY pela chave live (sk_live_/rk_live_) nos secrets do Worker e tente de novo.";

/**
 * livemode esperado dos objetos/eventos neste runtime: produção sempre
 * live (mesmo se a chave for de teste — é a trava), fora dela o modo da
 * chave. Chave de formato desconhecido fora de produção = null (não dá
 * para provar divergência; não descarta nada por palpite).
 */
export function expectedStripeLivemode(
  key: string | undefined,
  signals: StripeRuntimeSignals,
): boolean | null {
  if (isProductionRuntime(signals)) return true;
  const mode = stripeKeyMode(key);
  if (mode === "live") return true;
  if (mode === "test") return false;
  return null;
}

/** Só divergência provada (livemode booleano ≠ esperado conhecido). */
export function isStripeLivemodeMismatch(
  livemode: unknown,
  key: string | undefined,
  signals: StripeRuntimeSignals,
): boolean {
  const expected = expectedStripeLivemode(key, signals);
  return expected !== null && typeof livemode === "boolean" && livemode !== expected;
}

/**
 * Recurso não existe para a chave/conta atual (ex.: product/price criado
 * no sandbox, chave agora live): code resource_missing da Stripe, ou 404
 * "No such ...". Erro transitório (rede, 5xx, 429, 401/403) NÃO é isto —
 * quem chama não pode limpar ID válido por causa dele.
 */
export function isStripeResourceMissing(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as StripeErrorLike;
  const code = typeof err.code === "string" ? err.code : err.raw?.code;
  if (code === "resource_missing") return true;
  const message =
    typeof err.message === "string"
      ? err.message
      : typeof err.raw?.message === "string"
        ? err.raw.message
        : "";
  const status = typeof err.statusCode === "number" ? err.statusCode : err.status;
  return status === 404 && /no such/i.test(message);
}
