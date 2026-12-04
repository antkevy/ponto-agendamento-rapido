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
import { clientIp, rateLimit } from "./rate-limit";
import { normalizeBRNumber } from "./phone";

const STRIPE_API_KEY = "STRIPE_SECRET_KEY";
// Webhooks com escopos diferentes usam secrets diferentes (um por endpoint).
const CONNECT_WEBHOOK_SECRET = "STRIPE_WEBHOOK_SECRET";
const PLATFORM_WEBHOOK_SECRET = "STRIPE_PLATFORM_WEBHOOK_SECRET";

type ProfessionalRow = {
  id: string;
  slug: string;
  business_name: string;
  user_id: string;
  payment_grace_days?: number | null;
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
  grace_usage_days?: number | null;
  stripe_product_id: string | null;
  stripe_price_id: string | null;
  is_active: boolean;
};
type ClientRow = {
  id: string;
  professional_id?: string;
  access_code: string | null;
  name: string;
  phone: string;
  email?: string | null;
};
const SUBSCRIPTION_SELECT =
  "id,professional_id,client_id,plan_id,stripe_customer_account_id,stripe_subscription_id,stripe_checkout_session_id,checkout_nonce,status,usage_allowed,current_period_end,contracted_allowances,contracted_grace_usage_days,contracted_payment_grace_days,billing_review_required,pending_plan_id,pending_plan_effective_at";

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
  /** Tolerância de uso (dias) congelada na contratação. */
  contracted_grace_usage_days?: number | null;
  /** Tolerância de pagamento (dias) congelada na contratação. */
  contracted_payment_grace_days?: number | null;
  /** Disputa aberta: segura novas utilizações até análise administrativa. */
  billing_review_required?: boolean;
  /** Troca de plano agendada (aplicada no início do próximo ciclo). */
  pending_plan_id?: string | null;
  pending_plan_effective_at?: string | null;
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
  "invoice.created",
  "invoice.paid",
  "invoice.payment_failed",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "payment_method.attached",
  "payment_method.detached",
  // Estornos e disputas: alimentam o controle financeiro (§11).
  "refund.created",
  "refund.updated",
  "charge.refunded",
  "charge.dispute.created",
  "charge.dispute.updated",
  "charge.dispute.closed",
]);
const PLATFORM_EVENT_TYPES = new Set([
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
    // Detalhe do PostgREST não entra na mensagem: mensagens de violação podem
    // conter valores (telefone, e-mail) e esta exceção vai para os logs.
    throw new Error(`Supabase REST ${table} falhou (${response.status})`);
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
): Promise<void> {
  await rest(table, {}, { method: "POST", body, prefer });
}

/**
 * INSERT ... ON CONFLICT DO NOTHING RETURNING *, via PostgREST.
 * Retorna a linha apenas para quem venceu a inserção; em conflito, retorna null.
 * É essa operação atômica que garante uma única execução por event_id.
 */
async function insertIfAbsent<T>(table: string, body: Record<string, unknown>): Promise<T | null> {
  const rows = await rest<unknown[]>(
    table,
    {},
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

// ---------------------------------------------------------------------------
// Estornos e disputas (§11): o estado vem SEMPRE do Stripe, nunca da intenção.
// ---------------------------------------------------------------------------

function isoFromUnix(value: number | null | undefined): string | null {
  return typeof value === "number" ? new Date(value * 1000).toISOString() : null;
}

/** Estabelecimento dono da conta conectada que enviou o evento. */
async function professionalIdForAccount(accountId: string): Promise<string | null> {
  const account = await restOne<{ professional_id: string }>("stripe_accounts", {
    select: "professional_id",
    stripe_account_id: `eq.${accountId}`,
  });
  return account?.professional_id ?? null;
}

type PaymentLink = {
  id: string;
  professional_id: string | null;
  subscription_type: string;
  subscription_id: string | null;
};

async function paymentLinkForIntent(paymentIntentId: string | null): Promise<PaymentLink | null> {
  if (!paymentIntentId) return null;
  return restOne<PaymentLink>("payment_transactions", {
    select: "id,professional_id,subscription_type,subscription_id",
    provider: "eq.stripe",
    provider_payment_id: `eq.${paymentIntentId}`,
  });
}

const REFUND_STATUS: Record<string, string> = {
  succeeded: "succeeded",
  pending: "pending",
  failed: "failed",
  canceled: "canceled",
};

async function recordRefund(refund: Stripe.Refund, accountId: string): Promise<void> {
  const professionalId = await professionalIdForAccount(accountId);
  if (!professionalId) return;
  const paymentIntentId =
    typeof refund.payment_intent === "string"
      ? refund.payment_intent
      : (refund.payment_intent?.id ?? null);
  const chargeId = typeof refund.charge === "string" ? refund.charge : (refund.charge?.id ?? null);
  const link = await paymentLinkForIntent(paymentIntentId);
  const status = REFUND_STATUS[refund.status ?? ""] ?? "pending";

  await insertRow(
    "subscription_refunds",
    {
      professional_id: professionalId,
      customer_subscription_id:
        link?.subscription_type === "customer" ? (link.subscription_id ?? null) : null,
      payment_transaction_id: link?.id ?? null,
      original_payment_intent: paymentIntentId,
      original_charge_id: chargeId,
      stripe_refund_id: refund.id,
      stripe_account_id: accountId,
      amount_cents: refund.amount,
      currency: (refund.currency ?? "brl").toLowerCase(),
      reason: refund.reason ?? null,
      status: "requested",
      requested_at: isoFromUnix(refund.created) ?? new Date().toISOString(),
      metadata: {},
    },
    "return=minimal,resolution=ignore-duplicates",
  );
  // Só o estado confirmado pelo Stripe é gravado; "requested" fica para
  // estornos iniciados pelo Agendaí ainda sem confirmação.
  await rest(
    "subscription_refunds",
    { stripe_refund_id: `eq.${refund.id}` },
    {
      method: "PATCH",
      prefer: "return=minimal",
      body: {
        status,
        ...(status === "succeeded" ? { confirmed_at: new Date().toISOString() } : {}),
      },
    },
  );
}

async function recordDispute(dispute: Stripe.Dispute, accountId: string): Promise<void> {
  const professionalId = await professionalIdForAccount(accountId);
  if (!professionalId) return;
  const chargeId =
    typeof dispute.charge === "string" ? dispute.charge : (dispute.charge?.id ?? null);
  const paymentIntentId =
    typeof dispute.payment_intent === "string"
      ? dispute.payment_intent
      : (dispute.payment_intent?.id ?? null);
  const link = await paymentLinkForIntent(paymentIntentId);
  const closed =
    dispute.status === "won" || dispute.status === "lost" || dispute.status === "warning_closed";

  await insertRow(
    "billing_disputes",
    {
      professional_id: professionalId,
      customer_subscription_id:
        link?.subscription_type === "customer" ? (link.subscription_id ?? null) : null,
      payment_transaction_id: link?.id ?? null,
      stripe_dispute_id: dispute.id,
      stripe_charge_id: chargeId,
      stripe_account_id: accountId,
      amount_cents: dispute.amount,
      currency: (dispute.currency ?? "brl").toLowerCase(),
      reason: dispute.reason ?? null,
      status: dispute.status,
      evidence_due_by: isoFromUnix(dispute.evidence_details?.due_by),
      opened_at: isoFromUnix(dispute.created),
      metadata: {},
    },
    "return=minimal,resolution=ignore-duplicates",
  );
  await rest(
    "billing_disputes",
    { stripe_dispute_id: `eq.${dispute.id}` },
    {
      method: "PATCH",
      prefer: "return=minimal",
      body: {
        status: dispute.status,
        ...(closed ? { closed_at: new Date().toISOString(), outcome: dispute.status } : {}),
      },
    },
  );

  // Disputa aberta: sinaliza a assinatura para análise administrativa e
  // segura novas utilizações até decisão (não cancela agendamentos).
  if (!closed && link?.subscription_type === "customer" && link.subscription_id) {
    await updateRow("customer_subscriptions", link.subscription_id, {
      billing_review_required: true,
      usage_allowed: false,
    });
  }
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
  // Apenas serviços ativos entram em NOVAS vendas; direitos já vendidos vivem
  // no snapshot e não são afetados por desativação (§8).
  const rows = await restList<{ servico_id: string; quantidade: number }>("plano_servicos", {
    select: "servico_id,quantidade,servicos!inner(is_active)",
    plan_id: `eq.${planId}`,
    "servicos.is_active": "eq.true",
  });
  if (rows.length === 0) return null;
  return sanitizeAllowances(
    Object.fromEntries(rows.map((row) => [row.servico_id, row.quantidade])),
  );
}

async function authenticatedProfessional(request: Request): Promise<ProfessionalRow> {
  const authorization = request.headers.get("authorization") ?? "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!token) throw new StripeBillingError(401, "Entre na sua conta para continuar.");

  const { data, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !data.user) throw new StripeBillingError(401, "Sessão inválida. Entre novamente.");

  const pro = await restOne<ProfessionalRow>("profissionais", {
    select: "id,slug,business_name,user_id",
    user_id: `eq.${data.user.id}`,
  });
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
  return (configured ?? new URL(request.url).origin).replace(/\/$/, "");
}

function assertSameOrigin(request: Request): void {
  const origin = request.headers.get("origin");
  if (!origin) return;
  if (origin !== new URL(siteUrl(request)).origin) {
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

export async function handleStripeConnectStart(request: Request): Promise<Response> {
  if (request.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405);
  const pro = await authenticatedProfessional(request);
  const stripe = await getStripe();
  let account = await getAccountForPro(pro.id);

  if (!account) {
    const body = await readJson(request).catch((): Record<string, unknown> => ({}));
    const entityType = body.entity_type === "company" ? "company" : "individual";
    const created = await stripe.v2.core.accounts.create(
      {
        contact_email: typeof body.contact_email === "string" ? body.contact_email : undefined,
        display_name: pro.business_name,
        // Modelo escolhido: Stripe é merchant of record e responde por taxas
        // e perdas. "express" exigiria fees/losses = application, transferindo
        // essa responsabilidade para a plataforma — por isso usamos "full".
        dashboard: "full",
        identity: { country: "BR", entity_type: entityType },
        configuration: {
          merchant: {
            capabilities: {
              card_payments: { requested: true },
              boleto_payments: { requested: true },
              pix_payments: { requested: true },
            },
          },
        },
        // Obrigatório ao adicionar "configuration.merchant" (Accounts v2) e
        // imutável depois: Stripe cobra as taxas e absorve saldo negativo.
        defaults: {
          currency: "brl",
          responsibilities: {
            fees_collector: "stripe",
            losses_collector: "stripe",
          },
        },
        metadata: { professional_id: pro.id },
      },
      {
        // Requisições concorrentes devem reutilizar a mesma conta Connect.
        idempotencyKey: `agendai-connect-${pro.id}`,
      },
    );
    await insertRow(
      "stripe_accounts",
      {
        professional_id: pro.id,
        stripe_account_id: created.id,
        account_status: "onboarding",
        metadata: {},
      },
      "return=minimal,resolution=ignore-duplicates",
    );
    // Quem venceu a corrida grava; os demais simplesmente relêem a linha.
    account = await getAccountForPro(pro.id);
  }

  if (!account) throw new StripeBillingError(500, "Não foi possível localizar a conta Connect.");

  const refreshUrl = `${siteUrl(request)}/app/configuracoes?stripe=refresh`;
  const returnUrl = `${siteUrl(request)}/app/configuracoes?stripe=return`;
  const link = await stripe.v2.core.accountLinks.create({
    account: account.stripe_account_id,
    use_case: {
      type: "account_onboarding",
      account_onboarding: {
        refresh_url: refreshUrl,
        return_url: returnUrl,
        collection_options: { fields: "eventually_due" },
      },
    },
  });

  return jsonResponse({ url: link.url, accountId: account.stripe_account_id });
}

export async function handleStripeConnectStatus(request: Request): Promise<Response> {
  if (request.method !== "GET") return jsonResponse({ error: "method_not_allowed" }, 405);
  const pro = await authenticatedProfessional(request);
  const account = await getAccountForPro(pro.id);
  if (!account) return jsonResponse({ connected: false, status: "not_connected" });

  const stripe = await getStripe();
  const current = await stripe.v2.core.accounts.retrieve(account.stripe_account_id, {
    include: ["requirements", "configuration.merchant"],
  });
  const merchant = (
    current as unknown as {
      configuration?: { merchant?: { capabilities?: Record<string, { status?: string }> } };
    }
  ).configuration?.merchant;
  const cardStatus = merchant?.capabilities?.card_payments?.status ?? "inactive";
  const chargesEnabled = cardStatus === "active";
  const requirements = (current as unknown as { requirements?: unknown }).requirements ?? {};
  const status = chargesEnabled ? "active" : "onboarding";

  await updateRow("stripe_accounts", account.id, {
    account_status: status,
    charges_enabled: chargesEnabled,
    payouts_enabled: chargesEnabled,
    details_submitted: Boolean(
      (current as unknown as { details_submitted?: boolean }).details_submitted,
    ),
    requirements,
    ...(status === "active" && !account.connected_at
      ? { connected_at: new Date().toISOString() }
      : {}),
  });

  return jsonResponse({
    connected: true,
    status,
    chargesEnabled,
    applicationFeeAmount: account.saas_application_fee_amount ?? 0,
  });
}

export async function handleStripeFeeUpdate(request: Request): Promise<Response> {
  if (request.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405);
  const pro = await authenticatedProfessional(request);
  const account = await getAccountForPro(pro.id);
  if (!account) throw new StripeBillingError(404, "Conta Connect não encontrada.");
  const body = await readJson(request);
  const amount = body.amount_cents;
  if (typeof amount !== "number" || !Number.isInteger(amount) || amount < 0 || amount > 100_000) {
    throw new StripeBillingError(400, "Informe a comissão em centavos (0 a 100000).");
  }
  await updateRow("stripe_accounts", account.id, { saas_application_fee_amount: amount });
  return jsonResponse({ ok: true, amount_cents: amount });
}

// ---------------------------------------------------------------------------
// Produto/Price e Customer Portal
// ---------------------------------------------------------------------------

/**
 * Intervalo recorrente do Stripe para a periodicidade do plano.
 *
 * `custom` (e qualquer valor desconhecido) NUNCA vira "month" silencioso:
 * retorna null e o chamador é obrigado a bloquear a publicação com mensagem
 * clara. Mensal/anual continuam funcionando exatamente como antes.
 */
type PlanInterval = "month" | "year";

const PLAN_INTERVAL_BY_PERIODICITY: Record<string, PlanInterval> = {
  monthly: "month",
  month: "month",
  annually: "year",
  annual: "year",
  yearly: "year",
  year: "year",
};

export function intervalFor(periodicity: string | null): PlanInterval | null {
  const normalized = (periodicity ?? "monthly").trim().toLowerCase();
  return PLAN_INTERVAL_BY_PERIODICITY[normalized] ?? null;
}

/** Mensagem única para periodicidade sem equivalente em intervalo do Stripe. */
function unsupportedPeriodicityError(names: string[]): StripeBillingError {
  return new StripeBillingError(
    400,
    `Não foi possível publicar: periodicidade não suportada para ${names.join(", ")}. ` +
      "Use mensal ou anual antes de publicar no Stripe.",
  );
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
        subscription_cancel: { enabled: true, mode: "at_period_end" },
        // Troca de preço pelo portal desincronizaria plano/benefícios locais.
        // A mudança de plano é feita pelo fluxo controlado do Agendaí.
        subscription_update: { enabled: false },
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
  const pro = await authenticatedProfessional(request);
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

  // Valida ANTES de criar qualquer objeto no Stripe: periodicidade sem
  // equivalente (ex.: "custom") não pode virar preço mensal por engano.
  // Publicação bloqueada com mensagem apontando o plano responsável.
  const unrepresentable = plans.filter(
    (plan) =>
      Number.isInteger(plan.price_cents) && plan.price_cents > 0 && !intervalFor(plan.periodicity),
  );
  if (unrepresentable.length > 0) {
    throw unsupportedPeriodicityError(unrepresentable.map((plan) => plan.name));
  }

  let created = 0;

  for (const plan of plans) {
    if (!Number.isInteger(plan.price_cents) || plan.price_cents <= 0) continue;
    const periodicity = plan.periodicity ?? "monthly";
    const interval = intervalFor(periodicity);
    if (!interval) continue; // já bloqueado acima; defesa contra corrida de edição.

    let productId = plan.stripe_product_id;
    if (!productId) {
      const product = await stripe.products.create(
        {
          name: plan.name,
          description: undefined,
          metadata: { professional_id: pro.id, plan_id: plan.id },
        },
        { stripeAccount: account.stripe_account_id },
      );
      productId = product.id;
    }

    let priceId = plan.stripe_price_id;
    let needsNewPrice = !priceId;
    if (priceId) {
      try {
        const price = await stripe.prices.retrieve(priceId, undefined, {
          stripeAccount: account.stripe_account_id,
        });
        needsNewPrice =
          price.unit_amount !== plan.price_cents || price.recurring?.interval !== interval;
      } catch {
        needsNewPrice = true;
      }
    }
    if (needsNewPrice) {
      const price = await stripe.prices.create(
        {
          product: productId,
          unit_amount: plan.price_cents,
          currency: "brl",
          recurring: { interval },
          metadata: { professional_id: pro.id, plan_id: plan.id },
        },
        {
          stripeAccount: account.stripe_account_id,
          // Duas publicações simultâneas não podem criar dois prices do plano.
          idempotencyKey: `agendai-price-${plan.id}-${plan.price_cents}-${interval}`,
        },
      );
      priceId = price.id;
      created += 1;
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

/** Erro único e genérico para toda falha de credencial no portal. */
function portalCredentialError(): StripeBillingError {
  return new StripeBillingError(
    403,
    "Não foi possível verificar seus dados. Confira o contato, o código de acesso e tente novamente.",
  );
}

/**
 * Normaliza contato como public.normalize_booking_contact (somente dígitos,
 * remove DDI 55 de 12-13 dígitos; e-mail em minúsculas).
 */
export function normalizePortalContact(value: string): string {
  const trimmed = value.trim().toLowerCase();
  if (trimmed.includes("@")) return trimmed;
  const digits = trimmed.replace(/\D+/g, "");
  if (digits.length >= 12 && digits.length <= 13 && digits.startsWith("55")) {
    return digits.slice(2);
  }
  return digits;
}

export async function handleStripePortalSession(request: Request): Promise<Response> {
  if (request.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405);
  assertSameOrigin(request);
  const body = await readJson(request);
  const subscriptionId = body.subscription_id;
  const code = typeof body.code === "string" ? body.code.replace(/\D/g, "") : "";
  const contact = typeof body.contact === "string" ? body.contact : "";
  if (typeof subscriptionId !== "string" || !/^[0-9a-f-]{36}$/i.test(subscriptionId)) {
    throw new StripeBillingError(400, "Código de acesso inválido.");
  }
  if (!/^[0-9]{6}$/.test(code)) throw new StripeBillingError(400, "Código de acesso inválido.");
  const contactNorm = normalizePortalContact(contact);
  if (!contactNorm || (!contactNorm.includes("@") && !/^[0-9]{10,11}$/.test(contactNorm))) {
    throw new StripeBillingError(400, "Código de acesso inválido.");
  }

  // Rate limit das tentativas de código: por IP e por assinatura (a chave por
  // assinatura impede varredura do código de 6 dígitos trocando de IP).
  const byIp = rateLimit(`stripe-portal:ip:${clientIp(request)}`, {
    limit: 10,
    windowMs: 15 * 60_000,
  });
  const bySubscription = rateLimit(`stripe-portal:sub:${subscriptionId}`, {
    limit: 10,
    windowMs: 15 * 60_000,
  });
  if (!byIp.ok || !bySubscription.ok) {
    throw new StripeBillingError(429, "Muitas tentativas. Aguarde alguns minutos e tente de novo.");
  }

  // Toda falha até validar credencial + titularidade devolve o MESMO erro
  // genérico: nada sobre a existência da assinatura vaza para quem erra.
  const subscription = await restOne<SubscriptionRow>("customer_subscriptions", {
    select: SUBSCRIPTION_SELECT,
    id: `eq.${subscriptionId}`,
  });
  if (!subscription?.stripe_customer_account_id) throw portalCredentialError();

  const client = await restOne<ClientRow>("clientes", {
    select: "id,professional_id,access_code,name,phone,email",
    id: `eq.${subscription.client_id}`,
    // Titularidade: o cliente precisa pertencer ao MESMO estabelecimento da
    // assinatura e ter o código informado.
    professional_id: `eq.${subscription.professional_id}`,
    access_code: `eq.${code}`,
  });
  if (!client) throw portalCredentialError();

  // Contato do cliente (telefone ou e-mail) precisa ser o informado agora.
  const phoneNorm = normalizePortalContact(client.phone ?? "");
  const emailNorm = normalizePortalContact(client.email ?? "");
  if (contactNorm !== phoneNorm && contactNorm !== emailNorm) throw portalCredentialError();

  // Credenciais ok: daqui em diante erros específicos são seguros.
  const account = requireAccountForPro(await getAccountForPro(subscription.professional_id));
  const pro = await restOne<ProfessionalRow>("profissionais", {
    select: "id,slug,business_name,user_id",
    id: `eq.${subscription.professional_id}`,
  });
  if (!pro) throw new StripeBillingError(404, "Estabelecimento não encontrado.");

  const stripe = await getStripe();
  const session = await stripe.billingPortal.sessions.create(
    {
      customer_account: subscription.stripe_customer_account_id,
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
// Troca de plano controlada (§10): agenda para a próxima renovação
// ---------------------------------------------------------------------------

export async function handleStripePlanChange(request: Request): Promise<Response> {
  if (request.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405);
  assertSameOrigin(request);
  const body = await readJson(request);
  const subscriptionId = body.subscription_id;
  const planId = body.plan_id;
  const code = typeof body.code === "string" ? body.code.replace(/\D/g, "") : "";
  const contact = typeof body.contact === "string" ? body.contact : "";
  if (typeof subscriptionId !== "string" || !/^[0-9a-f-]{36}$/i.test(subscriptionId)) {
    throw new StripeBillingError(400, "Código de acesso inválido.");
  }
  if (typeof planId !== "string" || !/^[0-9a-f-]{36}$/i.test(planId)) {
    throw new StripeBillingError(400, "Plano inválido.");
  }
  if (!/^[0-9]{6}$/.test(code)) throw new StripeBillingError(400, "Código de acesso inválido.");
  const contactNorm = normalizePortalContact(contact);
  if (!contactNorm || (!contactNorm.includes("@") && !/^[0-9]{10,11}$/.test(contactNorm))) {
    throw new StripeBillingError(400, "Código de acesso inválido.");
  }

  const byIp = rateLimit(`stripe-plan-change:ip:${clientIp(request)}`, {
    limit: 10,
    windowMs: 15 * 60_000,
  });
  const bySubscription = rateLimit(`stripe-plan-change:sub:${subscriptionId}`, {
    limit: 10,
    windowMs: 15 * 60_000,
  });
  if (!byIp.ok || !bySubscription.ok) {
    throw new StripeBillingError(429, "Muitas tentativas. Aguarde alguns minutos e tente de novo.");
  }

  // Mesma regra do portal: erro genérico até validar credencial + titularidade.
  const subscription = await restOne<SubscriptionRow>("customer_subscriptions", {
    select: SUBSCRIPTION_SELECT,
    id: `eq.${subscriptionId}`,
  });
  if (!subscription?.stripe_customer_account_id || !subscription.stripe_subscription_id) {
    throw portalCredentialError();
  }
  const client = await restOne<ClientRow>("clientes", {
    select: "id,professional_id,access_code,name,phone,email",
    id: `eq.${subscription.client_id}`,
    professional_id: `eq.${subscription.professional_id}`,
    access_code: `eq.${code}`,
  });
  if (!client) throw portalCredentialError();
  const phoneNorm = normalizePortalContact(client.phone ?? "");
  const emailNorm = normalizePortalContact(client.email ?? "");
  if (contactNorm !== phoneNorm && contactNorm !== emailNorm) throw portalCredentialError();

  // Credenciais ok: erros específicos passam a ser seguros.
  const plan = await restOne<PlanRow>("planos", {
    select:
      "id,professional_id,name,price_cents,periodicity,grace_usage_days,stripe_product_id,stripe_price_id,is_active",
    id: `eq.${planId}`,
    professional_id: `eq.${subscription.professional_id}`,
    is_active: "eq.true",
  });
  if (!plan?.stripe_price_id) {
    throw new StripeBillingError(404, "Este plano não está disponível para assinatura.");
  }
  const interval = intervalFor(plan.periodicity);
  if (!interval) throw unsupportedPeriodicityError([plan.name]);
  if (plan.id === subscription.plan_id) {
    throw new StripeBillingError(400, "Você já está neste plano.");
  }
  if (subscription.pending_plan_id) {
    if (subscription.pending_plan_id === plan.id) {
      return jsonResponse({
        scheduled: true,
        already: true,
        effective_at: subscription.pending_plan_effective_at,
      });
    }
    throw new StripeBillingError(
      409,
      "Já existe uma troca de plano agendada. Aguarde a renovação para trocar novamente.",
    );
  }

  const account = requireAccountForPro(await getAccountForPro(subscription.professional_id));
  const stripe = await getStripe();
  const current = await stripe.subscriptions.retrieve(
    subscription.stripe_subscription_id,
    undefined,
    { stripeAccount: account.stripe_account_id },
  );
  const item = current.items.data[0];
  if (!item?.price?.id) throw new StripeBillingError(409, "Assinatura sem item no Stripe.");

  // O preço vivo precisa ser o do plano atual: se divergir, há sincronização
  // pendente e trocar agora deixaria o banco inconsistente.
  const currentPlan = await restOne<PlanRow>("planos", {
    select: "id,price_cents,stripe_price_id",
    id: `eq.${subscription.plan_id}`,
    professional_id: `eq.${subscription.professional_id}`,
  });
  if (!currentPlan?.stripe_price_id || currentPlan.stripe_price_id !== item.price.id) {
    throw new StripeBillingError(
      409,
      "Sua assinatura está sendo sincronizada. Tente novamente em alguns minutos.",
    );
  }

  const periodEnd = item.current_period_end;
  if (typeof periodEnd !== "number") {
    throw new StripeBillingError(409, "Não foi possível determinar o fim do período atual.");
  }
  const effectiveAt = new Date(periodEnd * 1000).toISOString();

  // Stripe PRIMEIRO: sem cobrança imediata (proration none); o preço novo vale
  // na próxima fatura. Só registramos localmente depois desta confirmação.
  await stripe.subscriptions.update(
    subscription.stripe_subscription_id,
    {
      items: [{ id: item.id, price: plan.stripe_price_id }],
      proration_behavior: "none",
    },
    { stripeAccount: account.stripe_account_id },
  );

  await updateRow("customer_subscriptions", subscription.id, {
    pending_plan_id: plan.id,
    pending_plan_effective_at: effectiveAt,
  });
  await insertRow("subscription_plan_changes", {
    professional_id: subscription.professional_id,
    customer_subscription_id: subscription.id,
    from_plan_id: subscription.plan_id,
    to_plan_id: plan.id,
    status: "scheduled",
    direction:
      plan.price_cents > (currentPlan?.price_cents ?? plan.price_cents)
        ? "upgrade"
        : plan.price_cents < (currentPlan?.price_cents ?? plan.price_cents)
          ? "downgrade"
          : "change",
    stripe_subscription_id: subscription.stripe_subscription_id,
    effective_at: effectiveAt,
    metadata: {},
  });

  return jsonResponse({ scheduled: true, plan_name: plan.name, effective_at: effectiveAt });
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

export async function handleStripeCheckout(request: Request): Promise<Response> {
  if (request.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405);
  assertSameOrigin(request);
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
      "id,professional_id,name,price_cents,periodicity,grace_usage_days,stripe_product_id,stripe_price_id,is_active",
    id: `eq.${planId}`,
    is_active: "eq.true",
  });
  if (!plan?.stripe_price_id) {
    throw new StripeBillingError(404, "Este plano ainda não está disponível para assinatura.");
  }
  // Plano com periodicidade sem equivalente no Stripe não pode ser vendido
  // (a publicação já bloqueia; aqui é a defesa se o registro mudar depois).
  if (!intervalFor(plan.periodicity)) {
    throw unsupportedPeriodicityError([plan.name]);
  }

  const account = requireAccountForPro(await getAccountForPro(plan.professional_id));
  const pro = await restOne<ProfessionalRow>("profissionais", {
    select: "id,slug,business_name,user_id,payment_grace_days",
    id: `eq.${plan.professional_id}`,
  });
  if (!pro) throw new StripeBillingError(404, "Estabelecimento não encontrado.");

  let client = await restOne<ClientRow>("clientes", {
    select: "id,access_code,name,phone",
    professional_id: `eq.${pro.id}`,
    phone: `eq.${phone}`,
  });
  if (!client) {
    const id = crypto.randomUUID();
    const accessCode = sixDigitCode();
    await insertRow(
      "clientes",
      {
        id,
        professional_id: pro.id,
        name,
        phone,
        email: email || null,
        access_code: accessCode,
      },
      "return=minimal,resolution=ignore-duplicates",
    );
    // Outra requisição pode ter criado o mesmo telefone no intervalo: relê.
    client = await restOne<ClientRow>("clientes", {
      select: "id,access_code,name,phone",
      professional_id: `eq.${pro.id}`,
      phone: `eq.${phone}`,
    });
    // Relê vazia significa corrida não resolvida: seguir com o UUID local
    // criaria assinatura apontando para cliente inexistente (FK quebrada).
    if (!client) {
      throw new StripeBillingError(500, "Não foi possível preparar o checkout da assinatura.");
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

  // Snapshot da tolerância de uso: congela o valor vigente na contratação.
  // Períodos futuros herdam este valor e mudanças no plano não os afetam.
  if (subscription.contracted_grace_usage_days == null) {
    await rest(
      "customer_subscriptions",
      { id: `eq.${subscription.id}`, contracted_grace_usage_days: "is.null" },
      {
        method: "PATCH",
        prefer: "return=minimal",
        body: { contracted_grace_usage_days: Math.max(0, Number(plan.grace_usage_days ?? 0)) },
      },
    );
    const current = await findSubscriptionByLocalId(subscription.id);
    subscription = current ?? subscription;
  }
  // Snapshot da tolerância de pagamento (dias) do estabelecimento.
  if (subscription.contracted_payment_grace_days == null) {
    await rest(
      "customer_subscriptions",
      { id: `eq.${subscription.id}`, contracted_payment_grace_days: "is.null" },
      {
        method: "PATCH",
        prefer: "return=minimal",
        body: {
          contracted_payment_grace_days: Math.max(0, Number(pro.payment_grace_days ?? 3)),
        },
      },
    );
    const current = await findSubscriptionByLocalId(subscription.id);
    subscription = current ?? subscription;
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
  // Sem snapshot não há benefício contratado: o consumo falharia seguro para
  // sempre. Vender assim seria cobrar sem direito a nada — bloqueia a venda.
  if (!contracted) {
    throw new StripeBillingError(
      400,
      "Este plano ainda não tem serviços configurados para assinatura.",
    );
  }

  let customerAccountId = subscription.stripe_customer_account_id;
  if (!customerAccountId) {
    const [givenName, ...family] = name.split(/\s+/);
    // Duas requisições simultâneas para a mesma assinatura devem retornar a
    // mesma Account v2 — a chave de idempotência evita objeto órfão na Stripe.
    const customerAccount = await stripe.v2.core.accounts.create(
      {
        contact_email: email || undefined,
        display_name: name,
        identity: {
          country: "BR",
          entity_type: "individual",
          individual: { given_name: givenName, surname: family.join(" ") || undefined },
        },
        configuration: { customer: {} },
        metadata: {
          professional_id: pro.id,
          client_id: client.id,
          plan_id: plan.id,
          subscription_id: subscription.id,
        },
      },
      {
        stripeAccount: account.stripe_account_id,
        idempotencyKey: `agendai-customer-${subscription.id}`,
      },
    );
    customerAccountId = customerAccount.id;
    // Somente a primeira requisição pode gravar o vínculo; as demais relem a
    // linha e usam o ID que venceu a condição.
    const linked = await rest<unknown[]>(
      "customer_subscriptions",
      {
        id: `eq.${subscription.id}`,
        stripe_customer_account_id: "is.null",
      },
      {
        method: "PATCH",
        prefer: "return=representation",
        body: { stripe_customer_account_id: customerAccountId },
      },
    );
    if (!Array.isArray(linked) || linked.length === 0) {
      const current = await findSubscriptionByLocalId(subscription.id);
      if (!current?.stripe_customer_account_id) {
        throw new StripeBillingError(500, "Não foi possível vincular a conta do cliente.");
      }
      customerAccountId = current.stripe_customer_account_id;
    }
  }

  const fee = account.saas_application_fee_amount ?? 0;
  // Idempotência também no Checkout: um duplo clique não gera duas sessões.
  const session = await stripe.checkout.sessions.create(
    {
      mode: "subscription",
      ui_mode: "hosted",
      customer_account: customerAccountId,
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
      metadata: { subscription_id: subscription.id, professional_id: pro.id },
      success_url: `${siteUrl(request)}/p/${pro.slug}?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${siteUrl(request)}/p/${pro.slug}?checkout=cancel`,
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
): Promise<"claimed" | "duplicate" | "busy"> {
  const now = new Date().toISOString();
  const staleBefore = new Date(Date.now() - WEBHOOK_CLAIM_STALE_MS).toISOString();

  for (let attempt = 0; attempt < 3; attempt += 1) {
    // 1) INSERT ... ON CONFLICT DO NOTHING RETURNING: apenas um vencedor.
    const inserted = await insertIfAbsent<WebhookRow>("webhook_events", {
      provider: "stripe",
      event_id: id,
      type,
      payload,
      status: "processing",
      attempts: 1,
      created_at: now,
    });
    if (inserted) return "claimed";

    const existing = await restOne<WebhookRow>("webhook_events", {
      select: "id,status,created_at,attempts",
      provider: "eq.stripe",
      event_id: `eq.${id}`,
    });
    // A linha pode ter sido excluída entre o INSERT e o SELECT.
    if (!existing) continue;
    if (existing.status === "processed") return "duplicate";
    if (
      existing.status === "processing" &&
      Date.parse(existing.created_at) > Date.parse(staleBefore)
    ) {
      return "busy";
    }

    // 2) Reprocessamento: transição condicional CAS — exatamente o status lido.
    //    Somente quem altera a linha é dono da execução; assim duas entregas
    //    concorrentes que leram o mesmo status não reivindicam ao mesmo tempo.
    const claimed = await rest<unknown[]>(
      "webhook_events",
      {
        id: `eq.${existing.id}`,
        status: `eq.${existing.status}`,
        ...(existing.status === "processing" ? { created_at: `lt.${staleBefore}` } : {}),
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
    if (Array.isArray(claimed) && claimed.length > 0) return "claimed";

    // Outra execução venceu a transição enquanto líamos a linha.
    const after = await restOne<WebhookRow>("webhook_events", {
      select: "id,status,created_at,attempts",
      provider: "eq.stripe",
      event_id: `eq.${id}`,
    });
    return after?.status === "processed" ? "duplicate" : "busy";
  }
  throw new StripeBillingError(500, "Não foi possível reivindicar o evento Stripe.");
}

async function finishEvent(id: string, status: "processed" | "failed", error?: string) {
  // attempts já foi incrementado no claim; aqui só fechamos o ciclo.
  await rest(
    "webhook_events",
    { provider: "eq.stripe", event_id: `eq.${id}` },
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
    usage_allowed:
      (subscription.status === "active" || subscription.status === "trialing") &&
      !row.billing_review_required,
  });

  if (typeof start === "number" && typeof end === "number" && end > start) {
    // Pagamento não confirmado (past_due/unpaid/incomplete): NUNCA materializar
    // o ciclo novo. Os benefícios do ciclo anterior seguem intactos e o novo
    // período só nasce quando o Stripe confirmar o pagamento (invoice.paid →
    // status ativo → syncPeriod de novo).
    if (subscription.status !== "active" && subscription.status !== "trialing") {
      return;
    }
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
    // Troca de plano agendada: aplica no INÍCIO do novo ciclo, somente se o
    // preço vivo no Stripe já for o do plano pendente (nunca aplica por engano).
    // O período corrente não é reescrito: só o que está sendo criado agora.
    const pendingEffectiveAt = row.pending_plan_effective_at
      ? new Date(row.pending_plan_effective_at).getTime()
      : null;
    if (
      row.pending_plan_id &&
      pendingEffectiveAt !== null &&
      start * 1000 >= pendingEffectiveAt - 60_000
    ) {
      const target = await restOne<PlanRow>("planos", {
        select: "id,name,grace_usage_days,stripe_price_id,is_active",
        id: `eq.${row.pending_plan_id}`,
        professional_id: `eq.${row.professional_id}`,
        is_active: "eq.true",
      });
      const livePrice = subscription.items?.data?.[0]?.price?.id ?? null;
      const next =
        target?.stripe_price_id === livePrice ? await planAllowancesForContract(target.id) : null;
      if (target && next) {
        allowances = next;
        await updateRow("customer_subscriptions", row.id, {
          plan_id: target.id,
          contracted_allowances: next,
          contracted_grace_usage_days: Math.max(0, Number(target.grace_usage_days ?? 0)),
          pending_plan_id: null,
          pending_plan_effective_at: null,
        });
        await rest(
          "subscription_plan_changes",
          { customer_subscription_id: `eq.${row.id}`, status: "eq.scheduled" },
          {
            method: "PATCH",
            prefer: "return=minimal",
            body: { status: "applied", applied_at: new Date().toISOString() },
          },
        );
      } else {
        // Sem IDs em log. A troca fica agendada para a próxima sincronização.
        console.warn("[stripe] troca de plano pendente não aplicada neste ciclo");
      }
    }
    if (!allowances) {
      // Falha segura: não cria ciclo com benefícios diferentes do contratado.
      console.warn("[stripe] syncPeriod sem snapshot de benefícios (sem ciclo criado)");
      return;
    }
    await rest(
      "subscription_periods",
      {},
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

async function processStripeEvent(stripe: Stripe, event: Stripe.Event): Promise<void> {
  const accountId = event.account ?? undefined;

  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object as Stripe.Checkout.Session;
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
      const customerAccountId = stripeIdFrom(session.customer_account);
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
      // Nunca sobrescrever um vínculo existente com outro ID: duas Checkout
      // Sessions pagas para a mesma linha local fariam o espelho apontar para
      // a última, deixando a assinatura "perdida" cobrando sem vínculo local.
      if (trusted.stripe_subscription_id && trusted.stripe_subscription_id !== subscriptionId) {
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
        transaction = await insertIfAbsent<PaymentTransactionRow>("payment_transactions", {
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
        });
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
      // O payload do evento pode chegar atrasado ou duplicado (ex.: falha de
      // uma fatura antiga depois de uma renovação paga). Escrever "past_due"
      // fixo reverteria um estado ativo; o estado correto é sempre o vivo do
      // Stripe, buscado por syncPeriod (mesmo caminho de invoice.paid).
      if (subscriptionId) await syncPeriod(stripe, subscriptionId, accountId);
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

    case "refund.created":
    case "refund.updated": {
      if (!accountId) return;
      await recordRefund(event.data.object as Stripe.Refund, accountId);
      return;
    }

    case "charge.refunded": {
      const charge = event.data.object as Stripe.Charge;
      if (!accountId) return;
      for (const refund of charge.refunds?.data ?? []) await recordRefund(refund, accountId);
      // Só o estorno INTEGRAL muda o estado do pagamento. Estorno parcial fica
      // registrado em subscription_refunds sem reescrever o histórico.
      if (charge.refunded) {
        const intent =
          typeof charge.payment_intent === "string"
            ? charge.payment_intent
            : (charge.payment_intent?.id ?? null);
        if (intent) {
          await rest(
            "payment_transactions",
            { provider: "eq.stripe", provider_payment_id: `eq.${intent}` },
            { method: "PATCH", prefer: "return=minimal", body: { status: "refunded" } },
          );
        }
      }
      return;
    }

    case "charge.dispute.created":
    case "charge.dispute.updated":
    case "charge.dispute.closed": {
      if (!accountId) return;
      await recordDispute(event.data.object as Stripe.Dispute, accountId);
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

export async function handleStripeCheckoutStatus(request: Request): Promise<Response> {
  if (request.method !== "GET") return jsonResponse({ error: "method_not_allowed" }, 405);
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
    const current = await stripe.subscriptions.retrieve(stripeSubscriptionId, undefined, {
      stripeAccount: account.stripe_account_id,
    });
    status = mapSubscriptionStatus(current.status);
    usageAllowed = current.status === "active" || current.status === "trialing";
    currentPeriodEnd = unixToIso(periodFromSubscription(current).end);
  }

  return jsonResponse({
    status,
    paymentStatus: session.payment_status,
    usageAllowed,
    currentPeriodEnd,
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

  // O parse inicial serve apenas para escolher o método de verificação;
  // id/tipo/idempotência vêm sempre do objeto verificado abaixo.
  let looksLikeV2 = false;
  try {
    const probe = JSON.parse(raw) as { type?: unknown };
    looksLikeV2 = typeof probe.type === "string" && probe.type.startsWith("v2.");
  } catch {
    throw new StripeBillingError(400, "Evento Stripe inválido.");
  }

  let snapshot: Stripe.Event | null = null;
  let eventId: string;
  let type: string;
  let payload: Record<string, unknown> = {};

  if (looksLikeV2) {
    // Eventos v2 pertencem ao endpoint da plataforma. Responder 200 antes de
    // verificar a assinatura esconderia erro de configuração (secret errado);
    // 400 força o endpoint correto e não altera estado algum.
    if (scope !== "platform") {
      throw new StripeBillingError(400, "Evento v2 em endpoint incorreto.");
    }
    const notification = await stripe.parseEventNotificationAsync(
      raw,
      signature,
      secret,
      undefined,
      cryptoProvider,
    );
    eventId = notification.id;
    type = notification.type;
    if (!PLATFORM_EVENT_TYPES.has(type) && !type.startsWith("v2.core.account")) {
      return jsonResponse({ received: true, ignored: true });
    }
    payload = {
      object_id: (notification as unknown as { object?: { id?: unknown } }).object?.id ?? null,
    };
  } else {
    snapshot = await stripe.webhooks.constructEventAsync(
      raw,
      signature,
      secret,
      undefined,
      cryptoProvider,
    );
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

  const claimed = await claimEvent(eventId, type, payload);
  if (claimed === "duplicate") return jsonResponse({ received: true, duplicate: true });
  // "busy" responde 500 de propósito: 200 encerraria as reentregas do Stripe e,
  // se o processo morrer no meio, o evento ficaria em "processing" para sempre
  // (não há sweeper). Com 500 o Stripe reentrega; quando o processador real
  // terminar, a retry vê "processed" → duplicate → 200.
  if (claimed === "busy") return jsonResponse({ error: "webhook_busy" }, 500);

  try {
    if (scope === "connected" && snapshot) await processStripeEvent(stripe, snapshot);
    // Endpoint da plataforma apenas registra o evento (estado consultado sob demanda).
    await finishEvent(eventId, "processed");
    return jsonResponse({ received: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "erro desconhecido";
    await finishEvent(eventId, "failed", message);
    // Sem objeto de erro completo: SDKs podem ecoar parâmetros da requisição.
    console.error("[stripe webhook]", scope, type, message.slice(0, 200));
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
