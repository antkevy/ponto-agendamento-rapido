/**
 * Endpoints Stripe somente no Worker.
 *
 * NUNCA importar este módulo de arquivos de rota/componentes: ele usa a
 * service_role do Supabase e a secret key do Stripe. O navegador fala apenas
 * com as rotas /api/stripe/*, com o token JWT do usuário quando aplicável.
 *
 * Modelo: Stripe Connect SaaS com DIRECT CHARGES (Accounts v2, merchant).
 * O estabelecimento é merchant of record; a plataforma cobra uma comissão
 * fixa por fatura (application_fee_amount), aplicada no evento invoice.created.
 */

import Stripe from "stripe";
import { supabaseAdmin } from "../integrations/supabase/client.server";
import { fetchUsableCashbackBalanceCents } from "./cashback.server";
import { normalizeBRNumber } from "./phone";
import { canRevealNewClientAccessCode } from "./subscription-model";
import { assertAal2IfMfaEnabled } from "./mfa-aal.server";
import {
  DEPOSIT_DISABLED,
  depositAmountCents,
  MAX_DEPOSIT_ITEMS,
  MAX_DEPOSIT_TOTAL_CENTS,
  parseDepositConfig,
  validateDepositWindow,
  type DepositConfig,
} from "./deposit";
import {
  orderTotals,
  parseProductSaleConfig,
  parseStockQuantity,
  PRODUCT_SALE_DISABLED,
  stockShortageMessage,
  type FulfillmentMethod,
  type ProductSaleConfig,
} from "./product-orders";
import {
  computeDiscounts,
  couponValueLabel,
  isValidCouponCode,
  MIN_ORDER_TOTAL_CENTS,
  normalizeCouponCode,
  parseCoupon,
  validateCoupon,
  type Coupon,
  type PaymentChoice,
} from "./discounts.ts";
import {
  assertCaptcha,
  assertSaasPublicPageActive,
  assertScheduleAvailable,
} from "./public-booking.server";
import { notifyOwnerDepositPaid } from "./push.server";
import {
  decideThinWebhookHandling,
  isThinNotificationType,
  resolvePlatformThinEvent,
  webhookHttpStatusForError,
  type FullEventLike,
  type ThinNotificationLike,
} from "./stripe-webhook-event";
import {
  environmentMismatchMessage,
  isStripeAccountRetrieveMismatch,
  isStripeLivemodeMismatch,
  stripeErrorDetail,
  stripeKeyMode,
  stripeModeLockActive,
  STRIPE_TEST_MODE_IN_PRODUCTION_MESSAGE,
  stripeConnectErrorMessage,
  type StripeRuntimeSignals,
} from "./stripe-connect-environment";
import { syncPlanStripeIds } from "./stripe-plan-sync";
import {
  buildAccountLinkParams,
  buildConnectAccountParams,
  buildConnectCapabilitiesParams,
  buildConnectPrefillParams,
  mapConnectAccountStatus,
  type ConnectEntityType,
} from "./stripe-connect-v1";

const STRIPE_API_KEY = "STRIPE_SECRET_KEY";
// Webhooks com escopos diferentes usam secrets diferentes (um por endpoint).
const CONNECT_WEBHOOK_SECRET = "STRIPE_WEBHOOK_SECRET";
const PLATFORM_WEBHOOK_SECRET = "STRIPE_PLATFORM_WEBHOOK_SECRET";

type ProfessionalRow = {
  id: string;
  slug: string;
  business_name: string;
  user_id: string;
  owner_name?: string | null;
  email?: string | null;
  phone?: string | null;
  whatsapp?: string | null;
  address?: string | null;
  city?: string | null;
  category?: string | null;
  description?: string | null;
  website?: string | null;
};
type StripeAccountRow = {
  id: string;
  professional_id: string;
  stripe_account_id: string;
  account_status: string;
  charges_enabled: boolean;
  payouts_enabled: boolean;
  details_submitted: boolean;
  connected_at: string | null;
  saas_application_fee_amount: number | null;
  portal_configuration_id: string | null;
  requirements: unknown;
};
type PlanRow = {
  id: string;
  professional_id: string;
  name: string;
  price_cents: number;
  periodicity: string | null;
  stripe_product_id: string | null;
  stripe_price_id: string | null;
  is_active: boolean;
};
type ClientRow = { id: string; access_code: string | null; name: string; phone: string };
const SUBSCRIPTION_SELECT =
  "id,professional_id,client_id,plan_id,stripe_customer_account_id,stripe_subscription_id,stripe_checkout_session_id,checkout_nonce,status,usage_allowed,current_period_end,contracted_allowances";

type AllowanceMap = Record<string, number>;

type SubscriptionRow = {
  id: string;
  professional_id: string;
  client_id: string;
  plan_id: string;
  stripe_customer_account_id: string | null;
  stripe_subscription_id: string | null;
  stripe_checkout_session_id?: string | null;
  checkout_nonce?: string | null;
  status: string;
  usage_allowed?: boolean;
  current_period_end?: string | null;
  /** Snapshot {servico_id: quantidade} capturado no checkout. */
  contracted_allowances?: AllowanceMap | null;
};
type WebhookRow = { id: string; status: string; created_at: string; attempts: number };
type PaymentTransactionRow = {
  id: string;
  amount_cents: number;
  application_fee_amount: number | null;
  metadata: Record<string, unknown> | null;
  status?: string;
};

// Eventos v1 de direct charges vivem na conta conectada. Eventos v2 da
// plataforma (Accounts v2 / portal) vivem na conta da plataforma. Nunca misturar.
const CONNECT_EVENT_TYPES = new Set([
  "checkout.session.completed",
  // Boleto/Pix assíncrono do pedido de produto confirma por estes eventos.
  "checkout.session.async_payment_succeeded",
  "checkout.session.async_payment_failed",
  "checkout.session.expired",
  "invoice.created",
  "invoice.paid",
  "invoice.payment_failed",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "payment_method.attached",
  "payment_method.detached",
]);
const PLATFORM_EVENT_TYPES = new Set([
  // Cobrança do SaaS (Zodyn cobra o estabelecimento, conta da plataforma).
  "checkout.session.completed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "invoice.paid",
  "invoice.payment_failed",
  "v2.core.account.updated",
  "v2.core.account[configuration.merchant].capability_status_updated",
  "v2.core.account[configuration.customer].updated",
  "billing_portal.configuration.created",
  "billing_portal.configuration.updated",
  "billing_portal.session.created",
]);
const WEBHOOK_CLAIM_STALE_MS = 2 * 60 * 1000;

export class StripeBillingError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function env(name: string): string | undefined {
  return typeof process === "undefined" ? undefined : process.env[name];
}

function requireEnv(name: string): string {
  const value = env(name);
  if (!value) throw new StripeBillingError(500, `Configuração ${name} não foi fornecida.`);
  return value;
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

let stripePromise: Promise<Stripe> | undefined;

function getStripe(): Promise<Stripe> {
  if (!stripePromise) {
    stripePromise = Promise.resolve(
      new Stripe(requireEnv(STRIPE_API_KEY), {
        // Cloudflare Workers não tem socket Node; usa o fetch nativo.
        httpClient: Stripe.createFetchHttpClient(),
      }),
    );
  }
  return stripePromise;
}

/** Sinais de runtime p/ a trava de modo (produção = live). */
function stripeRuntimeSignals(request: Request): StripeRuntimeSignals {
  let hostname: string | null = null;
  try {
    hostname = new URL(request.url).hostname;
  } catch {
    hostname = null;
  }
  return {
    buildProd: import.meta.env.PROD,
    nodeEnv: env("NODE_ENV"),
    hostname,
    appEnv: env("APP_ENV"),
  };
}

/**
 * Trava de modo: em produção, chave de teste (sk_test_/rk_test_) recusa
 * operação de cobrança com erro claro, em vez de "funcionar" sem cobrar.
 * Leitura/status/cancelamento não passam por aqui. Dev local (hostname
 * local ou build dev) nunca é travado — ver stripe-connect-environment.
 */
function assertStripeChargeAllowed(request: Request): void {
  if (stripeModeLockActive(env(STRIPE_API_KEY), stripeRuntimeSignals(request))) {
    console.error("[stripe] charge blocked: test key in production", {
      keyMode: stripeKeyMode(env(STRIPE_API_KEY)),
    });
    throw new StripeBillingError(503, STRIPE_TEST_MODE_IN_PRODUCTION_MESSAGE);
  }
}

function baseUrl(): string {
  return requireEnv("SUPABASE_URL").replace(/\/$/, "");
}

/** cliente REST de service_role, sem depender dos tipos gerados do Supabase. */
async function rest<T>(
  table: string,
  params: Record<string, string> = {},
  init: { method?: string; body?: unknown; prefer?: string } = {},
): Promise<T | null> {
  const key = requireEnv("SUPABASE_SERVICE_ROLE_KEY");
  const url = new URL(`${baseUrl()}/rest/v1/${table}`);
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);

  const headers: Record<string, string> = {
    apikey: key,
    "content-type": "application/json",
  };
  // sb_secret_* são opacos: não devem virar Bearer JWT.
  if (!key.startsWith("sb_secret_") && !key.startsWith("sb_publishable_")) {
    headers.authorization = `Bearer ${key}`;
  }
  if (init.prefer) headers.prefer = init.prefer;

  const response = await fetch(url, {
    method: init.method ?? "GET",
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    console.error("[supabase-rest]", table, response.status, detail.slice(0, 300));
    throw new StripeBillingError(
      502,
      `O banco de dados recusou a consulta (${table}, HTTP ${response.status}). Toque em Tentar de novo; se persistir, verifique as chaves do Supabase nos secrets.`,
    );
  }
  const text = await response.text();
  return text ? (JSON.parse(text) as T) : null;
}

async function restList<T>(table: string, params: Record<string, string> = {}): Promise<T[]> {
  const rows = await rest<unknown[]>(table, params);
  return Array.isArray(rows) ? (rows as T[]) : [];
}

async function restOne<T>(table: string, params: Record<string, string> = {}): Promise<T | null> {
  const rows = await restList<T>(table, { ...params, limit: "1" });
  return rows[0] ?? null;
}

async function updateRow(table: string, id: string, body: Record<string, unknown>): Promise<void> {
  await rest(table, { id: `eq.${id}` }, { method: "PATCH", body, prefer: "return=minimal" });
}

async function insertRow(
  table: string,
  body: Record<string, unknown>,
  prefer = "return=minimal",
  params: Record<string, string> = {},
): Promise<void> {
  await rest(table, params, { method: "POST", body, prefer });
}

/**
 * INSERT ... ON CONFLICT DO NOTHING RETURNING *, via PostgREST.
 * Retorna a linha apenas para quem venceu a inserção; em conflito, retorna null.
 * É essa operação atômica que garante uma única execução por event_id.
 */
async function insertIfAbsent<T>(
  table: string,
  body: Record<string, unknown>,
  onConflict: string,
): Promise<T | null> {
  const rows = await rest<unknown[]>(
    table,
    { on_conflict: onConflict },
    {
      method: "POST",
      body,
      prefer: "return=representation,resolution=ignore-duplicates",
    },
  );
  return Array.isArray(rows) && rows.length > 0 ? (rows[0] as T) : null;
}

/**
 * Chamada de RPC via PostgREST com a service_role. Erros não são expostos ao
 * cliente: o dispatcher de /api converte exceção inesperada em 500 genérico.
 */
async function rpcOne<T>(name: string, body: Record<string, unknown>): Promise<T | null> {
  const result = await rest<unknown[] | T>(`rpc/${name}`, {}, { method: "POST", body });
  if (Array.isArray(result)) return (result[0] as T) ?? null;
  return (result as T) ?? null;
}

const UUID_KEY_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PG_INT_MAX = 2_147_483_647;

/**
 * Normaliza snapshot de benefícios: objeto JSON, UUID de serviço, inteiro
 * positivo no intervalo INT. Rejeita `1e3`, `0x1`, `1.0`, negativos, overflow,
 * NaN/Infinity, strings vazias e chaves inválidas antes de gravar no Postgres.
 */
function sanitizeAllowances(value: unknown): AllowanceMap | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const result: AllowanceMap = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!UUID_KEY_RE.test(key)) continue;

    let quantity: number;
    if (typeof raw === "number") {
      quantity = raw;
    } else if (typeof raw === "string" && /^[0-9]+$/.test(raw.trim())) {
      const text = raw.trim();
      if (text.length > 10) continue;
      quantity = Number(text);
    } else {
      continue;
    }

    if (!Number.isSafeInteger(quantity) || quantity <= 0 || quantity > PG_INT_MAX) continue;
    result[key] = quantity;
  }
  return Object.keys(result).length > 0 ? result : null;
}

/** Snapshot gravado no metadata da assinatura Stripe (texto JSON). */
function allowancesFromMetadata(metadata: Stripe.Metadata | null | undefined): AllowanceMap | null {
  const raw = metadata?.contracted_allowances;
  if (typeof raw !== "string" || raw.trim() === "") return null;
  try {
    return sanitizeAllowances(JSON.parse(raw));
  } catch {
    return null;
  }
}

/**
 * Configuração de serviços do plano no momento do checkout. Este é o único
 * ponto em que plano_servicos é lido para benefícios: a partir daqui o
 * contrato é imutável (snapshot), mesmo que o estabelecimento edite o plano.
 */
async function planAllowancesForContract(planId: string): Promise<AllowanceMap | null> {
  const rows = await restList<{ servico_id: string; quantidade: number }>("plano_servicos", {
    select: "servico_id,quantidade",
    plan_id: `eq.${planId}`,
  });
  if (rows.length === 0) return null;
  return sanitizeAllowances(
    Object.fromEntries(rows.map((row) => [row.servico_id, row.quantidade])),
  );
}

async function authenticatedProfessional(
  request: Request,
  options: { requireAal2IfMfa?: boolean } = {},
): Promise<ProfessionalRow> {
  const authorization = request.headers.get("authorization") ?? "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!token) throw new StripeBillingError(401, "Entre na sua conta para continuar.");

  const { data, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !data.user) throw new StripeBillingError(401, "Sessão inválida. Entre novamente.");

  // AAL2 (quando há MFA) para leitura sensível E ações financeiras do
  // dono no Worker: connect/start, publicar planos e cancelar
  // assinatura de cliente. Senha roubada em AAL1 não movimenta
  // dinheiro nem troca a conta de recebimento. Quem não tem MFA não
  // é bloqueado (mesma regra de session_is_compliant no banco).
  if (options.requireAal2IfMfa) {
    await assertAal2IfMfaEnabled({
      token,
      userId: data.user.id,
      makeError: (status, message) => new StripeBillingError(status, message),
    });
  }

  const pro = await restOne<ProfessionalRow>("profissionais", {
    select:
      "id,slug,business_name,user_id,owner_name,email,phone,whatsapp,address,city,category,description,website",
    user_id: `eq.${data.user.id}`,
  });
  // E-mail do login é o contato padrão quando o cadastro não tem um.
  if (pro && !pro.email) pro.email = data.user.email ?? null;
  if (!pro) throw new StripeBillingError(403, "Perfil do estabelecimento não encontrado.");
  return pro;
}

function requireAccountForPro(row: StripeAccountRow | null): StripeAccountRow {
  if (!row?.charges_enabled) {
    throw new StripeBillingError(
      403,
      "Conclua a configuração Stripe Connect antes de publicar ou vender planos.",
    );
  }
  return row;
}

async function getAccountForPro(professionalId: string): Promise<StripeAccountRow | null> {
  return restOne<StripeAccountRow>("stripe_accounts", {
    select: "*",
    professional_id: `eq.${professionalId}`,
  });
}

function siteUrl(request: Request): string {
  const configured = env("APP_SITE_URL");
  const origin = new URL(request.url).origin;
  // Retorno do checkout volta para onde o usuário está; APP_SITE_URL
  // de domínio anterior mandaria para uma URL morta.
  if (configured && new URL(configured).origin === origin) return configured.replace(/\/$/, "");
  return origin;
}

function assertSameOrigin(request: Request): void {
  const origin = request.headers.get("origin");
  if (!origin) return;
  const configured = env("APP_SITE_URL");
  const allowed = new Set([new URL(request.url).origin, new URL(siteUrl(request)).origin]);
  if (configured) allowed.add(new URL(configured).origin);
  if (!allowed.has(origin)) {
    throw new StripeBillingError(403, "Origem da requisição não autorizada.");
  }
}

async function readJson(request: Request): Promise<Record<string, unknown>> {
  try {
    const body = await request.json();
    return body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  } catch {
    throw new StripeBillingError(400, "Corpo JSON inválido.");
  }
}

function sixDigitCode(): string {
  const bytes = crypto.getRandomValues(new Uint32Array(1));
  return String(bytes[0] % 1_000_000).padStart(6, "0");
}

function mapSubscriptionStatus(value: string): string {
  const allowed = [
    "incomplete",
    "trialing",
    "active",
    "past_due",
    "canceled",
    "unpaid",
    "incomplete_expired",
  ];
  return allowed.includes(value) ? value : "incomplete";
}

function unixToIso(value: number | null | undefined): string | null {
  return typeof value === "number" ? new Date(value * 1000).toISOString() : null;
}

// ---------------------------------------------------------------------------
// Connect: criar conta e link de onboarding (Stripe-hosted)
// ---------------------------------------------------------------------------

async function createConnectAccountGuarded(
  stripe: Stripe,
  pro: ProfessionalRow,
  body: Record<string, unknown>,
  request: Request,
): Promise<string> {
  try {
    return await createConnectAccount(stripe, pro, body, request);
  } catch (error) {
    throw new StripeBillingError(502, stripeConnectErrorMessage(error));
  }
}

async function prefillConnectAccount(
  stripe: Stripe,
  accountId: string,
  pro: ProfessionalRow,
  body: Record<string, unknown>,
  request: Request,
  existing?: Parameters<typeof buildConnectPrefillParams>[1],
): Promise<void> {
  const entityType: ConnectEntityType = body.entity_type === "company" ? "company" : "individual";
  const params = buildConnectPrefillParams(
    {
      businessName: pro.business_name,
      publicPageUrl: `${siteUrl(request)}/p/${pro.slug}`,
      entityType,
      mcc: typeof body.mcc === "string" ? body.mcc : undefined,
      category: pro.category,
      description: pro.description,
      website: pro.website,
      ownerName: pro.owner_name,
      email: (typeof body.contact_email === "string" ? body.contact_email : undefined) ?? pro.email,
      phone: pro.whatsapp ?? pro.phone,
      address: pro.address,
      city: pro.city,
    },
    existing,
  );
  if (Object.keys(params).length === 0) return;
  // Best-effort: prefill recusado não pode travar o onboarding.
  await stripe.accounts
    .update(accountId, params as Parameters<typeof stripe.accounts.update>[1])
    .catch((e) =>
      console.error("[stripe] connect prefill failed", {
        code: (e as { code?: string })?.code,
        message: e instanceof Error ? e.message : String(e),
      }),
    );
}

async function createConnectAccount(
  stripe: Stripe,
  pro: ProfessionalRow,
  body: Record<string, unknown>,
  request: Request,
): Promise<string> {
  const entityType = body.entity_type === "company" ? "company" : "individual";
  const created = await stripe.accounts.create(
    buildConnectAccountParams({
      businessName: pro.business_name,
      contactEmail: typeof body.contact_email === "string" ? body.contact_email : undefined,
      entityType,
      professionalId: pro.id,
    }),
  );
  // Capabilities depois da criação, best-effort: se a Stripe recusar
  // alguma (ex.: pix_payments em conta BR), a conta Standard já tem as
  // automáticas do país e o onboarding segue.
  await prefillConnectAccount(stripe, created.id, pro, body, request);
  await stripe.accounts.update(created.id, buildConnectCapabilitiesParams()).catch((e) =>
    console.error("[stripe] connect capabilities request failed", {
      code: (e as { code?: string })?.code,
      message: e instanceof Error ? e.message : String(e),
    }),
  );
  return created.id;
}

export async function handleStripeConnectStart(request: Request): Promise<Response> {
  if (request.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405);
  const pro = await authenticatedProfessional(request, { requireAal2IfMfa: true });
  const stripe = await getStripe();
  let account = await getAccountForPro(pro.id);
  const body = await readJson(request).catch((): Record<string, unknown> => ({}));

  if (account) {
    // Conta de outro ambiente (ex.: criada no sandbox, chave agora live)
    // não existe para esta chave: cria a conta do ambiente atual e
    // substitui o vínculo, em vez de falhar para sempre.
    try {
      const existing = await stripe.accounts.retrieve(account.stripe_account_id);
      // Conta já criada (onboarding em andamento): completa o que falta.
      await prefillConnectAccount(stripe, account.stripe_account_id, pro, body, request, existing);
    } catch (error) {
      if (!isStripeAccountRetrieveMismatch(error)) {
        throw new StripeBillingError(502, stripeConnectErrorMessage(error));
      }
      console.error("[stripe] connect account environment mismatch; reconnecting", {
        professionalId: pro.id,
        keyMode: stripeKeyMode(env(STRIPE_API_KEY)),
      });
      const newAccountId = await createConnectAccountGuarded(stripe, pro, body, request);
      await updateRow("stripe_accounts", account.id, {
        stripe_account_id: newAccountId,
        account_status: "onboarding",
        charges_enabled: false,
        payouts_enabled: false,
        details_submitted: false,
        connected_at: null,
        portal_configuration_id: null,
        requirements: {},
        metadata: { reconnected_from_environment_mismatch: true },
      });
      // Produtos/preços de planos eram do ambiente antigo.
      await rest(
        "planos",
        { professional_id: `eq.${pro.id}` },
        {
          method: "PATCH",
          body: { stripe_product_id: null, stripe_price_id: null },
          prefer: "return=minimal",
        },
      ).catch((e) => console.error("[stripe] clear plan stripe ids", e));
      account = await getAccountForPro(pro.id);
    }
  }

  if (!account) {
    const createdId = await createConnectAccountGuarded(stripe, pro, body, request);
    await insertRow("stripe_accounts", {
      professional_id: pro.id,
      stripe_account_id: createdId,
      account_status: "onboarding",
      metadata: {},
    });
    account = await getAccountForPro(pro.id);
  }

  if (!account) throw new StripeBillingError(500, "Não foi possível localizar a conta Connect.");

  const refreshUrl = `${siteUrl(request)}/app/configuracoes?stripe=refresh`;
  const returnUrl = `${siteUrl(request)}/app/configuracoes?stripe=return`;
  let link;
  try {
    link = await stripe.accountLinks.create(
      buildAccountLinkParams({ accountId: account.stripe_account_id, refreshUrl, returnUrl }),
    );
  } catch (error) {
    throw new StripeBillingError(502, stripeConnectErrorMessage(error));
  }

  return jsonResponse({ url: link.url, accountId: account.stripe_account_id });
}

export async function handleStripeConnectStatus(request: Request): Promise<Response> {
  if (request.method !== "GET") return jsonResponse({ error: "method_not_allowed" }, 405);
  const pro = await authenticatedProfessional(request, { requireAal2IfMfa: true });
  const account = await getAccountForPro(pro.id);
  if (!account) return jsonResponse({ connected: false, status: "not_connected" });

  const stripe = await getStripe();
  let current;
  try {
    current = await stripe.accounts.retrieve(account.stripe_account_id);
  } catch (error) {
    if (isStripeAccountRetrieveMismatch(error)) {
      const keyMode = stripeKeyMode(env(STRIPE_API_KEY));
      console.error("[stripe] connect status environment mismatch", {
        professionalId: pro.id,
        keyMode,
      });
      return jsonResponse({
        connected: false,
        status: "environment_mismatch",
        needsReconnect: true,
        message: environmentMismatchMessage(keyMode),
        applicationFeeAmount: account.saas_application_fee_amount ?? 0,
      });
    }
    console.error("[stripe] connect status failed", {
      professionalId: pro.id,
      code: (error as { code?: string })?.code,
      statusCode: (error as { statusCode?: number })?.statusCode,
      message: error instanceof Error ? error.message : String(error),
    });
    // Permissão da chave não se resolve esperando: mensagem acionável
    // em vez do genérico "tente novamente em instantes".
    throw new StripeBillingError(502, stripeConnectErrorMessage(error));
  }
  const mapped = mapConnectAccountStatus(current);
  const { chargesEnabled, requirements, status } = mapped;

  // Cache local do status: se a gravação falhar, a leitura da Stripe
  // continua válida — não derruba a tela por causa do cache.
  await updateRow("stripe_accounts", account.id, {
    account_status: status,
    charges_enabled: chargesEnabled,
    payouts_enabled: mapped.payoutsEnabled,
    details_submitted: mapped.detailsSubmitted,
    requirements,
    ...(status === "active" && !account.connected_at
      ? { connected_at: new Date().toISOString() }
      : {}),
  }).catch((e) => console.error("[stripe] connect status cache update", e));

  return jsonResponse({
    connected: true,
    status,
    chargesEnabled,
    applicationFeeAmount: account.saas_application_fee_amount ?? 0,
  });
}

// ---------------------------------------------------------------------------
// Produto/Price e Customer Portal
// ---------------------------------------------------------------------------

function intervalFor(periodicity: string | null): "month" | "year" {
  return periodicity === "annually" || periodicity === "yearly" ? "year" : "month";
}

async function configurePortal(
  stripe: Stripe,
  account: StripeAccountRow,
  professionalName: string,
): Promise<string> {
  const priced = await restList<{ stripe_product_id: string; stripe_price_id: string }>("planos", {
    select: "stripe_product_id,stripe_price_id",
    professional_id: `eq.${account.professional_id}`,
    stripe_price_id: "not.is.null",
    stripe_product_id: "not.is.null",
    is_active: "eq.true",
  });

  const products = priced.map((row) => ({
    product: row.stripe_product_id,
    prices: [row.stripe_price_id],
  }));

  const configuration = await stripe.billingPortal.configurations.create(
    {
      business_profile: { headline: professionalName },
      features: {
        invoice_history: { enabled: true },
        payment_method_update: { enabled: true },
        subscription_cancel: { enabled: true, mode: "immediately" },
        subscription_update: {
          enabled: products.length > 0,
          default_allowed_updates: ["price"],
          products,
          proration_behavior: "create_prorations",
        },
      },
      metadata: { professional_id: account.professional_id },
    },
    { stripeAccount: account.stripe_account_id },
  );

  await updateRow("stripe_accounts", account.id, { portal_configuration_id: configuration.id });
  return configuration.id;
}

export async function handleStripePublishPlans(request: Request): Promise<Response> {
  if (request.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405);
  const pro = await authenticatedProfessional(request, { requireAal2IfMfa: true });
  // Publicar planos altera public.planos: exige o mesmo perfil admin/editor dos triggers RBAC.
  const security = await restOne<{ role: string }>("user_security", {
    select: "role",
    user_id: `eq.${pro.user_id}`,
  });
  if (!security || !["admin", "editor"].includes(security.role)) {
    throw new StripeBillingError(
      403,
      "Permissão negada: esta ação exige perfil de editor ou administrador.",
    );
  }
  assertStripeChargeAllowed(request);
  const account = requireAccountForPro(await getAccountForPro(pro.id));
  const stripe = await getStripe();
  const body = await readJson(request).catch((): Record<string, unknown> => ({}));

  const params: Record<string, string> = {
    select:
      "id,professional_id,name,price_cents,periodicity,stripe_product_id,stripe_price_id,is_active",
    professional_id: `eq.${pro.id}`,
    is_active: "eq.true",
  };
  if (Array.isArray(body.plan_ids) && body.plan_ids.length > 0) {
    params.id = `in.(${body.plan_ids.filter((id): id is string => typeof id === "string").join(",")})`;
  }
  const plans = await restList<PlanRow>("planos", params);
  let created = 0;

  for (const plan of plans) {
    if (!Number.isInteger(plan.price_cents) || plan.price_cents <= 0) continue;
    const periodicity = plan.periodicity ?? "monthly";
    const interval = intervalFor(periodicity);

    // Valida os IDs salvos na conta/modo atual: ID sandbox (ou de outra
    // conta) é limpo e recriado; ID live válido mantém; erro transitório
    // propaga sem gravar nada (falha fechado, ID válido preservado).
    let synced;
    try {
      synced = await syncPlanStripeIds({
        stripe,
        stripeAccountId: account.stripe_account_id,
        professionalId: pro.id,
        plan: {
          id: plan.id,
          name: plan.name,
          priceCents: plan.price_cents,
          interval,
          stripeProductId: plan.stripe_product_id,
          stripePriceId: plan.stripe_price_id,
        },
        keyMode: stripeKeyMode(env(STRIPE_API_KEY)),
      });
    } catch (error) {
      console.error("[stripe] publish plan sync failed", {
        professionalId: pro.id,
        planId: plan.id,
        code: (error as { code?: string })?.code,
        statusCode: (error as { statusCode?: number })?.statusCode,
      });
      throw new StripeBillingError(
        502,
        "Não foi possível sincronizar o plano com a Stripe agora. Nenhum ID foi alterado; toque em Publicar de novo em instantes." +
          stripeErrorDetail(error),
      );
    }
    const productId = synced.productId;
    const priceId = synced.priceId;
    if (synced.createdPrice) created += 1;
    if (synced.clearedStaleIds) {
      console.error("[stripe] plan stripe ids recreated (stale environment)", {
        professionalId: pro.id,
        planId: plan.id,
        keyMode: stripeKeyMode(env(STRIPE_API_KEY)),
      });
    }

    // Grava somente as colunas de integração via RPC service_role. O trigger
    // trg_rbac_write_planos continua exigindo admin/editor em qualquer escrita
    // feita pelo app: a RPC não abre caminho para alterar preço/nome/plano.
    try {
      await rpcOne("set_plan_stripe_ids", {
        _professional_id: pro.id,
        _plan_id: plan.id,
        _stripe_product_id: productId,
        _stripe_price_id: priceId,
        _periodicity: periodicity,
      });
    } catch {
      throw new StripeBillingError(500, "Não foi possível salvar a integração Stripe do plano.");
    }
  }

  const configurationId = await configurePortal(stripe, account, pro.business_name);
  return jsonResponse({ ok: true, pricesCreated: created, portalConfigurationId: configurationId });
}

export async function handleStripePortalSession(request: Request): Promise<Response> {
  if (request.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405);
  assertSameOrigin(request);
  const body = await readJson(request);
  const subscriptionId = body.subscription_id;
  const code = typeof body.code === "string" ? body.code.replace(/\D/g, "") : "";
  if (typeof subscriptionId !== "string" || !/^[0-9a-f-]{36}$/i.test(subscriptionId)) {
    throw new StripeBillingError(400, "Assinatura inválida.");
  }
  if (!/^[0-9]{6}$/.test(code)) throw new StripeBillingError(400, "Código de acesso inválido.");
  // Código de 6 dígitos + portal que cancela/troca cartão: captcha na
  // mesma requisição (rate limit específico em server.ts) contra força
  // bruta do código, mesmo padrão do booking/checkout públicos.
  await assertCaptcha(request, body.captchaToken);

  const subscription = await restOne<SubscriptionRow>("customer_subscriptions", {
    select: SUBSCRIPTION_SELECT,
    id: `eq.${subscriptionId}`,
  });
  if (!subscription?.stripe_customer_account_id) {
    throw new StripeBillingError(404, "Assinatura Stripe não encontrada.");
  }
  const client = await restOne<ClientRow>("clientes", {
    select: "id,access_code,name,phone",
    id: `eq.${subscription.client_id}`,
    access_code: `eq.${code}`,
  });
  if (!client) throw new StripeBillingError(403, "Código de acesso incorreto.");

  const account = requireAccountForPro(await getAccountForPro(subscription.professional_id));
  const pro = await restOne<ProfessionalRow>("profissionais", {
    select: "id,slug,business_name,user_id",
    id: `eq.${subscription.professional_id}`,
  });
  if (!pro) throw new StripeBillingError(404, "Estabelecimento não encontrado.");

  const stripe = await getStripe();
  const session = await stripe.billingPortal.sessions.create(
    {
      customer: subscription.stripe_customer_account_id,
      return_url: `${siteUrl(request)}/p/${pro.slug}?portal=return`,
      ...(account.portal_configuration_id
        ? { configuration: account.portal_configuration_id }
        : {}),
    },
    { stripeAccount: account.stripe_account_id },
  );

  return jsonResponse({ url: session.url });
}

// ---------------------------------------------------------------------------
// Checkout hospedado da assinatura do cliente final
// ---------------------------------------------------------------------------

/** Sessão anterior ainda utilizável: evita criar outra em cliques repetidos. */
async function reusableCheckoutSession(
  stripe: Stripe,
  accountId: string,
  sessionId: string | null | undefined,
): Promise<{ id: string; url: string } | null> {
  if (!sessionId || !/^cs_(test|live)_/.test(sessionId)) return null;
  try {
    const session = await stripe.checkout.sessions.retrieve(sessionId, undefined, {
      stripeAccount: accountId,
    });
    const notExpired = !session.expires_at || session.expires_at > Math.floor(Date.now() / 1000);
    if (session.status === "open" && notExpired && session.url) {
      return { id: session.id, url: session.url };
    }
  } catch {
    // ID inválido ou sessão indisponível: a nova tentativa deve criar outra.
  }
  return null;
}

/**
 * nonce compartilhado por requisições simultâneas. Somente quem consegue a
 * atualização condicional troca o nonce; todos passam a usar o mesmo valor na
 * chave de idempotência da Checkout Session.
 */
async function claimCheckoutNonce(
  subscription: SubscriptionRow,
  forceNew: boolean,
): Promise<{ subscription: SubscriptionRow; nonce: string }> {
  const currentNonce = subscription.checkout_nonce;
  if (
    !forceNew &&
    currentNonce &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(currentNonce)
  ) {
    return { subscription, nonce: currentNonce };
  }

  const filter: Record<string, string> = { id: `eq.${subscription.id}` };
  if (forceNew && currentNonce) filter.checkout_nonce = `eq.${currentNonce}`;
  else filter.checkout_nonce = "is.null";

  await rest("customer_subscriptions", filter, {
    method: "PATCH",
    prefer: "return=minimal",
    body: { checkout_nonce: crypto.randomUUID(), stripe_checkout_session_id: null },
  });
  const current = await findSubscriptionByLocalId(subscription.id);
  if (!current?.checkout_nonce) {
    throw new StripeBillingError(500, "Não foi possível preparar o checkout da assinatura.");
  }
  return { subscription: current, nonce: current.checkout_nonce };
}

/**
 * Cancela (ao fim do período pago) a assinatura de um cliente do estabelecimento.
 * O dono pode fazer isso pelo painel quando o cliente desiste do plano.
 */
export async function handleStripeSubscriptionCancel(request: Request): Promise<Response> {
  if (request.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405);
  assertSameOrigin(request);
  const pro = await authenticatedProfessional(request, { requireAal2IfMfa: true });
  const account = requireAccountForPro(await getAccountForPro(pro.id));
  const body = await readJson(request);
  const subscriptionId = body.subscription_id;
  if (typeof subscriptionId !== "string" || !/^[0-9a-f-]{36}$/i.test(subscriptionId)) {
    throw new StripeBillingError(400, "Assinatura inválida.");
  }
  const row = await restOne<SubscriptionRow>("customer_subscriptions", {
    select: SUBSCRIPTION_SELECT,
    id: `eq.${subscriptionId}`,
    professional_id: `eq.${pro.id}`,
  });
  if (!row?.stripe_subscription_id) {
    throw new StripeBillingError(404, "Assinatura não encontrada.");
  }
  const stripe = await getStripe();
  // Não cancela na hora: o cliente mantém o acesso até o fim do período pago.
  const current = await stripe.subscriptions.update(
    row.stripe_subscription_id,
    { cancel_at_period_end: true },
    { stripeAccount: account.stripe_account_id },
  );
  const cancelAt = unixToIso(current.cancel_at ?? periodFromSubscription(current).end);
  await updateRow("customer_subscriptions", row.id, { cancel_at: cancelAt });
  return jsonResponse({ ok: true, cancelAt });
}

export async function handleStripeCheckout(request: Request): Promise<Response> {
  if (request.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405);
  assertSameOrigin(request);
  assertStripeChargeAllowed(request);
  const body = await readJson(request);
  const planId = body.plan_id;
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const phone = typeof body.phone === "string" ? normalizeBRNumber(body.phone) : "";

  if (typeof planId !== "string" || !/^[0-9a-f-]{36}$/i.test(planId)) {
    throw new StripeBillingError(400, "Plano inválido.");
  }
  if (name.length < 3 || name.length > 120) {
    throw new StripeBillingError(400, "Informe seu nome completo.");
  }
  if (!/^[0-9]{10,11}$/.test(phone)) {
    throw new StripeBillingError(400, "Informe um WhatsApp válido.");
  }
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    throw new StripeBillingError(400, "E-mail inválido.");
  }

  const plan = await restOne<PlanRow>("planos", {
    select:
      "id,professional_id,name,price_cents,periodicity,stripe_product_id,stripe_price_id,is_active",
    id: `eq.${planId}`,
    is_active: "eq.true",
  });
  if (!plan?.stripe_price_id) {
    throw new StripeBillingError(404, "Este plano ainda não está disponível para assinatura.");
  }

  const account = requireAccountForPro(await getAccountForPro(plan.professional_id));
  const pro = await restOne<ProfessionalRow>("profissionais", {
    select: "id,slug,business_name,user_id",
    id: `eq.${plan.professional_id}`,
  });
  if (!pro) throw new StripeBillingError(404, "Estabelecimento não encontrado.");
  // Página pausada não vende plano novo pela API direta (a UI já esconde).
  await assertSaasPublicPageActive(pro.id);
  // Captcha na mesma requisição, como booking/sinal/produto: sem ele,
  // script criava cliente+assinatura+Checkout em loop (rate limit por
  // IP sozinho não basta com IPs rotativos).
  await assertCaptcha(request, body.captchaToken);

  let client = await restOne<ClientRow>("clientes", {
    select: "id,access_code,name,phone",
    professional_id: `eq.${pro.id}`,
    phone: `eq.${phone}`,
  });
  let createdClient = false;
  if (client) {
    // Cliente existente: só quem tem o código de acesso pode assinar em nome dele.
    const code = typeof body.code === "string" ? body.code.replace(/\D/g, "") : "";
    if (!/^\d{6}$/.test(code) || !client.access_code || code !== client.access_code) {
      throw new StripeBillingError(
        403,
        "Não foi possível iniciar a assinatura com esses dados. Se você já é cliente, informe seu código de acesso de 6 dígitos.",
      );
    }
  } else {
    const insertedClient = await insertIfAbsent<ClientRow>(
      "clientes",
      {
        id: crypto.randomUUID(),
        professional_id: pro.id,
        name,
        phone,
        email: email || null,
        access_code: sixDigitCode(),
      },
      "professional_id,phone",
    );
    if (insertedClient) {
      client = insertedClient;
      createdClient = true;
    } else {
      // Outra requisição criou o mesmo telefone: ela é a única que pode marcar
      // a entrega do código como "cliente novo".
      client = await restOne<ClientRow>("clientes", {
        select: "id,access_code,name,phone",
        professional_id: `eq.${pro.id}`,
        phone: `eq.${phone}`,
      });
    }
    if (!client) {
      throw new StripeBillingError(500, "Não foi possível preparar o cadastro do cliente.");
    }
  }

  const subscriptionTuple = {
    professional_id: `eq.${pro.id}`,
    client_id: `eq.${client.id}`,
    plan_id: `eq.${plan.id}`,
  };
  let subscription = await restOne<SubscriptionRow>("customer_subscriptions", {
    select: SUBSCRIPTION_SELECT,
    ...subscriptionTuple,
  });
  if (!subscription) {
    const id = crypto.randomUUID();
    await insertRow(
      "customer_subscriptions",
      {
        id,
        professional_id: pro.id,
        client_id: client.id,
        plan_id: plan.id,
        status: "incomplete",
      },
      "return=minimal,resolution=ignore-duplicates",
      { on_conflict: "professional_id,client_id,plan_id" },
    );
    // Outra requisição pode ter criado a mesma tupla no intervalo: reler sempre
    // pelo tuple único e usar o ID que realmente existe no banco. Continuar com
    // o UUID local geraria uma Checkout Session órfã apontando para linha inexistente.
    subscription = await restOne<SubscriptionRow>("customer_subscriptions", {
      select: SUBSCRIPTION_SELECT,
      ...subscriptionTuple,
    });
    if (!subscription) {
      throw new StripeBillingError(500, "Não foi possível localizar a assinatura local.");
    }
  }

  if (subscription.status === "active" || subscription.status === "trialing") {
    throw new StripeBillingError(400, "Você já possui uma assinatura ativa deste plano.");
  }

  const stripe = await getStripe();
  const reusable = await reusableCheckoutSession(
    stripe,
    account.stripe_account_id,
    subscription.stripe_checkout_session_id,
  );
  if (reusable) return jsonResponse({ url: reusable.url, sessionId: reusable.id });

  const { subscription: readySubscription, nonce } = await claimCheckoutNonce(
    subscription,
    Boolean(subscription.stripe_checkout_session_id),
  );
  subscription = readySubscription;

  // Snapshot contratado: capturado uma única vez, antes da Checkout Session.
  // A partir daqui o ciclo usa exatamente estes serviços/quantidades, mesmo que
  // o plano seja editado depois. Sem serviços configurados, não há snapshot:
  // o consumo falha seguro (nunca concede benefício "inventado").
  let contracted = sanitizeAllowances(subscription.contracted_allowances);
  if (!contracted) {
    const snapshot = await planAllowancesForContract(plan.id);
    if (snapshot) {
      await rest(
        "customer_subscriptions",
        { id: `eq.${subscription.id}`, contracted_allowances: "is.null" },
        {
          method: "PATCH",
          prefer: "return=minimal",
          body: { contracted_allowances: snapshot },
        },
      );
      // Outra requisição concorrente pode ter gravado outro snapshot: usa o
      // que realmente está na linha, nunca o que perdemos a corrida.
      const current = await findSubscriptionByLocalId(subscription.id);
      contracted = sanitizeAllowances(current?.contracted_allowances) ?? snapshot;
      subscription = current ?? subscription;
    }
  }

  let customerAccountId = subscription.stripe_customer_account_id;
  let deliverAccessCodeAfterPayment = createdClient;
  // Customer v1 (cus_...): a chave restrita não tem Escrita em Accounts v2.
  // IDs legados acct_... de tentativas v2 são substituídos por um Customer.
  if (!customerAccountId?.startsWith("cus_")) {
    const customer = await stripe.customers.create(
      {
        email: email || undefined,
        name,
        metadata: {
          professional_id: pro.id,
          client_id: client.id,
          plan_id: plan.id,
          subscription_id: subscription.id,
          access_code_delivery: createdClient ? "new_client" : "existing_client",
        },
      },
      {
        stripeAccount: account.stripe_account_id,
        idempotencyKey: `agendai-customer-${subscription.id}`,
      },
    );
    customerAccountId = customer.id;
    await updateRow("customer_subscriptions", subscription.id, {
      stripe_customer_account_id: customerAccountId,
    });
  } else if (!deliverAccessCodeAfterPayment) {
    const customer = await stripe.customers.retrieve(customerAccountId, undefined, {
      stripeAccount: account.stripe_account_id,
    });
    deliverAccessCodeAfterPayment =
      !customer.deleted && customer.metadata?.access_code_delivery === "new_client";
  }

  const fee = account.saas_application_fee_amount ?? 0;
  // Idempotência também no Checkout: um duplo clique não gera duas sessões.
  const session = await stripe.checkout.sessions.create(
    {
      mode: "subscription",
      // A API atual renomeou o modo hospedado: "hosted" foi descontinuado.
      ui_mode: "hosted_page",
      customer: customerAccountId,
      client_reference_id: subscription.id,
      line_items: [{ price: plan.stripe_price_id, quantity: 1 }],
      subscription_data: {
        metadata: {
          professional_id: pro.id,
          client_id: client.id,
          plan_id: plan.id,
          subscription_id: subscription.id,
          saas_application_fee_amount: String(fee),
          ...(contracted ? { contracted_allowances: JSON.stringify(contracted) } : {}),
        },
      },
      metadata: {
        subscription_id: subscription.id,
        professional_id: pro.id,
        access_code_delivery: deliverAccessCodeAfterPayment ? "new_client" : "existing_client",
      },
      success_url: `${siteUrl(request)}/p/${pro.slug}?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
      // plan no retorno permite reabrir o checkout do mesmo plano sem redigitar tudo.
      cancel_url: `${siteUrl(request)}/p/${pro.slug}?checkout=cancel&plan=${plan.id}`,
    },
    {
      stripeAccount: account.stripe_account_id,
      idempotencyKey: `agendai-checkout-${subscription.id}-${nonce}`,
    },
  );

  await updateRow("customer_subscriptions", subscription.id, {
    stripe_checkout_session_id: session.id,
  });

  return jsonResponse({ url: session.url, sessionId: session.id });
}

// ---------------------------------------------------------------------------
// Webhook: assinatura verificada + idempotência
// ---------------------------------------------------------------------------

async function claimEvent(
  id: string,
  type: string,
  payload: Record<string, unknown>,
): Promise<
  | { result: "claimed"; attempts: number }
  | { result: "duplicate"; attempts: null }
  | { result: "busy"; attempts: null }
> {
  const now = new Date().toISOString();
  const staleBefore = new Date(Date.now() - WEBHOOK_CLAIM_STALE_MS).toISOString();

  for (let attempt = 0; attempt < 3; attempt += 1) {
    // 1) INSERT ... ON CONFLICT DO NOTHING RETURNING: apenas um vencedor.
    const inserted = await insertIfAbsent<WebhookRow>(
      "webhook_events",
      {
        provider: "stripe",
        event_id: id,
        type,
        payload,
        status: "processing",
        attempts: 1,
        created_at: now,
      },
      "provider,event_id",
    );
    if (inserted) return { result: "claimed", attempts: 1 };

    const existing = await restOne<WebhookRow>("webhook_events", {
      select: "id,status,created_at,attempts",
      provider: "eq.stripe",
      event_id: `eq.${id}`,
    });
    // A linha pode ter sido excluída entre o INSERT e o SELECT.
    if (!existing) continue;
    if (existing.status === "processed") return { result: "duplicate", attempts: null };
    if (
      existing.status === "processing" &&
      Date.parse(existing.created_at) > Date.parse(staleBefore)
    ) {
      return { result: "busy", attempts: null };
    }

    // 2) Reprocessamento: transição condicional. Somente quem altera o status
    //    (failed/received/processing antigo) é dono da execução.
    // CAS no estado exato lido (status + created_at + attempts): quem
    // vence muda os três, então o perdedor não casa mais nenhuma linha.
    // A lista antiga `status in (failed,processing,...)` deixava dois
    // concorrentes que leram "failed" reivindicarem o mesmo evento.
    const claimed = await rest<unknown[]>(
      "webhook_events",
      {
        id: `eq.${existing.id}`,
        status: `eq.${existing.status}`,
        created_at: `eq.${existing.created_at}`,
        attempts: `eq.${Number(existing.attempts ?? 0)}`,
      },
      {
        method: "PATCH",
        prefer: "return=representation",
        body: {
          status: "processing",
          attempts: Number(existing.attempts ?? 0) + 1,
          last_error: null,
          created_at: now,
        },
      },
    );
    if (Array.isArray(claimed) && claimed.length > 0) {
      return { result: "claimed", attempts: Number(existing.attempts ?? 0) + 1 };
    }

    // Outra execução venceu a transição enquanto líamos a linha.
    const after = await restOne<WebhookRow>("webhook_events", {
      select: "id,status,created_at,attempts",
      provider: "eq.stripe",
      event_id: `eq.${id}`,
    });
    return {
      result: after?.status === "processed" ? "duplicate" : "busy",
      attempts: null,
    };
  }
  throw new StripeBillingError(500, "Não foi possível reivindicar o evento Stripe.");
}

async function finishEvent(
  id: string,
  status: "processed" | "failed",
  claimAttempts: number,
  error?: string,
) {
  // Fencing: só fecha quem ainda é dono do claim (attempts igual ao do
  // claim). Execução lenta tomada como stale por outra entrega não
  // sobrescreve o estado de quem assumiu depois.
  await rest(
    "webhook_events",
    { provider: "eq.stripe", event_id: `eq.${id}`, attempts: `eq.${claimAttempts}` },
    {
      method: "PATCH",
      prefer: "return=minimal",
      body: {
        status,
        processed_at: status === "processed" ? new Date().toISOString() : null,
        last_error: error?.slice(0, 400) ?? null,
      },
    },
  );
}

function stripeIdFrom(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && "id" in value) {
    const id = (value as { id?: unknown }).id;
    return typeof id === "string" ? id : null;
  }
  return null;
}

async function findSubscriptionByStripeId(id: string): Promise<SubscriptionRow | null> {
  return restOne<SubscriptionRow>("customer_subscriptions", {
    select: SUBSCRIPTION_SELECT,
    stripe_subscription_id: `eq.${id}`,
  });
}

async function findSubscriptionByLocalId(id: string): Promise<SubscriptionRow | null> {
  return restOne<SubscriptionRow>("customer_subscriptions", {
    select: SUBSCRIPTION_SELECT,
    id: `eq.${id}`,
  });
}

/** Nunca loga IDs de conta, assinatura ou cliente: apenas o tipo do evento. */
function logTenantMismatch(type: string): void {
  console.warn("[stripe webhook] tenant_mismatch_ignored", type);
}

/**
 * A conta do evento é a fonte da verdade para o estabelecimento. Um metadata
 * forjado dentro de uma conta conectada não pode apontar para assinatura de
 * outro tenant.
 */
async function belongsToEventAccount(
  row: SubscriptionRow | null,
  accountId: string | undefined,
): Promise<boolean> {
  if (!row || !accountId) return false;
  const account = await getAccountForPro(row.professional_id);
  return account?.stripe_account_id === accountId;
}

/**
 * Quando a linha local só foi encontrada pelo metadata do invoice/sessão,
 * confirma o vínculo buscando a Subscription dentro da conta do evento.
 */
async function remoteSubscriptionMatches(
  stripe: Stripe,
  subscriptionId: string | null | undefined,
  accountId: string | undefined,
  row: SubscriptionRow,
): Promise<boolean> {
  if (!subscriptionId || !accountId) return false;
  try {
    const current = await stripe.subscriptions.retrieve(subscriptionId, undefined, {
      stripeAccount: accountId,
    });
    const remoteLocalId =
      typeof current.metadata?.subscription_id === "string"
        ? current.metadata.subscription_id
        : null;
    // Se a Stripe não devolver o metadata, a validação da conta já é suficiente.
    return !remoteLocalId || remoteLocalId === row.id;
  } catch {
    return false;
  }
}

/**
 * Validação usada por todos os eventos de assinatura/pagamento: a conta do
 * evento precisa ser a conta conectada dona da linha local. Quando a linha foi
 * encontrada só pelo metadata, a Subscription é buscada dentro da conta do
 * evento para confirmar o vínculo.
 */
async function trustedSubscriptionRow(
  stripe: Stripe,
  subscriptionId: string | null | undefined,
  accountId: string | undefined,
  row: SubscriptionRow | null,
  type: string,
): Promise<SubscriptionRow | null> {
  if (!(await belongsToEventAccount(row, accountId))) {
    logTenantMismatch(type);
    return null;
  }
  if (!subscriptionId) {
    logTenantMismatch(type);
    return null;
  }
  const byStripeId = await findSubscriptionByStripeId(subscriptionId);
  if (byStripeId?.id === row?.id) return row;
  if (!(await remoteSubscriptionMatches(stripe, subscriptionId, accountId, row!))) {
    logTenantMismatch(type);
    return null;
  }
  return row;
}

async function findInvoiceTransaction(invoiceId: string): Promise<PaymentTransactionRow | null> {
  return restOne<PaymentTransactionRow>("payment_transactions", {
    select: "id,amount_cents,application_fee_amount,metadata,status",
    provider: "eq.stripe",
    provider_payment_id: `eq.${invoiceId}`,
  });
}

/** API 2026+: o período fica no item da assinatura, não na raiz. */
function periodFromSubscription(subscription: Stripe.Subscription): {
  start: number | null;
  end: number | null;
} {
  const item = subscription.items?.data?.[0];
  return { start: item?.current_period_start ?? null, end: item?.current_period_end ?? null };
}

/** API 2026+: invoice.subscription migrou para parent.subscription_details. */
function subscriptionIdFromInvoice(invoice: Stripe.Invoice): string | null {
  return stripeIdFrom(invoice.parent?.subscription_details?.subscription);
}

/**
 * metadata da assinatura é um snapshot imutável no invoice. Permite encontrar a
 * linha local mesmo se checkout.session.completed ainda não chegou (out-of-order).
 */
function localSubscriptionIdFromInvoice(invoice: Stripe.Invoice): string | null {
  const id = invoice.parent?.subscription_details?.metadata?.subscription_id;
  return typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id) ? id : null;
}

function feeFromInvoiceMetadata(invoice: Stripe.Invoice): number | null {
  const raw = invoice.parent?.subscription_details?.metadata?.saas_application_fee_amount;
  const value = typeof raw === "string" ? Number(raw) : typeof raw === "number" ? raw : NaN;
  return Number.isInteger(value) && value >= 0 ? value : null;
}

async function findRowForInvoice(
  invoice: Stripe.Invoice,
  subscriptionId: string | null,
): Promise<SubscriptionRow | null> {
  if (subscriptionId) {
    const byStripeId = await findSubscriptionByStripeId(subscriptionId);
    if (byStripeId) return byStripeId;
  }
  const localId = localSubscriptionIdFromInvoice(invoice);
  return localId ? findSubscriptionByLocalId(localId) : null;
}

async function syncPeriod(stripe: Stripe, subscriptionId: string, accountId: string) {
  const subscription = await stripe.subscriptions.retrieve(subscriptionId, undefined, {
    stripeAccount: accountId,
  });
  const row = await findSubscriptionByStripeId(subscriptionId);
  if (!row || !(await belongsToEventAccount(row, accountId))) {
    logTenantMismatch("syncPeriod");
    return;
  }

  const { start, end } = periodFromSubscription(subscription);
  await updateRow("customer_subscriptions", row.id, {
    status: mapSubscriptionStatus(subscription.status),
    current_period_start: unixToIso(start),
    current_period_end: unixToIso(end),
    cancel_at: unixToIso(subscription.cancel_at),
    canceled_at: unixToIso(subscription.canceled_at),
    usage_allowed: subscription.status === "active" || subscription.status === "trialing",
  });

  if (typeof start === "number" && typeof end === "number" && end > start) {
    // Fonte do período: snapshot contratado. Nunca a configuração atual de
    // plano_servicos (o estabelecimento pode ter alterado o plano no meio do
    // ciclo). A linha local é a primeira opção; o metadata imutável da
    // assinatura Stripe recupera o snapshot se o checkout não tiver gravado.
    let allowances = sanitizeAllowances(row.contracted_allowances);
    if (!allowances) {
      const fromMetadata = allowancesFromMetadata(subscription.metadata);
      if (fromMetadata) {
        allowances = fromMetadata;
        await updateRow("customer_subscriptions", row.id, { contracted_allowances: allowances });
        row.contracted_allowances = allowances;
      }
    }
    if (!allowances) {
      // Falha segura: não cria ciclo com benefícios diferentes do contratado.
      console.warn("[stripe] syncPeriod sem snapshot de benefícios para", row.id);
      return;
    }
    await rest(
      "subscription_periods",
      { on_conflict: "subscription_id,period_start" },
      {
        method: "POST",
        prefer: "return=minimal,resolution=ignore-duplicates",
        body: {
          subscription_id: row.id,
          period_start: new Date(start * 1000).toISOString(),
          period_end: new Date(end * 1000).toISOString(),
          allowances,
          status: "open",
        },
      },
    );
  }
}

// ---------------------------------------------------------------------------
// Sinal via Pix no agendamento
// ---------------------------------------------------------------------------

type DepositConfigRow = {
  deposit_enabled?: boolean | null;
  deposit_type?: string | null;
  deposit_value?: number | null;
  deposit_cancel_hours?: number | null;
  prepay_enabled?: boolean | null;
};

type DepositMetadata = {
  kind: "deposit";
  agendamento_id: string;
  access_code: string;
  professional_id: string;
  service_id: string;
  employee_id: string | null;
  starts_at: string;
  ends_at: string;
  client_name: string;
  client_phone: string;
  client_email: string | null;
  notes: string | null;
  service_snapshot_name: string;
  service_snapshot_price_cents: number;
  itens_snapshot: Array<Record<string, unknown>>;
  deposit_cents: number;
  paid_full?: boolean;
  cashback_used_cents?: number;
  finalized_at?: string;
  /** Claim do aviso ao dono: só quem grava isto dispara o push (1 vez). */
  owner_notified_at?: string;
  conflict?: boolean;
  refunded?: boolean;
};

type DepositTransactionRow = {
  id: string;
  professional_id: string | null;
  provider_payment_id: string | null;
  amount_cents?: number | null;
  metadata: DepositMetadata | null;
};

async function readDepositConfig(professionalId: string): Promise<DepositConfig> {
  for (const select of [
    "deposit_enabled,deposit_type,deposit_value,deposit_cancel_hours,prepay_enabled",
    "deposit_enabled,deposit_type,deposit_value,deposit_cancel_hours",
  ]) {
    try {
      const row = await restOne<DepositConfigRow>("profissionais", {
        select,
        id: `eq.${professionalId}`,
      });
      return parseDepositConfig(row as Record<string, unknown> | null);
    } catch {
      // sem a coluna nova, tenta o conjunto base
    }
  }
  return { ...DEPOSIT_DISABLED };
}

/**
 * Cria a sessão de Checkout (Pix) do sinal. O valor é calculado no servidor a
 * partir dos serviços/produtos do banco; o cliente nunca informa preço.
 */
export async function handleDepositCheckout(request: Request): Promise<Response> {
  if (request.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405);
  assertSameOrigin(request);
  assertStripeChargeAllowed(request);
  const body = await readJson(request);

  const slug = typeof body.slug === "string" ? body.slug.trim() : "";
  const serviceIds = Array.isArray(body.service_ids)
    ? [
        ...new Set(
          body.service_ids.filter((v): v is string => typeof v === "string" && UUID_KEY_RE.test(v)),
        ),
      ]
    : [];
  const productIds = Array.isArray(body.product_ids)
    ? [
        ...new Set(
          body.product_ids.filter((v): v is string => typeof v === "string" && UUID_KEY_RE.test(v)),
        ),
      ]
    : [];
  const employeeId =
    typeof body.employee_id === "string" && UUID_KEY_RE.test(body.employee_id)
      ? body.employee_id
      : null;
  const startsAt = typeof body.starts_at === "string" ? new Date(body.starts_at) : null;
  const endsAt = typeof body.ends_at === "string" ? new Date(body.ends_at) : null;
  const clientName = typeof body.client_name === "string" ? body.client_name.trim() : "";
  const clientPhone =
    typeof body.client_phone === "string" ? normalizeBRNumber(body.client_phone) : "";
  const clientEmail =
    typeof body.client_email === "string" ? body.client_email.trim().toLowerCase() : "";
  const notes = typeof body.notes === "string" ? body.notes.trim().slice(0, 500) : "";

  if (!slug) throw new StripeBillingError(400, "Estabelecimento inválido.");
  if (
    serviceIds.length === 0 ||
    serviceIds.length > MAX_DEPOSIT_ITEMS ||
    productIds.length > MAX_DEPOSIT_ITEMS
  ) {
    throw new StripeBillingError(400, "Selecione pelo menos um serviço.");
  }
  // Futuro + teto de antecedência/duração (mesma janela do booking
  // público): sem isto a API direta abria checkout de sinal para
  // horário passado ou anos à frente.
  const windowError = validateDepositWindow(startsAt, endsAt);
  if (windowError || !startsAt || !endsAt) {
    throw new StripeBillingError(400, windowError ?? "Horário inválido.");
  }
  if (clientName.length < 2 || clientName.length > 120) {
    throw new StripeBillingError(400, "Informe seu nome.");
  }
  if (!/^[0-9]{10,11}$/.test(clientPhone)) {
    throw new StripeBillingError(400, "Informe um WhatsApp válido.");
  }
  if (clientEmail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(clientEmail)) {
    throw new StripeBillingError(400, "E-mail inválido.");
  }

  const pro = await restOne<ProfessionalRow>("profissionais", {
    select: "id,slug,business_name,user_id",
    slug: `eq.${slug}`,
  });
  if (!pro) throw new StripeBillingError(404, "Estabelecimento não encontrado.");

  // Captcha na mesma requisição (antes era oracle separado que consumia o
  // token sem amarrar ao checkout) + pausa do SaaS: sinal não é desvio
  // para agendar em estabelecimento pausado.
  await assertCaptcha(request, body.captchaToken);
  await assertSaasPublicPageActive(pro.id);

  const config = await readDepositConfig(pro.id);
  const payFull = body.pay_full === true;
  if (payFull && !config.prepayEnabled && !(config.enabled && config.type === "full")) {
    throw new StripeBillingError(
      409,
      "Este estabelecimento não aceita pagamento antecipado do total.",
    );
  }
  if (!payFull && !config.enabled) {
    throw new StripeBillingError(409, "Este estabelecimento não cobra sinal no agendamento.");
  }
  const account = requireAccountForPro(await getAccountForPro(pro.id));

  if (employeeId) {
    const employee = await restOne<{ id: string }>("funcionarios", {
      select: "id",
      id: `eq.${employeeId}`,
      professional_id: `eq.${pro.id}`,
      is_active: "eq.true",
    });
    if (!employee) throw new StripeBillingError(400, "Profissional inválido.");
  }

  // Serviços e produtos vêm do banco: posse e preço nunca são confiados ao cliente.
  const services = await restList<{
    id: string;
    name: string;
    price_cents: number;
    duration_minutes: number;
  }>("servicos", {
    select: "id,name,price_cents,duration_minutes",
    professional_id: `eq.${pro.id}`,
    is_active: "eq.true",
    id: `in.(${serviceIds.join(",")})`,
  });
  if (services.length !== serviceIds.length) {
    throw new StripeBillingError(400, "Serviço inválido.");
  }
  const orderedServices = serviceIds.map((id) => services.find((s) => s.id === id)!);

  const products =
    productIds.length > 0
      ? await restList<{ id: string; name: string; price_cents: number }>("produtos", {
          select: "id,name,price_cents",
          professional_id: `eq.${pro.id}`,
          is_active: "eq.true",
          id: `in.(${productIds.join(",")})`,
        })
      : [];
  if (products.length !== productIds.length) {
    throw new StripeBillingError(400, "Produto inválido.");
  }

  const expectedMinutes = orderedServices.reduce((a, s) => a + s.duration_minutes, 0);
  const actualMinutes = Math.round((endsAt.getTime() - startsAt.getTime()) / 60_000);
  if (actualMinutes !== expectedMinutes) {
    throw new StripeBillingError(400, "Horário inválido para os serviços selecionados.");
  }

  const totalCents =
    orderedServices.reduce((a, s) => a + s.price_cents, 0) +
    products.reduce((a, p) => a + p.price_cents, 0);
  if (
    !Number.isSafeInteger(totalCents) ||
    totalCents <= 0 ||
    totalCents > MAX_DEPOSIT_TOTAL_CENTS
  ) {
    throw new StripeBillingError(409, "Valor do agendamento fora do limite para pagamento online.");
  }
  let cashbackUsedCents = 0;
  if (payFull && body.use_cashback === true) {
    const balance = await fetchUsableCashbackBalanceCents({
      professionalId: pro.id,
      phone: clientPhone,
    }).catch(() => 0);
    cashbackUsedCents = Math.max(0, Math.min(balance, Math.max(0, totalCents - 50)));
  }
  const depositCents = payFull
    ? totalCents - cashbackUsedCents
    : depositAmountCents(config, totalCents);
  if (depositCents < 100) {
    throw new StripeBillingError(
      409,
      payFull
        ? "O valor a pagar é menor que o mínimo de R$ 1,00."
        : "O sinal configurado é menor que o mínimo de R$ 1,00.",
    );
  }

  // Janela de funcionamento/bloqueios (mesma regra da UI e do booking
  // avulso): sem isso o sinal agendava fora do horário via API direta.
  await assertScheduleAvailable({
    professionalId: pro.id,
    employeeId,
    startsAt,
    endsAt,
  });

  // Mesma regra do trigger agendamentos_sem_sobreposicao (migração
  // 20261221000000): agendamento sem responsável ocupa o estabelecimento
  // inteiro. Com funcionário, conflita com ele mesmo e com os sem
  // responsável; sem funcionário, conflita com qualquer um do
  // estabelecimento. Funcionários diferentes podem atender em paralelo.
  const conflictScope: Record<string, string> = employeeId
    ? {
        professional_id: `eq.${pro.id}`,
        or: `(employee_id.eq.${employeeId},employee_id.is.null)`,
      }
    : { professional_id: `eq.${pro.id}` };
  const conflicts = await restList<{ id: string }>("agendamentos", {
    select: "id",
    // Só 'confirmed' ocupa horário (constraint, trigger e busy);
    // 'completed' futuro não pode barrar o sinal de um slot oferecido.
    status: "eq.confirmed",
    starts_at: `lt.${endsAt.toISOString()}`,
    ends_at: `gt.${startsAt.toISOString()}`,
    ...conflictScope,
  });
  if (conflicts.length > 0) {
    throw new StripeBillingError(409, "Esse horário acabou de ser reservado. Escolha outro.");
  }

  const agendamentoId = crypto.randomUUID();
  const metadata: DepositMetadata = {
    kind: "deposit",
    agendamento_id: agendamentoId,
    access_code: sixDigitCode(),
    professional_id: pro.id,
    service_id: orderedServices[0].id,
    employee_id: employeeId,
    starts_at: startsAt.toISOString(),
    ends_at: endsAt.toISOString(),
    client_name: clientName,
    client_phone: clientPhone,
    client_email: clientEmail || null,
    notes: notes || null,
    service_snapshot_name: orderedServices.map((s) => s.name).join(" + "),
    service_snapshot_price_cents: totalCents,
    itens_snapshot: [
      ...orderedServices.slice(1).map((s) => ({
        tipo: "servico",
        id: s.id,
        nome: s.name,
        preco_cents: s.price_cents,
      })),
      ...products.map((p) => ({
        tipo: "produto",
        id: p.id,
        nome: p.name,
        preco_cents: p.price_cents,
      })),
    ],
    deposit_cents: depositCents,
    paid_full: payFull,
    cashback_used_cents: cashbackUsedCents,
  };

  const transactionId = crypto.randomUUID();
  await insertRow("payment_transactions", {
    id: transactionId,
    provider: "stripe",
    professional_id: pro.id,
    subscription_type: "customer",
    amount_cents: depositCents,
    application_fee_amount: 0,
    currency: "BRL",
    status: "pending",
    kind: "single",
    metadata,
  });

  const stripe = await getStripe();
  const session = await stripe.checkout.sessions.create(
    {
      mode: "payment",
      // Métodos de pagamento (Pix, cartão...) vêm da configuração da conta
      // Connect: a API atual não aceita mais payment_method_types no Checkout.
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: "brl",
            unit_amount: depositCents,
            product_data: {
              name: `${payFull ? "Pagamento antecipado" : "Sinal"} · ${pro.business_name}`.slice(
                0,
                120,
              ),
            },
          },
        },
      ],
      metadata: { kind: "deposit", deposit_id: transactionId },
      payment_intent_data: { metadata: { kind: "deposit", deposit_id: transactionId } },
      success_url: `${siteUrl(request)}/p/${pro.slug}?deposit=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${siteUrl(request)}/p/${pro.slug}?deposit=cancel`,
    },
    { stripeAccount: account.stripe_account_id },
  );

  if (!session.url) throw new StripeBillingError(500, "Não foi possível iniciar o pagamento.");
  await updateRow("payment_transactions", transactionId, { provider_payment_id: session.id });

  return jsonResponse({ url: session.url, sessionId: session.id, depositCents });
}

/** Estado real do sinal no Stripe (a URL de retorno nunca é prova de pagamento). */
export async function handleDepositStatus(request: Request): Promise<Response> {
  if (request.method !== "GET") return jsonResponse({ error: "method_not_allowed" }, 405);
  // Status reconcilia e marca pago: mesma trava das criações de cobrança.
  assertStripeChargeAllowed(request);
  const url = new URL(request.url);
  const sessionId = url.searchParams.get("session_id") ?? "";
  const slug = url.searchParams.get("slug") ?? "";
  if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId) || !slug) {
    throw new StripeBillingError(400, "Sessão inválida.");
  }

  const pro = await restOne<ProfessionalRow>("profissionais", {
    select: "id,slug,business_name,user_id",
    slug: `eq.${slug}`,
  });
  if (!pro) throw new StripeBillingError(404, "Estabelecimento não encontrado.");
  const account = requireAccountForPro(await getAccountForPro(pro.id));

  const stripe = await getStripe();
  const session = await stripe.checkout.sessions.retrieve(sessionId, undefined, {
    stripeAccount: account.stripe_account_id,
  });
  const depositId =
    typeof session.metadata?.deposit_id === "string" ? session.metadata.deposit_id : "";
  if (!depositId) throw new StripeBillingError(404, "Pagamento não encontrado.");

  const transaction = await restOne<DepositTransactionRow>("payment_transactions", {
    select: "id,professional_id,provider_payment_id,metadata",
    id: `eq.${depositId}`,
  });
  if (
    !transaction ||
    transaction.professional_id !== pro.id ||
    transaction.provider_payment_id !== session.id
  ) {
    throw new StripeBillingError(404, "Pagamento não encontrado.");
  }

  if (session.payment_status !== "paid") {
    return jsonResponse({
      status: session.status === "expired" ? "expired" : session.payment_status,
      paid: false,
      accessCode: null,
      appointmentId: null,
      startsAt: null,
      serviceName: null,
      priceCents: null,
      conflict: false,
    });
  }

  const result = await finalizeDepositPayment(stripe, session, account.stripe_account_id);
  return jsonResponse({
    status: "paid",
    paid: true,
    priceCents: transaction.metadata?.service_snapshot_price_cents ?? null,
    ...result,
  });
}

/**
 * Avisa o dono (push) uma única vez por sinal/total confirmado. O claim é
 * o PATCH condicional em metadata.owner_notified_at: webhook, retorno do
 * checkout e reentrega disputam, só um grava e só esse envia. Falha de
 * push nunca derruba a confirmação — o comprovante em Dinheiro é o
 * registro; se o envio falhar depois do claim, o badge do painel cobre.
 */
async function claimAndNotifyOwnerDeposit(
  transaction: DepositTransactionRow,
  metadata: DepositMetadata,
): Promise<void> {
  if (metadata.owner_notified_at) return;
  try {
    const claimed = await rest<unknown[]>(
      "payment_transactions",
      { id: `eq.${transaction.id}`, "metadata->>owner_notified_at": "is.null" },
      {
        method: "PATCH",
        prefer: "return=representation",
        body: {
          metadata: { ...metadata, owner_notified_at: new Date().toISOString() },
        },
      },
    );
    if (!Array.isArray(claimed) || claimed.length === 0) return;
    await notifyOwnerDepositPaid({
      professionalId: metadata.professional_id,
      transactionId: transaction.id,
      amountCents: metadata.deposit_cents ?? transaction.amount_cents ?? 0,
      paidFull: metadata.paid_full === true,
      clientName: metadata.client_name ?? null,
      serviceName: metadata.service_snapshot_name ?? null,
      startsAt: metadata.starts_at ?? null,
    });
  } catch (error) {
    console.error("[deposit] aviso ao dono falhou (comprovante no painel segue)", error);
  }
}

/**
 * Grava o agendamento depois do Pix confirmado. Idempotente pelo id do
 * agendamento; em conflito de horário, reembolsa o sinal automaticamente.
 * Ao confirmar, dispara o aviso ao dono (push, 1 vez) — o comprovante
 * visível é esta mesma linha em payment_transactions (Dinheiro).
 */
async function finalizeDepositPayment(
  stripe: Stripe,
  session: Stripe.Checkout.Session,
  accountId: string,
): Promise<{
  accessCode: string | null;
  appointmentId: string | null;
  startsAt: string | null;
  serviceName: string | null;
  conflict: boolean;
}> {
  const empty = {
    accessCode: null,
    appointmentId: null,
    startsAt: null,
    serviceName: null,
    conflict: false,
  };
  const depositId =
    typeof session.metadata?.deposit_id === "string" ? session.metadata.deposit_id : "";
  if (!depositId) return empty;

  const transaction = await restOne<DepositTransactionRow>("payment_transactions", {
    select: "id,professional_id,provider_payment_id,amount_cents,metadata",
    id: `eq.${depositId}`,
  });
  const metadata = transaction?.metadata;
  if (!transaction || !metadata?.agendamento_id) return empty;

  const base = {
    accessCode: metadata.access_code ?? null,
    appointmentId: metadata.agendamento_id,
    startsAt: metadata.starts_at ?? null,
    serviceName: metadata.service_snapshot_name ?? null,
  };
  if (metadata.conflict) return { ...base, conflict: true };

  const account = await getAccountForPro(metadata.professional_id);
  if (account?.stripe_account_id !== accountId) {
    logTenantMismatch("deposit.finalize");
    return { ...base, conflict: false };
  }

  if (metadata.finalized_at) {
    // Já confirmado antes (webhook/retorno): se o aviso ao dono ficou
    // pendente (queda entre confirmar e avisar), o claim tenta agora.
    await claimAndNotifyOwnerDeposit(transaction, metadata);
    return { ...base, conflict: false };
  }

  try {
    await insertRow(
      "agendamentos",
      {
        id: metadata.agendamento_id,
        professional_id: metadata.professional_id,
        service_id: metadata.service_id,
        employee_id: metadata.employee_id,
        starts_at: metadata.starts_at,
        ends_at: metadata.ends_at,
        client_name: metadata.client_name,
        client_phone: metadata.client_phone,
        client_email: metadata.client_email,
        notes: metadata.notes,
        service_snapshot_name: metadata.service_snapshot_name,
        service_snapshot_price_cents: metadata.service_snapshot_price_cents,
        itens_snapshot: metadata.itens_snapshot,
        access_code: metadata.access_code,
        ...(metadata.cashback_used_cents
          ? { cashback_used_cents: metadata.cashback_used_cents }
          : {}),
      },
      "return=minimal,resolution=ignore-duplicates",
      { on_conflict: "id" },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (!/no_conflito_agendamentos|exclusion|23P01/i.test(message)) throw error;

    const paymentIntent = stripeIdFrom(session.payment_intent);
    let refunded = false;
    if (paymentIntent) {
      try {
        await stripe.refunds.create(
          { payment_intent: paymentIntent },
          { stripeAccount: accountId },
        );
        refunded = true;
      } catch (refundError) {
        console.error("[deposit] não foi possível reembolsar o sinal", refundError);
      }
    }
    await updateRow("payment_transactions", transaction.id, {
      status: refunded ? "refunded" : "pending",
      metadata: { ...metadata, conflict: true, refunded },
    });
    return { ...base, conflict: true };
  }

  // Confirmação condicional: webhook e retorno do checkout podem chegar
  // juntos; quem perde não sobrescreve o metadata (nem apaga o claim do
  // aviso ao dono) de quem venceu.
  const finalizedAt = new Date().toISOString();
  const finalizedMetadata = { ...metadata, finalized_at: finalizedAt };
  await rest(
    "payment_transactions",
    { id: `eq.${transaction.id}`, "metadata->>finalized_at": "is.null" },
    {
      method: "PATCH",
      prefer: "return=minimal",
      body: { status: "confirmed", metadata: finalizedMetadata },
    },
  );
  await claimAndNotifyOwnerDeposit(transaction, finalizedMetadata);
  return { ...base, conflict: false };
}

// ---------------------------------------------------------------------------
// Pedidos de produto (Pix/cartão via Stripe + entrega opcional)
// ---------------------------------------------------------------------------

type ProductSaleConfigRow = {
  product_sales_enabled?: boolean | null;
  delivery_enabled?: boolean | null;
  delivery_fee_cents?: number | null;
  delivery_free_above_cents?: number | null;
  delivery_eta_text?: string | null;
  delivery_area_text?: string | null;
};

const PRODUCT_SALE_COLUMNS =
  "product_sales_enabled,delivery_enabled,delivery_fee_cents,delivery_free_above_cents,delivery_eta_text,delivery_area_text";
const DISCOUNT_COLUMNS =
  "pix_discount_enabled,pix_discount_percent,qty_discount_enabled,qty_discount_min_quantity,qty_discount_type,qty_discount_value";

async function readProductSaleConfig(professionalId: string): Promise<ProductSaleConfig> {
  // Com as colunas de desconto; sem a migração de descontos, cai para as
  // colunas base (venda segue, só sem desconto).
  for (const columns of [`${PRODUCT_SALE_COLUMNS},${DISCOUNT_COLUMNS}`, PRODUCT_SALE_COLUMNS]) {
    try {
      const row = await restOne<ProductSaleConfigRow>("profissionais", {
        select: columns,
        id: `eq.${professionalId}`,
      });
      return parseProductSaleConfig(row as Record<string, unknown> | null);
    } catch {
      // tenta o próximo conjunto de colunas
    }
  }
  // Migração de pedidos ainda não aplicada: venda desligada.
  return { ...PRODUCT_SALE_DISABLED };
}
const DEPOSIT_COLUMNS =
  "deposit_enabled,deposit_type,deposit_value,deposit_cancel_hours,prepay_enabled";
const DEPOSIT_COLUMNS_BASE = "deposit_enabled,deposit_type,deposit_value,deposit_cancel_hours";

async function readConfigRow(
  professionalId: string,
  columns: string,
): Promise<Record<string, unknown> | null> {
  try {
    const row = await restOne<Record<string, unknown>>("profissionais", {
      select: columns,
      id: `eq.${professionalId}`,
    });
    return row ?? null;
  } catch {
    // Migração ainda não aplicada: configuração ausente = recurso desligado.
    return null;
  }
}

/**
 * Configuração pública da loja para a página /p/:slug (venda de produtos
 * + sinal Pix), lida com service_role.
 *
 * Por que não ler direto do Supabase no navegador: os grants por coluna
 * dessas configurações foram concedidos só ao papel anon; visitante
 * logado (papel authenticated, ex.: o dono testando a própria página)
 * recebia permission denied, a leitura caía no fallback "desligado" e a
 * página exigia serviço mesmo com a venda ativada nas Configurações.
 * Aqui a resposta é a mesma para anônimo e logado, sem depender de grant.
 * Só colunas de configuração pública saem daqui — nada privado.
 */
export async function handlePublicStoreConfig(request: Request): Promise<Response> {
  if (request.method !== "GET") return jsonResponse({ error: "method_not_allowed" }, 405);
  const slug = cleanText(new URL(request.url).searchParams.get("slug"), 120);
  if (!slug) throw new StripeBillingError(400, "Estabelecimento inválido.");
  const pro = await restOne<ProfessionalRow>("profissionais", {
    select: "id,slug,business_name,user_id",
    slug: `eq.${slug}`,
  });
  if (!pro) throw new StripeBillingError(404, "Estabelecimento não encontrado.");
  const [productSaleWithDiscounts, depositWithPrepay] = await Promise.all([
    readConfigRow(pro.id, `${PRODUCT_SALE_COLUMNS},${DISCOUNT_COLUMNS}`),
    readConfigRow(pro.id, DEPOSIT_COLUMNS),
  ]);
  const deposit = depositWithPrepay ?? (await readConfigRow(pro.id, DEPOSIT_COLUMNS_BASE));
  // Sem a migração de descontos a leitura combinada falha inteira:
  // relê só as colunas base para a venda não cair no "desligado".
  const productSale =
    productSaleWithDiscounts ?? (await readConfigRow(pro.id, PRODUCT_SALE_COLUMNS));
  const cashback = await readConfigRow(pro.id, "cashback_enabled,cashback_percent");
  return jsonResponse({ product_sale: productSale, deposit, cashback });
}

function cleanText(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

// ---------------------------------------------------------------------------
// Cupons (validação no servidor; uso registrado só após pagamento)
// ---------------------------------------------------------------------------

function isMissingSchemaMessage(message: string): boolean {
  return /42P01|42703|PGRST202|PGRST204|PGRST205|does not exist|could not find/i.test(message);
}

/** Contagem exata via PostgREST (Content-Range), sem baixar as linhas. */
async function countRows(table: string, params: Record<string, string>): Promise<number> {
  const key = requireEnv("SUPABASE_SERVICE_ROLE_KEY");
  const url = new URL(`${baseUrl()}/rest/v1/${table}`);
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
  url.searchParams.set("select", "id");
  const headers: Record<string, string> = {
    apikey: key,
    prefer: "count=exact",
    range: "0-0",
  };
  if (!key.startsWith("sb_secret_") && !key.startsWith("sb_publishable_")) {
    headers.authorization = `Bearer ${key}`;
  }
  const response = await fetch(url, { method: "GET", headers });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    console.error("[supabase-rest]", table, response.status, detail.slice(0, 300));
    throw new StripeBillingError(
      502,
      `O banco de dados recusou a consulta (${table}, HTTP ${response.status}). Toque em Tentar de novo; se persistir, verifique as chaves do Supabase nos secrets.`,
    );
  }
  const range = response.headers.get("content-range") ?? "";
  const total = Number(range.split("/")[1]);
  return Number.isFinite(total) ? total : 0;
}

const COUPON_RESERVATION_WINDOW_MS = 35 * 60 * 1000;

/**
 * Usos que contam para os limites: pagos (cupom_usos) + reservas de
 * pedidos pending recentes com o mesmo cupom (checkout aberto). A
 * reserva evita duas compras simultâneas furarem o limite; o registro
 * definitivo, atômico, só nasce na confirmação (register_coupon_use).
 */
async function couponUseCounts(
  coupon: Coupon,
  clientPhone: string,
  clientEmail: string,
): Promise<{ totalUses: number; clientUses: number }> {
  const paidTotal = await countRows("cupom_usos", { coupon_id: `eq.${coupon.id}` });
  let paidClient = 0;
  if (clientPhone || clientEmail) {
    const orParts = [
      clientPhone ? `client_phone.eq.${clientPhone}` : "",
      clientEmail ? `client_email.eq.${clientEmail}` : "",
    ].filter(Boolean);
    paidClient = await countRows("cupom_usos", {
      coupon_id: `eq.${coupon.id}`,
      or: `(${orParts.join(",")})`,
    });
  }
  const since = new Date(Date.now() - COUPON_RESERVATION_WINDOW_MS).toISOString();
  const pending = await restList<{ client_phone: string | null; client_email: string | null }>(
    "pedidos",
    {
      select: "client_phone,client_email",
      coupon_id: `eq.${coupon.id}`,
      payment_status: "eq.pending",
      created_at: `gte.${since}`,
      limit: "500",
    },
  );
  const pendingClient = pending.filter(
    (row) =>
      (clientPhone && row.client_phone === clientPhone) ||
      (clientEmail && (row.client_email ?? "").toLowerCase() === clientEmail),
  ).length;
  return {
    totalUses: paidTotal + pending.length,
    clientUses: paidClient + pendingClient,
  };
}

/**
 * Resolve e valida o cupom digitado. Código vazio = sem cupom. Qualquer
 * problema vira erro claro para o cliente (nunca desconto silencioso
 * nem preço cheio sem avisar que o cupom não valeu).
 */
async function resolveCoupon(input: {
  professionalId: string;
  code: string;
  subtotalCents: number;
  clientPhone: string;
  clientEmail: string;
}): Promise<Coupon | null> {
  if (!input.code) return null;
  if (!isValidCouponCode(input.code)) {
    throw new StripeBillingError(400, "Cupom inválido.");
  }
  let rows: Record<string, unknown>[];
  try {
    rows = await restList<Record<string, unknown>>("cupons", {
      select: "*",
      professional_id: `eq.${input.professionalId}`,
      // Case-insensitive; "_" é curinga no ilike, por isso o escape.
      code: `ilike.${input.code.replace(/_/g, "\\_")}`,
      limit: "1",
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (isMissingSchemaMessage(message)) {
      throw new StripeBillingError(409, "Cupons ainda não foram instalados neste estabelecimento.");
    }
    throw error;
  }
  const coupon = parseCoupon(rows[0] ?? null);
  const counts = coupon
    ? await couponUseCounts(coupon, input.clientPhone, input.clientEmail)
    : { totalUses: 0, clientUses: 0 };
  const validation = validateCoupon(coupon, {
    now: new Date(),
    subtotalCents: input.subtotalCents,
    totalUses: counts.totalUses,
    clientUses: counts.clientUses,
    clientKnown: Boolean(input.clientPhone || input.clientEmail),
  });
  if (!validation.ok) throw new StripeBillingError(400, validation.message);
  return coupon;
}

function parseCheckoutItems(body: Record<string, unknown>): Map<string, number> {
  const rawItems = Array.isArray(body.items) ? body.items : [];
  const itemMap = new Map<string, number>();
  for (const raw of rawItems) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    const productId = typeof item.product_id === "string" ? item.product_id : "";
    const quantity =
      typeof item.quantity === "number" && Number.isFinite(item.quantity)
        ? Math.round(item.quantity)
        : 0;
    if (!UUID_KEY_RE.test(productId) || quantity < 1 || quantity > 99) continue;
    itemMap.set(productId, Math.min(99, (itemMap.get(productId) ?? 0) + quantity));
  }
  return itemMap;
}

type CheckoutProductRow = {
  id: string;
  name: string;
  price_cents: number;
  stock_quantity?: number | null;
};

async function fetchCheckoutProducts(
  professionalId: string,
  productIds: string[],
): Promise<CheckoutProductRow[]> {
  try {
    return await restList<CheckoutProductRow>("produtos", {
      select: "id,name,price_cents,stock_quantity",
      professional_id: `eq.${professionalId}`,
      is_active: "eq.true",
      id: `in.(${productIds.join(",")})`,
    });
  } catch (error) {
    // Migração de estoque ainda não aplicada: sem controle, venda segue.
    const message = error instanceof Error ? error.message : "";
    if (!/stock_quantity|42703|PGRST204/i.test(message)) throw error;
    return restList<CheckoutProductRow>("produtos", {
      select: "id,name,price_cents",
      professional_id: `eq.${professionalId}`,
      is_active: "eq.true",
      id: `in.(${productIds.join(",")})`,
    });
  }
}

/**
 * Prévia do cupom no carrinho: valida código/validade/limites/escopo/
 * mínimo e devolve o desconto na ordem quantidade → cupom. Não reserva
 * nada; o checkout revalida e o uso só conta após o pagamento.
 */
export async function handleCouponValidate(request: Request): Promise<Response> {
  if (request.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405);
  assertSameOrigin(request);
  const body = await readJson(request);
  const slug = cleanText(body.slug, 120);
  const code = normalizeCouponCode(body.coupon_code);
  const clientPhone =
    typeof body.client_phone === "string" ? normalizeBRNumber(body.client_phone) : "";
  const clientEmail = cleanText(body.client_email, 160).toLowerCase();
  const itemMap = parseCheckoutItems(body);
  const productIds = [...itemMap.keys()];
  if (!slug || productIds.length === 0 || productIds.length > 30) {
    throw new StripeBillingError(400, "Selecione pelo menos um produto.");
  }
  const pro = await restOne<ProfessionalRow>("profissionais", {
    select: "id,slug,business_name,user_id",
    slug: `eq.${slug}`,
  });
  if (!pro) throw new StripeBillingError(404, "Estabelecimento não encontrado.");
  const config = await readProductSaleConfig(pro.id);
  const products = await fetchCheckoutProducts(pro.id, productIds);
  if (products.length !== productIds.length) {
    throw new StripeBillingError(400, "Produto inválido.");
  }
  const subtotalCents = productIds.reduce((sum, id) => {
    const product = products.find((item) => item.id === id)!;
    return sum + product.price_cents * itemMap.get(id)!;
  }, 0);
  const totalQuantity = [...itemMap.values()].reduce((sum, qty) => sum + qty, 0);
  const coupon = await resolveCoupon({
    professionalId: pro.id,
    code,
    subtotalCents,
    clientPhone: /^[0-9]{10,11}$/.test(clientPhone) ? clientPhone : "",
    clientEmail,
  });
  if (!coupon) throw new StripeBillingError(400, "Informe o código do cupom.");
  const breakdown = computeDiscounts({
    subtotalCents,
    totalQuantity,
    deliveryFeeCents: 0,
    config: config.discounts,
    coupon,
    paymentChoice: "outros",
  });
  return jsonResponse({
    code: coupon.code,
    label: couponValueLabel(coupon),
    type: coupon.type,
    value: coupon.value,
    couponDiscountCents: breakdown.couponDiscountCents,
  });
}

/**
 * Cria o pedido e a sessão de Checkout (Pix/cartão) na conta conectada.
 * Preços e taxa de entrega são recalculados do banco; o cliente nunca
 * informa valor. Pedido nasce pending e só vira paid no webhook/status.
 */
export async function handleProductOrderCheckout(request: Request): Promise<Response> {
  if (request.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405);
  assertSameOrigin(request);
  assertStripeChargeAllowed(request);
  const body = await readJson(request);

  const slug = cleanText(body.slug, 120);
  const method: FulfillmentMethod = body.method === "entrega" ? "entrega" : "retirada";
  const clientName = cleanText(body.client_name, 120);
  const clientPhone =
    typeof body.client_phone === "string" ? normalizeBRNumber(body.client_phone) : "";
  const clientEmail = cleanText(body.client_email, 160).toLowerCase();

  const itemMap = parseCheckoutItems(body);
  const productIds = [...itemMap.keys()];
  // Escolha do cliente: "pix" (sessão restrita a Pix, com desconto se o
  // dono configurou) ou "outros" (preço cheio). Ausente = fluxo antigo,
  // métodos da conta Connect sem restrição.
  const paymentChoice: PaymentChoice | null =
    body.payment_method === "pix" ? "pix" : body.payment_method === "outros" ? "outros" : null;
  const couponCode = normalizeCouponCode(body.coupon_code);

  if (!slug) throw new StripeBillingError(400, "Estabelecimento inválido.");
  if (productIds.length === 0 || productIds.length > 30) {
    throw new StripeBillingError(400, "Selecione pelo menos um produto.");
  }
  if (clientName.length < 2) throw new StripeBillingError(400, "Informe seu nome.");
  if (!/^[0-9]{10,11}$/.test(clientPhone)) {
    throw new StripeBillingError(400, "Informe um WhatsApp válido.");
  }
  if (clientEmail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(clientEmail)) {
    throw new StripeBillingError(400, "E-mail inválido.");
  }

  const pro = await restOne<ProfessionalRow>("profissionais", {
    select: "id,slug,business_name,user_id",
    slug: `eq.${slug}`,
  });
  if (!pro) throw new StripeBillingError(404, "Estabelecimento não encontrado.");

  await assertCaptcha(request, body.captchaToken);
  await assertSaasPublicPageActive(pro.id);

  const config = await readProductSaleConfig(pro.id);
  if (!config.enabled) {
    throw new StripeBillingError(409, "Este estabelecimento não vende produtos online.");
  }
  if (method === "entrega" && !config.deliveryEnabled) {
    throw new StripeBillingError(409, "Este estabelecimento não faz entrega.");
  }
  const account = requireAccountForPro(await getAccountForPro(pro.id));

  const addressRaw =
    body.address && typeof body.address === "object"
      ? (body.address as Record<string, unknown>)
      : {};
  const address = {
    street: cleanText(addressRaw.street, 160),
    number: cleanText(addressRaw.number, 30),
    neighborhood: cleanText(addressRaw.neighborhood, 80),
    complement: cleanText(addressRaw.complement, 80),
    reference: cleanText(addressRaw.reference, 120),
    city: cleanText(addressRaw.city, 80),
    state: cleanText(addressRaw.state, 2).toUpperCase(),
  };
  if (method === "entrega") {
    if (!address.street || !address.number || !address.neighborhood || !address.city) {
      throw new StripeBillingError(400, "Informe o endereço de entrega completo.");
    }
    if (!/^[A-Z]{2}$/.test(address.state)) {
      throw new StripeBillingError(400, "Informe a UF do endereço (ex.: CE).");
    }
  }

  const products = await fetchCheckoutProducts(pro.id, productIds);
  if (products.length !== productIds.length) {
    throw new StripeBillingError(400, "Produto inválido.");
  }
  const items = productIds.map((id) => {
    const product = products.find((p) => p.id === id)!;
    return { product, quantity: itemMap.get(id)! };
  });

  // Estoque: quantidade precisa caber no disponível, descontando o que
  // pedidos pending recentes já reservaram (checkout aberto pagando Pix).
  // É uma checagem de cortesia/anti-oversell comum; a garantia final é a
  // baixa atômica na confirmação do pagamento (decrement_product_stock),
  // que nunca deixa o estoque negativo e marca o pedido para atenção se
  // uma corrida/boleto tardio vender além do estoque.
  const reservedByProduct = await reservedStockByProduct(pro.id, productIds);
  const shortage = stockShortageMessage(
    items.map((item) => ({
      name: item.product.name,
      quantity: item.quantity,
      stock: parseStockQuantity(item.product.stock_quantity),
      reserved: reservedByProduct.get(item.product.id) ?? 0,
    })),
  );
  if (shortage) throw new StripeBillingError(409, shortage);
  const totals = orderTotals(
    config,
    method,
    items.map((item) => ({ priceCents: item.product.price_cents, quantity: item.quantity })),
  );
  // Descontos recalculados no servidor, na ordem quantidade → cupom →
  // Pix sobre o restante; entrega fora; piso de R$ 0,50 no total.
  const coupon = await resolveCoupon({
    professionalId: pro.id,
    code: couponCode,
    subtotalCents: totals.subtotalCents,
    clientPhone,
    clientEmail,
  });
  const breakdown = computeDiscounts({
    subtotalCents: totals.subtotalCents,
    totalQuantity: items.reduce((sum, item) => sum + item.quantity, 0),
    deliveryFeeCents: totals.deliveryFeeCents,
    config: config.discounts,
    coupon,
    paymentChoice: paymentChoice ?? "outros",
  });
  if (breakdown.totalCents < MIN_ORDER_TOTAL_CENTS) {
    throw new StripeBillingError(409, "O pedido é menor que o mínimo de R$ 0,50.");
  }
  // Cashback após descontos, fora da entrega, piso R$ 0,50. Débito só
  // no pagamento confirmado (trigger); aqui o servidor confere o saldo.
  let cashbackUsedCents = 0;
  if (body.use_cashback === true) {
    const balance = await fetchUsableCashbackBalanceCents({
      professionalId: pro.id,
      phone: clientPhone,
    }).catch(() => 0);
    cashbackUsedCents = Math.max(
      0,
      Math.min(balance, breakdown.totalCents - totals.deliveryFeeCents - MIN_ORDER_TOTAL_CENTS),
    );
  }
  const finalTotalCents = breakdown.totalCents - cashbackUsedCents;

  const orderId = crypto.randomUUID();
  const orderBase = {
    id: orderId,
    professional_id: pro.id,
    client_name: clientName,
    client_phone: clientPhone,
    client_email: clientEmail || null,
    method,
    address_street: method === "entrega" ? address.street : null,
    address_number: method === "entrega" ? address.number : null,
    address_neighborhood: method === "entrega" ? address.neighborhood : null,
    address_complement: method === "entrega" ? address.complement || null : null,
    address_reference: method === "entrega" ? address.reference || null : null,
    address_city: method === "entrega" ? address.city : null,
    address_state: method === "entrega" ? address.state : null,
    subtotal_cents: totals.subtotalCents,
    delivery_fee_cents: totals.deliveryFeeCents,
    total_cents: finalTotalCents,
    payment_status: "pending",
    status: "novo",
  };
  try {
    try {
      await insertRow("pedidos", {
        ...orderBase,
        // Snapshot dos descontos: o pedido não muda se a configuração
        // ou o cupom forem editados depois.
        qty_discount_cents: breakdown.qtyDiscountCents,
        coupon_id: coupon?.id ?? null,
        coupon_code: coupon?.code ?? null,
        coupon_discount_cents: breakdown.couponDiscountCents,
        pix_discount_cents: breakdown.pixDiscountCents,
        discount_total_cents: breakdown.discountTotalCents,
        payment_choice: paymentChoice,
        cashback_used_cents: cashbackUsedCents,
      });
    } catch (error) {
      // Migração de descontos ainda não aplicada: sem as colunas, o
      // desconto calculado é zero (config/cupom não existem), então o
      // pedido base é idêntico. Com desconto > 0 não há fallback.
      const message = error instanceof Error ? error.message : "";
      if (
        !isMissingSchemaMessage(message) ||
        breakdown.discountTotalCents > 0 ||
        coupon ||
        cashbackUsedCents > 0
      ) {
        throw error;
      }
      await insertRow("pedidos", orderBase);
    }
    for (const item of items) {
      await insertRow("pedido_itens", {
        pedido_id: orderId,
        product_id: item.product.id,
        name: item.product.name,
        price_cents: item.product.price_cents,
        quantity: item.quantity,
      });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (
      /pedidos|pedido_itens/.test(message) &&
      /404|42P01|PGRST205|does not exist/i.test(message)
    ) {
      throw new StripeBillingError(409, "A venda de produtos ainda não foi instalada.");
    }
    throw error;
  }

  const stripe = await getStripe();
  // Com desconto, uma linha única já líquida (line_items não aceita
  // valor negativo); sem desconto, mantém o detalhe item a item.
  const productLineItems =
    breakdown.discountTotalCents + cashbackUsedCents > 0
      ? [
          {
            quantity: 1,
            price_data: {
              currency: "brl",
              unit_amount: totals.subtotalCents - breakdown.discountTotalCents - cashbackUsedCents,
              product_data: {
                name: `Produtos · ${pro.business_name}`.slice(0, 120),
                description: items
                  .map((item) => `${item.quantity}× ${item.product.name}`)
                  .join(", ")
                  .slice(0, 500),
              },
            },
          },
        ]
      : items.map((item) => ({
          quantity: item.quantity,
          price_data: {
            currency: "brl",
            unit_amount: item.product.price_cents,
            product_data: { name: item.product.name.slice(0, 120) },
          },
        }));
  const sessionParams: Record<string, unknown> = {
    mode: "payment",
    line_items: [
      ...productLineItems,
      ...(totals.deliveryFeeCents > 0
        ? [
            {
              quantity: 1,
              price_data: {
                currency: "brl",
                unit_amount: totals.deliveryFeeCents,
                product_data: { name: "Entrega" },
              },
            },
          ]
        : []),
    ],
    metadata: {
      kind: "product_order",
      order_id: orderId,
      ...(coupon ? { coupon_code: coupon.code } : {}),
      ...(paymentChoice ? { payment_choice: paymentChoice } : {}),
    },
    payment_intent_data: { metadata: { kind: "product_order", order_id: orderId } },
    success_url: `${siteUrl(request)}/p/${pro.slug}?pedido=success&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${siteUrl(request)}/p/${pro.slug}?pedido=cancel`,
  };
  // Restrição de método na API atual do Checkout (payment_method_types
  // não é mais aceito na criação): allowed_payment_method_types limita
  // aos métodos listados; excluded_payment_method_types tira um método
  // dos dinâmicos da conta. Desconto Pix só existe em sessão só-Pix —
  // nunca desconto com cartão/boleto.
  const pixDiscountActive = config.discounts.pixEnabled && config.discounts.pixPercent > 0;
  if (paymentChoice === "pix") {
    sessionParams.allowed_payment_method_types = ["pix"];
  } else if (paymentChoice === "outros" && pixDiscountActive) {
    sessionParams.excluded_payment_method_types = ["pix"];
  }

  let session: Stripe.Checkout.Session;
  try {
    session = await stripe.checkout.sessions.create(
      sessionParams as Stripe.Checkout.SessionCreateParams,
      { stripeAccount: account.stripe_account_id },
    );
  } catch (error) {
    // Libera as reservas (estoque/cupom) do pedido que nem abriu.
    await updateRow("pedidos", orderId, { payment_status: "expired" }).catch(() => {});
    if (paymentChoice === "pix") {
      throw new StripeBillingError(
        409,
        "O Pix não está disponível para este estabelecimento agora. Escolha outros métodos de pagamento.",
      );
    }
    if (paymentChoice === "outros" && pixDiscountActive) {
      throw new StripeBillingError(
        409,
        "Outros métodos não estão disponíveis agora. Pague com Pix para concluir.",
      );
    }
    throw error;
  }
  // A resposta lista os métodos compatíveis que sobraram: se o Pix foi
  // filtrado (não habilitado na conta Connect), a sessão não pode ser
  // usada com o desconto — expira e avisa, em vez de cobrar errado.
  const offeredMethods = session.payment_method_types ?? [];
  const methodUnavailable =
    (paymentChoice === "pix" && !offeredMethods.includes("pix")) ||
    (paymentChoice === "outros" &&
      pixDiscountActive &&
      (offeredMethods.length === 0 || offeredMethods.every((type) => type === "pix")));
  if (methodUnavailable || !session.url) {
    await stripe.checkout.sessions
      .expire(session.id, undefined, { stripeAccount: account.stripe_account_id })
      .catch(() => {});
    await updateRow("pedidos", orderId, { payment_status: "expired" }).catch(() => {});
    throw new StripeBillingError(
      409,
      paymentChoice === "pix"
        ? "O Pix não está disponível para este estabelecimento agora. Escolha outros métodos de pagamento."
        : "Não foi possível iniciar o pagamento. Tente novamente.",
    );
  }
  await updateRow("pedidos", orderId, { stripe_checkout_session_id: session.id });

  return jsonResponse({
    url: session.url,
    sessionId: session.id,
    orderId,
    totalCents: finalTotalCents,
    discountTotalCents: breakdown.discountTotalCents,
    cashbackUsedCents,
  });
}

type ProductOrderRow = {
  id: string;
  professional_id: string;
  method: FulfillmentMethod;
  total_cents: number;
  payment_status: string;
  status: string;
  stripe_checkout_session_id: string | null;
};

/**
 * Quantidade reservada por pedidos pending recentes (janela de 35 min:
 * tempo típico de pagar o Pix/abandonar o checkout). Pedido pending mais
 * velho que isso não segura estoque — se pagar depois (boleto), a baixa
 * atômica decide e marca atenção se faltar.
 */
const STOCK_RESERVATION_WINDOW_MS = 35 * 60 * 1000;

async function reservedStockByProduct(
  professionalId: string,
  productIds: string[],
): Promise<Map<string, number>> {
  const reserved = new Map<string, number>();
  try {
    const since = new Date(Date.now() - STOCK_RESERVATION_WINDOW_MS).toISOString();
    const pending = await restList<{ id: string }>("pedidos", {
      select: "id",
      professional_id: `eq.${professionalId}`,
      payment_status: "eq.pending",
      created_at: `gte.${since}`,
      limit: "200",
    });
    if (pending.length === 0) return reserved;
    const rows = await restList<{ product_id: string | null; quantity: number }>("pedido_itens", {
      select: "product_id,quantity",
      pedido_id: `in.(${pending.map((row) => row.id).join(",")})`,
      product_id: `in.(${productIds.join(",")})`,
      limit: "1000",
    });
    for (const row of rows) {
      if (!row.product_id) continue;
      reserved.set(
        row.product_id,
        (reserved.get(row.product_id) ?? 0) + Math.max(0, Math.round(row.quantity) || 0),
      );
    }
  } catch {
    // Sem tabelas de pedido a venda nem chega aqui; reserva é best-effort.
    return new Map();
  }
  return reserved;
}

/**
 * Baixa o estoque do pedido pago via RPC atômica (tudo ou nada,
 * idempotente). Sem a migração de estoque, a RPC não existe e a venda
 * segue sem controle — nunca quebra a confirmação do pagamento.
 * Se faltar estoque, a RPC marca stock_attention no pedido (selo em
 * Pedidos para o dono repor ou reembolsar).
 */
async function decrementOrderStock(orderId: string): Promise<void> {
  try {
    const result = await rpcOne<{ ok: boolean; missing: unknown }>("decrement_product_stock", {
      p_pedido_id: orderId,
    });
    if (result && result.ok === false) {
      console.error(
        "[store] pedido pago sem estoque suficiente",
        orderId,
        JSON.stringify(result.missing).slice(0, 300),
      );
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/decrement_product_stock|PGRST202|42883|does not exist/i.test(message)) {
      return; // migração de estoque ainda não aplicada
    }
    // Falha inesperada não desfaz o pagamento; marca atenção se der.
    console.error("[store] falha ao baixar estoque", orderId, message.slice(0, 300));
    try {
      await updateRow("pedidos", orderId, {
        stock_attention: true,
        stock_attention_reason: "Falha ao baixar o estoque automaticamente.",
      });
    } catch {
      // coluna de atenção também pode não existir ainda
    }
  }
}

/** Marca o pedido como pago (idempotente) a partir da sessão confirmada. */
async function finalizeProductOrderPayment(
  session: Stripe.Checkout.Session,
  accountId: string,
): Promise<void> {
  const orderId = typeof session.metadata?.order_id === "string" ? session.metadata.order_id : "";
  if (!orderId || !UUID_KEY_RE.test(orderId)) return;
  const order = await restOne<ProductOrderRow>("pedidos", {
    select:
      "id,professional_id,method,total_cents,payment_status,status,stripe_checkout_session_id",
    id: `eq.${orderId}`,
  });
  if (!order) return;
  const account = await getAccountForPro(order.professional_id);
  if (account?.stripe_account_id !== accountId) {
    logTenantMismatch("product_order.finalize");
    return;
  }
  if (order.payment_status !== "paid") {
    await updateRow("pedidos", order.id, {
      payment_status: "paid",
      paid_at: new Date().toISOString(),
      stripe_checkout_session_id: session.id,
      stripe_payment_intent_id: stripeIdFrom(session.payment_intent),
    });
  }
  // Mesmo se já estava paid (webhook repetido ou crash entre marcar pago
  // e baixar): a RPC é idempotente e garante a baixa exatamente uma vez.
  await decrementOrderStock(order.id);
  await registerCouponUse(order.id);
}

/**
 * Registra o uso do cupom só após o pagamento confirmado, via RPC
 * atômica (lock do cupom + limites + único por pedido). Sem a migração
 * de descontos a RPC não existe e nada acontece. Se uma corrida furar
 * o limite, a RPC marca coupon_attention no pedido (selo em Pedidos)
 * em vez de contar além do limite.
 */
async function registerCouponUse(orderId: string): Promise<void> {
  try {
    const result = await rpcOne<{ ok: boolean; reason: string }>("register_coupon_use", {
      p_pedido_id: orderId,
    });
    if (result && result.ok === false) {
      console.error("[store] uso de cupom além do limite", orderId, result.reason);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/register_coupon_use|PGRST202|42883|does not exist/i.test(message)) {
      return; // migração de descontos ainda não aplicada
    }
    console.error("[store] falha ao registrar uso de cupom", orderId, message.slice(0, 300));
  }
}

async function failProductOrderPayment(
  session: Stripe.Checkout.Session,
  accountId: string,
  paymentStatus: "failed" | "expired",
): Promise<void> {
  const orderId = typeof session.metadata?.order_id === "string" ? session.metadata.order_id : "";
  if (!orderId || !UUID_KEY_RE.test(orderId)) return;
  const order = await restOne<ProductOrderRow>("pedidos", {
    select:
      "id,professional_id,method,total_cents,payment_status,status,stripe_checkout_session_id",
    id: `eq.${orderId}`,
  });
  if (!order || order.payment_status === "paid") return;
  const account = await getAccountForPro(order.professional_id);
  if (account?.stripe_account_id !== accountId) {
    logTenantMismatch("product_order.fail");
    return;
  }
  await updateRow("pedidos", order.id, { payment_status: paymentStatus });
}

/** Estado real do pedido no Stripe (a URL de retorno nunca é prova). */
export async function handleProductOrderStatus(request: Request): Promise<Response> {
  if (request.method !== "GET") return jsonResponse({ error: "method_not_allowed" }, 405);
  // Status reconcilia e marca pago: mesma trava das criações de cobrança.
  assertStripeChargeAllowed(request);
  const url = new URL(request.url);
  const sessionId = url.searchParams.get("session_id") ?? "";
  const slug = url.searchParams.get("slug") ?? "";
  if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId) || !slug) {
    throw new StripeBillingError(400, "Sessão inválida.");
  }
  const pro = await restOne<ProfessionalRow>("profissionais", {
    select: "id,slug,business_name,user_id",
    slug: `eq.${slug}`,
  });
  if (!pro) throw new StripeBillingError(404, "Estabelecimento não encontrado.");
  const account = requireAccountForPro(await getAccountForPro(pro.id));

  const stripe = await getStripe();
  const session = await stripe.checkout.sessions.retrieve(sessionId, undefined, {
    stripeAccount: account.stripe_account_id,
  });
  const orderId = typeof session.metadata?.order_id === "string" ? session.metadata.order_id : "";
  if (!orderId || session.metadata?.kind !== "product_order") {
    throw new StripeBillingError(404, "Pedido não encontrado.");
  }
  const order = await restOne<ProductOrderRow>("pedidos", {
    select:
      "id,professional_id,method,total_cents,payment_status,status,stripe_checkout_session_id",
    id: `eq.${orderId}`,
  });
  if (!order || order.professional_id !== pro.id) {
    throw new StripeBillingError(404, "Pedido não encontrado.");
  }

  if (session.payment_status === "paid") {
    await finalizeProductOrderPayment(session, account.stripe_account_id);
    return jsonResponse({
      status: "paid",
      paid: true,
      orderId: order.id,
      totalCents: order.total_cents,
      method: order.method,
      orderStatus: order.status,
    });
  }
  return jsonResponse({
    status: session.status === "expired" ? "expired" : session.payment_status,
    paid: false,
    orderId: order.id,
    totalCents: order.total_cents,
    method: order.method,
    orderStatus: order.status,
  });
}

async function processStripeEvent(stripe: Stripe, event: Stripe.Event): Promise<void> {
  const accountId = event.account ?? undefined;

  switch (event.type) {
    case "checkout.session.async_payment_succeeded":
    case "checkout.session.async_payment_failed":
    case "checkout.session.expired": {
      const session = event.data.object as Stripe.Checkout.Session;
      // Sinal/total antecipado com confirmação assíncrona (Pix/boleto):
      // sem isto o pagamento confirmava no Stripe e o horário nunca
      // gravava nem o dono era avisado.
      if (session.mode === "payment" && session.metadata?.kind === "deposit" && accountId) {
        if (
          event.type === "checkout.session.async_payment_succeeded" &&
          session.payment_status === "paid"
        ) {
          await finalizeDepositPayment(stripe, session, accountId);
        }
        return;
      }
      if (session.mode === "payment" && session.metadata?.kind === "product_order" && accountId) {
        if (event.type === "checkout.session.async_payment_succeeded") {
          await finalizeProductOrderPayment(session, accountId);
        } else {
          await failProductOrderPayment(
            session,
            accountId,
            event.type === "checkout.session.expired" ? "expired" : "failed",
          );
        }
      }
      return;
    }

    case "checkout.session.completed": {
      const session = event.data.object as Stripe.Checkout.Session;
      // Sinal Pix do agendamento: grava o horário (ou reembolsa em conflito).
      if (session.mode === "payment" && session.metadata?.kind === "deposit" && accountId) {
        if (session.payment_status === "paid") {
          await finalizeDepositPayment(stripe, session, accountId);
        }
        return;
      }
      // Pedido de produto: Pix/cartão confirma na hora; boleto aguarda o
      // async_payment_succeeded (payment_status ainda não é paid aqui).
      if (session.mode === "payment" && session.metadata?.kind === "product_order" && accountId) {
        if (session.payment_status === "paid") {
          await finalizeProductOrderPayment(session, accountId);
        }
        return;
      }
      if (session.mode !== "subscription" || !accountId) return;
      const localId = session.metadata?.subscription_id ?? session.client_reference_id;
      const subscriptionId = stripeIdFrom(session.subscription);
      if (!localId || !subscriptionId) return;
      const row = await findSubscriptionByLocalId(localId);
      // A conta da sessão precisa ser a mesma do estabelecimento da linha local.
      const trusted = await trustedSubscriptionRow(
        stripe,
        subscriptionId,
        accountId,
        row,
        event.type,
      );
      if (!trusted) return;
      const customerAccountId = stripeIdFrom(session.customer);
      // Pode haver uma tentativa antiga (expirada) e uma nova para a mesma
      // assinatura local. Ambas são válidas desde que pertençam ao mesmo tenant;
      // apenas não sobrescrevemos o ID da sessão mais recente.
      const sessionLocalId = session.client_reference_id ?? session.metadata?.subscription_id;
      if (sessionLocalId && sessionLocalId !== trusted.id) {
        logTenantMismatch(event.type);
        return;
      }
      if (
        customerAccountId &&
        trusted.stripe_customer_account_id &&
        trusted.stripe_customer_account_id !== customerAccountId
      ) {
        logTenantMismatch(event.type);
        return;
      }
      // Não escrever status fixo: se invoice.paid chegou primeiro, "trialing"
      // reverteria um estado "active". O status vem sempre do Stripe.
      const keepLatestSession =
        Boolean(trusted.stripe_checkout_session_id) &&
        trusted.stripe_checkout_session_id !== session.id;
      await updateRow("customer_subscriptions", trusted.id, {
        stripe_subscription_id: subscriptionId,
        stripe_customer_account_id: customerAccountId ?? trusted.stripe_customer_account_id,
        ...(keepLatestSession ? {} : { stripe_checkout_session_id: session.id }),
      });
      await syncPeriod(stripe, subscriptionId, accountId);
      return;
    }

    case "invoice.created": {
      const invoice = event.data.object as Stripe.Invoice;
      if (!accountId) return;
      const subscriptionId = subscriptionIdFromInvoice(invoice);
      if (!subscriptionId) return;
      const candidate = await findRowForInvoice(invoice, subscriptionId);
      const row = await trustedSubscriptionRow(
        stripe,
        subscriptionId,
        accountId,
        candidate,
        event.type,
      );
      if (!row) return;
      const account = await getAccountForPro(row.professional_id);
      const amountDue = typeof invoice.amount_due === "number" ? invoice.amount_due : 0;
      // Preferir o snapshot gravado no checkout (metadata da assinatura); só
      // usar a configuração atual se a fatura não trouxer esse valor.
      const configuredFee =
        feeFromInvoiceMetadata(invoice) ?? account?.saas_application_fee_amount ?? 0;
      // Nunca aplicar comissão maior que a fatura. O valor efetivo é o snapshot
      // usado depois em invoice.paid — não a configuração atual do estabelecimento.
      const appliedFee = Math.max(0, Math.min(configuredFee, amountDue));

      let transaction = await findInvoiceTransaction(invoice.id);
      if (!transaction) {
        transaction = await insertIfAbsent<PaymentTransactionRow>(
          "payment_transactions",
          {
            provider: "stripe",
            provider_payment_id: invoice.id,
            professional_id: row.professional_id,
            subscription_type: "customer",
            subscription_id: row.id,
            amount_cents: amountDue,
            application_fee_amount: appliedFee,
            currency: "BRL",
            status: "pending",
            kind: "subscription",
            metadata: {
              invoice_id: invoice.id,
              fee_applied: false,
              ...(configuredFee > appliedFee ? { fee_capped: true } : {}),
            },
          },
          "provider,provider_payment_id",
        );
        if (!transaction) transaction = await findInvoiceTransaction(invoice.id);
      }
      if (!transaction || transaction.status === "confirmed") return;

      // Evita reaplicar se uma tentativa anterior já conseguiu atualizar a fatura.
      if (appliedFee > 0 && transaction.metadata?.fee_applied !== true) {
        await stripe.invoices.update(
          invoice.id,
          { application_fee_amount: appliedFee },
          { stripeAccount: accountId },
        );
        await updateRow("payment_transactions", transaction.id, {
          metadata: {
            invoice_id: invoice.id,
            fee_applied: true,
            application_fee_amount: appliedFee,
            ...(configuredFee > appliedFee ? { fee_capped: true } : {}),
          },
        });
      }
      return;
    }

    case "invoice.paid": {
      const invoice = event.data.object as Stripe.Invoice;
      if (!accountId) return;
      const subscriptionId = subscriptionIdFromInvoice(invoice);
      const candidate = await findRowForInvoice(invoice, subscriptionId);
      const row = await trustedSubscriptionRow(
        stripe,
        subscriptionId,
        accountId,
        candidate,
        event.type,
      );
      if (!row) return;
      const transaction = await findInvoiceTransaction(invoice.id);
      // Snapshot gravado em invoice.created. Nunca usar a comissão atual do DB.
      const appliedFee = transaction?.application_fee_amount ?? 0;

      // Status real da assinatura, sem "active" fixo: cobre eventos fora de ordem.
      await syncPeriod(stripe, subscriptionId!, accountId);

      const confirmed = {
        amount_cents: invoice.amount_paid ?? invoice.amount_due ?? 0,
        application_fee_amount: appliedFee,
        status: "confirmed",
        metadata: { invoice_id: invoice.id, fee_source: "invoice_created_snapshot" },
      };
      if (transaction) {
        await updateRow("payment_transactions", transaction.id, confirmed);
      } else {
        // Fatura paga sem invoice.created processado: registrar sem comissão.
        await insertRow("payment_transactions", {
          provider: "stripe",
          provider_payment_id: invoice.id,
          professional_id: row?.professional_id ?? null,
          subscription_type: "customer",
          subscription_id: row?.id ?? null,
          currency: "BRL",
          kind: "subscription",
          ...confirmed,
        });
      }
      return;
    }

    case "invoice.payment_failed": {
      const invoice = event.data.object as Stripe.Invoice;
      if (!accountId) return;
      const subscriptionId = subscriptionIdFromInvoice(invoice);
      const candidate = await findRowForInvoice(invoice, subscriptionId);
      const row = await trustedSubscriptionRow(
        stripe,
        subscriptionId,
        accountId,
        candidate,
        event.type,
      );
      if (!row) return;
      await updateRow("customer_subscriptions", row.id, {
        status: "past_due",
        usage_allowed: false,
      });
      return;
    }

    case "customer.subscription.updated":
    case "customer.subscription.deleted": {
      const subscription = event.data.object as Stripe.Subscription;
      if (!accountId) return;
      const subscriptionId = subscription.id;
      let candidate = await findSubscriptionByStripeId(subscriptionId);
      const localId = subscription.metadata?.subscription_id;
      if (!candidate && localId) candidate = await findSubscriptionByLocalId(localId);
      const row = await trustedSubscriptionRow(
        stripe,
        subscriptionId,
        accountId,
        candidate,
        event.type,
      );
      if (!row) return;
      await updateRow("customer_subscriptions", row.id, {
        stripe_subscription_id: subscriptionId,
        status: mapSubscriptionStatus(subscription.status),
        usage_allowed: subscription.status === "active" || subscription.status === "trialing",
      });
      await syncPeriod(stripe, subscriptionId, accountId);
      return;
    }

    case "payment_method.attached":
    case "payment_method.detached":
      // Auditoria sem PII: só o tipo do evento. O estado real fica no Stripe.
      return;

    default:
      return;
  }
}

// ---------------------------------------------------------------------------
// Retorno do Checkout: o estado real vem do Stripe, nunca da URL
// ---------------------------------------------------------------------------

/**
 * Espelha no banco o estado real de uma assinatura do Stripe.
 *
 * Conservador: só grava quando o Stripe diz ativa/trial; nunca rebaixa um
 * estado (past_due/canceled) que o webhook possa ter gravado. Garante também
 * o período aberto do ciclo atual, sem o qual o benefício do plano não pode
 * ser consumido.
 */
async function syncSubscriptionFromStripe(
  stripe: Stripe,
  stripeAccountId: string,
  subscription: SubscriptionRow,
): Promise<{ status: string; usageAllowed: boolean; currentPeriodEnd: string | null } | null> {
  if (!subscription.stripe_subscription_id) return null;
  const current = await stripe.subscriptions.retrieve(
    subscription.stripe_subscription_id,
    undefined,
    { stripeAccount: stripeAccountId },
  );
  const { start, end } = periodFromSubscription(current);
  const status = mapSubscriptionStatus(current.status);
  const usageAllowed = current.status === "active" || current.status === "trialing";
  const currentPeriodEnd = unixToIso(end);
  if (!usageAllowed) return { status, usageAllowed, currentPeriodEnd };

  await updateRow("customer_subscriptions", subscription.id, {
    stripe_subscription_id: subscription.stripe_subscription_id,
    status,
    current_period_start: unixToIso(start),
    current_period_end: currentPeriodEnd,
    usage_allowed: true,
  });
  // O webhook abre o período do ciclo; sem ele o benefício não teria onde ser
  // consumido. Idempotente pela unique (subscription_id, period_start).
  const openPeriod = await restOne<{ id: string }>("subscription_periods", {
    select: "id",
    subscription_id: `eq.${subscription.id}`,
    status: "eq.open",
  });
  if (!openPeriod && subscription.contracted_allowances) {
    await rest(
      "subscription_periods",
      { on_conflict: "subscription_id,period_start" },
      {
        method: "POST",
        body: {
          subscription_id: subscription.id,
          period_start: unixToIso(start),
          period_end: unixToIso(end),
          status: "open",
          allowances: subscription.contracted_allowances,
        },
        prefer: "return=minimal,resolution=ignore-duplicates",
      },
    );
  }
  return { status, usageAllowed, currentPeriodEnd };
}

/**
 * Reconcilia sob demanda as assinaturas do estabelecimento com o Stripe.
 * Chamada nos endpoints que o assinante usa, para compensar webhooks não
 * entregues (renovação/cancelamento). Nunca lança: falhar aqui não pode
 * impedir o agendamento ou a consulta de benefícios.
 */
// Throttle em memória do isolate: consultar benefício/agendar não precisa
// reconciliar o estabelecimento inteiro a cada chamada (webhooks cobrem o
// caminho normal; isto é só a rede de segurança).
const reconcileLastRun = new Map<string, number>();
const RECONCILE_THROTTLE_MS = 60_000;

export async function reconcileProfessionalSubscriptions(professionalId: string): Promise<void> {
  const now = Date.now();
  if (now - (reconcileLastRun.get(professionalId) ?? 0) < RECONCILE_THROTTLE_MS) return;
  reconcileLastRun.set(professionalId, now);
  try {
    const account = await getAccountForPro(professionalId);
    if (!account?.charges_enabled) return;
    const rows = await restList<SubscriptionRow>("customer_subscriptions", {
      select: SUBSCRIPTION_SELECT,
      professional_id: `eq.${professionalId}`,
      status: "in.(incomplete,active,trialing,past_due)",
      stripe_subscription_id: "not.is.null",
      order: "created_at.desc",
      limit: "20",
    });
    if (rows.length === 0) return;
    const stripe = await getStripe();
    // Concorrência limitada em vez de série: até 20 assinaturas não podem
    // custar 20 idas sequenciais ao Stripe no caminho do cliente.
    const queue = [...rows];
    const workers = Array.from({ length: Math.min(5, queue.length) }, async () => {
      for (let row = queue.shift(); row; row = queue.shift()) {
        try {
          await syncSubscriptionFromStripe(stripe, account.stripe_account_id, row);
        } catch {
          console.warn("[stripe] reconcile_subscription_skipped");
        }
      }
    });
    await Promise.all(workers);
  } catch {
    console.warn("[stripe] reconcile_subscriptions_skipped");
  }
}

export async function handleStripeCheckoutStatus(request: Request): Promise<Response> {
  if (request.method !== "GET") return jsonResponse({ error: "method_not_allowed" }, 405);
  // Status reconcilia e marca pago: mesma trava das criações de cobrança.
  assertStripeChargeAllowed(request);
  const url = new URL(request.url);
  const sessionId = url.searchParams.get("session_id") ?? "";
  const slug = url.searchParams.get("slug") ?? "";
  if (!/^cs_(test|live)_[A-Za-z0-9]+$/.test(sessionId) || !slug) {
    throw new StripeBillingError(400, "Sessão de checkout inválida.");
  }

  const pro = await restOne<ProfessionalRow>("profissionais", {
    select: "id,slug,business_name,user_id",
    slug: `eq.${slug}`,
  });
  if (!pro) throw new StripeBillingError(404, "Sessão de checkout não encontrada.");
  const account = await getAccountForPro(pro.id);
  if (!account) throw new StripeBillingError(404, "Conta Connect não encontrada.");

  const stripe = await getStripe();
  // Consultar a sessão direto no Stripe: não depender do webhook ter gravado
  // stripe_checkout_session_id evita falso erro logo após o retorno.
  const session = await stripe.checkout.sessions.retrieve(sessionId, undefined, {
    stripeAccount: account.stripe_account_id,
  });
  const stripeSubscriptionId = stripeIdFrom(session.subscription);
  const localId = session.client_reference_id ?? session.metadata?.subscription_id;
  const subscription = localId
    ? await findSubscriptionByLocalId(localId)
    : stripeSubscriptionId
      ? await findSubscriptionByStripeId(stripeSubscriptionId)
      : null;
  if (!subscription || subscription.professional_id !== pro.id) {
    throw new StripeBillingError(404, "Sessão de checkout não encontrada.");
  }
  // A sessão é buscada dentro da conta do estabelecimento; o ID local nela
  // precisa apontar para esta assinatura. Sessões antigas da mesma assinatura
  // continuam válidas para mostrar o estado real do pagamento.

  let status = mapSubscriptionStatus(subscription.status);
  let usageAllowed = Boolean(subscription.usage_allowed);
  let currentPeriodEnd: string | null = subscription.current_period_end ?? null;
  if (stripeSubscriptionId) {
    // Reconcilia o espelho local com o estado real (ativa/atrasada) e garante
    // o período do ciclo, mesmo se o webhook não chegou.
    const synced = await syncSubscriptionFromStripe(
      stripe,
      account.stripe_account_id,
      subscription,
    );
    if (synced) {
      status = synced.status;
      usageAllowed = synced.usageAllowed;
      currentPeriodEnd = synced.currentPeriodEnd;
    }
  }

  let accessCode: string | null = null;
  if (
    canRevealNewClientAccessCode({
      newClient: session.metadata?.access_code_delivery === "new_client",
      paymentStatus: session.payment_status,
      usageAllowed,
    })
  ) {
    const client = await restOne<ClientRow>("clientes", {
      select: "id,access_code,name,phone",
      id: `eq.${subscription.client_id}`,
      professional_id: `eq.${pro.id}`,
    });
    if (client?.access_code && /^\d{6}$/.test(client.access_code)) {
      accessCode = client.access_code;
    }
  }

  return jsonResponse({
    status,
    paymentStatus: session.payment_status,
    usageAllowed,
    currentPeriodEnd,
    accessCode,
  });
}

// ---------------------------------------------------------------------------
// Webhooks: um endpoint por escopo, cada um com seu próprio secret
// ---------------------------------------------------------------------------

type WebhookScope = "connected" | "platform";

async function handleWebhook(request: Request, scope: WebhookScope): Promise<Response> {
  if (request.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405);
  const secret = requireEnv(
    scope === "connected" ? CONNECT_WEBHOOK_SECRET : PLATFORM_WEBHOOK_SECRET,
  );
  const signature = request.headers.get("stripe-signature");
  if (!signature) throw new StripeBillingError(400, "Assinatura do webhook ausente.");

  const raw = await request.text();
  const stripe = await getStripe();
  const cryptoProvider = Stripe.createSubtleCryptoProvider();

  // Trava de modo no webhook: evento assinado mas de outro modo (teste em
  // produção, ou divergente da chave) é descartado SEM processar e SEM
  // claim de idempotência. Responde 200 (mesmo padrão dos eventos fora de
  // escopo/tipo abaixo): retry da Stripe reentregaria o mesmo payload
  // divergente por dias e poderia desabilitar o endpoint — quem corrige é
  // a configuração (secret/chave), e o evento pode ser reenviado pelo
  // painel da Stripe depois do ajuste. 500 aqui não resolve nada.
  const livemodeMismatch = (livemode: unknown, eventId: string, type: string): boolean => {
    if (!isStripeLivemodeMismatch(livemode, env(STRIPE_API_KEY), stripeRuntimeSignals(request))) {
      return false;
    }
    console.error("[stripe webhook] livemode_mismatch_ignored", {
      scope,
      type,
      eventId,
      livemode,
      keyMode: stripeKeyMode(env(STRIPE_API_KEY)),
    });
    return true;
  };

  // O parse inicial serve apenas para escolher o método de verificação;
  // id/tipo/idempotência vêm sempre do objeto verificado abaixo.
  // Payload thin (endpoint da plataforma): tipo prefixado v1./v2., sem
  // data.object completo. Snapshot clássico não tem prefixo.
  let looksThin = false;
  try {
    const probe = JSON.parse(raw) as { type?: unknown };
    looksThin = isThinNotificationType(probe.type);
  } catch {
    throw new StripeBillingError(400, "Evento Stripe inválido.");
  }

  let snapshot: Stripe.Event | null = null;
  let eventId: string;
  let type: string;
  let payload: Record<string, unknown> = {};

  // Verificação de assinatura: falha de assinatura é 400 nos dois
  // escopos (C-08) — 500 fazia a Stripe retentar payload forjado por
  // dias. Erro de processamento de evento verificado continua 500
  // (catch no fim) para a Stripe retentar de verdade.
  const verifySignature = async <T>(verify: () => Promise<T>): Promise<T> => {
    try {
      return await verify();
    } catch (error) {
      if (webhookHttpStatusForError(error, "verification") === 400) {
        throw new StripeBillingError(400, "Assinatura do webhook inválida.");
      }
      throw error;
    }
  };

  if (looksThin) {
    if (decideThinWebhookHandling(scope) === "verify_then_ignore") {
      // Thin só é processado no endpoint da plataforma. No conectado,
      // ignora — mas só DEPOIS de verificar a assinatura com o secret
      // deste endpoint (antes retornava 200 sem verificar, C-08).
      await verifySignature(() =>
        stripe.parseEventNotificationAsync(raw, signature, secret, undefined, cryptoProvider),
      );
      return jsonResponse({ received: true, ignored: true });
    }
    const notification = await verifySignature(() =>
      stripe.parseEventNotificationAsync(raw, signature, secret, undefined, cryptoProvider),
    );
    if (
      livemodeMismatch(
        (notification as unknown as { livemode?: unknown }).livemode,
        notification.id,
        notification.type,
      )
    ) {
      return jsonResponse({ received: true, ignored: true, reason: "livemode_mismatch" });
    }
    eventId = notification.id;
    const thin = notification as unknown as ThinNotificationLike & {
      fetchEvent?: () => Promise<Stripe.Event>;
      fetchRelatedObject?: () => Promise<Record<string, unknown>>;
    };
    // v2 (Accounts) só registra; v1 do SaaS busca o evento/objeto completo
    // via API antes de processar. Tipo fora da lista é ignorado.
    const resolution = await resolvePlatformThinEvent(
      thin,
      PLATFORM_EVENT_TYPES,
      async () => {
        const event =
          typeof thin.fetchEvent === "function"
            ? await thin.fetchEvent()
            : await stripe.events.retrieve(notification.id);
        // Stripe.Event.data.object é um tipo concreto sem index signature;
        // estruturalmente ele é o FullEventLike que o resolvedor consome.
        return event as unknown as FullEventLike;
      },
      async () => {
        if (typeof thin.fetchRelatedObject === "function") return thin.fetchRelatedObject();
        return null;
      },
    );
    if (resolution.kind === "ignored") {
      return jsonResponse({ received: true, ignored: true });
    }
    type = resolution.type;
    if (resolution.kind === "process") {
      snapshot = resolution.event as unknown as Stripe.Event;
      // Evento de conta conectada nunca é do SaaS.
      if (snapshot.account) return jsonResponse({ received: true, ignored: true });
    }
    payload = {
      object_id:
        thin.related_object?.id ??
        (notification as unknown as { object?: { id?: unknown } }).object?.id ??
        null,
      thin: true,
    };
  } else {
    snapshot = await verifySignature(() =>
      stripe.webhooks.constructEventAsync(raw, signature, secret, undefined, cryptoProvider),
    );
    if (livemodeMismatch(snapshot.livemode, snapshot.id, snapshot.type)) {
      return jsonResponse({ received: true, ignored: true, reason: "livemode_mismatch" });
    }
    eventId = snapshot.id;
    type = snapshot.type;
    // Nunca misturar: eventos v1 de direct charge só no endpoint conectado;
    // eventos v1 da plataforma (portal) só no endpoint da plataforma.
    const allowed = scope === "connected" ? CONNECT_EVENT_TYPES : PLATFORM_EVENT_TYPES;
    if (!allowed.has(type)) return jsonResponse({ received: true, ignored: true });
    if (scope === "connected" && !snapshot.account) {
      return jsonResponse({ received: true, ignored: true });
    }
    const object = (snapshot.data as unknown as { object?: { id?: unknown } })?.object;
    payload = { object_id: object?.id ?? null, account: snapshot.account ?? null };
  }

  const claim = await claimEvent(eventId, type, payload);
  if (claim.result === "duplicate") return jsonResponse({ received: true, duplicate: true });
  // 409 (não 200) para "em processamento": se quem reivindicou morrer
  // antes de fechar, o 200 encerraria a entrega e o evento se perderia
  // (ninguém reentrega). Com 409 a Stripe reentrega com backoff; aí ou
  // já está processed (duplicate) ou o claim ficou stale e é assumido.
  if (claim.result === "busy") return jsonResponse({ received: false, busy: true }, 409);
  const claimAttempts = claim.attempts;

  try {
    if (scope === "connected" && snapshot) await processStripeEvent(stripe, snapshot);
    if (scope === "platform" && snapshot) {
      // Eventos do SaaS gravam saas_subscriptions/saas_payments; os demais
      // eventos da plataforma (Accounts v2/portal) só ficam registrados.
      const { processSaasPlatformEvent } = await import("./saas-billing.server");
      await processSaasPlatformEvent(snapshot);
    }
    await finishEvent(eventId, "processed", claimAttempts);
    return jsonResponse({ received: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "erro desconhecido";
    await finishEvent(eventId, "failed", claimAttempts, message);
    console.error("[stripe webhook]", scope, type, error);
    return jsonResponse({ error: "webhook_processing_failed" }, 500);
  }
}

/** Eventos v1 de direct charges (conta conectada). */
export function handleStripeWebhook(request: Request): Promise<Response> {
  return handleWebhook(request, "connected");
}

/** Eventos da plataforma, inclusive Accounts v2 (thin events). */
export function handleStripePlatformWebhook(request: Request): Promise<Response> {
  return handleWebhook(request, "platform");
}

/** Usado apenas pelo /api/diagnostics, sem expor valores. */
export function stripeConfigStatus(): Record<string, boolean> {
  return {
    STRIPE_SECRET_KEY: Boolean(env(STRIPE_API_KEY)),
    STRIPE_WEBHOOK_SECRET: Boolean(env(CONNECT_WEBHOOK_SECRET)),
    STRIPE_PLATFORM_WEBHOOK_SECRET: Boolean(env(PLATFORM_WEBHOOK_SECRET)),
  };
}
