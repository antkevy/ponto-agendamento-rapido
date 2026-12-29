/**
 * Cobrança do SaaS: a Zodyn cobra o estabelecimento pelo plano
 * (Essencial/Profissional), na conta Stripe da PLATAFORMA — separada do
 * Connect, onde o estabelecimento cobra os clientes dele.
 *
 * Nunca importar de rota/componente: usa service_role e a secret key.
 * O navegador fala com /api/saas/* com o JWT do usuário.
 *
 * Sem cobrança real por acidente: o modo (teste/live) é o da
 * STRIPE_SECRET_KEY configurada no Worker. Hoje é sandbox; live só
 * quando o Antony trocar as chaves e criar os endpoints live.
 */

import Stripe from "stripe";
import { supabaseAdmin } from "../integrations/supabase/client.server";
import { SAAS_PLANS, saasAccess, type SaasPlanSlug } from "./saas-entitlement";
import {
  buildSaasCheckoutSessionParams,
  buildSaasPriceCreateParams,
  isUsableSaasPrice,
  saasPriceLookupKey,
} from "./saas-checkout-params";
import {
  latestInvoiceId,
  paymentStatusForInvoice,
  pickSaasSubscriptionForPro,
  validateSaasCheckoutSession,
} from "./saas-reconcile";
import { assertAal2IfMfaEnabled } from "./mfa-aal.server";
import {
  stripeKeyMode,
  stripeModeLockActive,
  STRIPE_TEST_MODE_IN_PRODUCTION_MESSAGE,
  type StripeRuntimeSignals,
} from "./stripe-connect-environment";
import { decidePublicPagePaused } from "./saas-public-status";
import {
  buildSaasPlanChangeParams,
  decideSaasCheckoutAction,
  isLiveStripeSubscriptionStatus,
  isPlanChangeApplied,
  planSlugFromStripePrice,
  saasCheckoutIdempotencyKey,
  saasPlanChangeIdempotencyKey,
} from "./saas-plan-change";

export class SaasBillingError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** Mensagem segura p/ mostrar mesmo em 500 (diagnóstico p/ admin). */
    readonly expose = false,
  ) {
    super(message);
  }
}

/** Resumo estruturado de erro Stripe p/ log, sem segredo nem payload. */
export function describeStripeError(error: unknown): Record<string, unknown> {
  const e = (error ?? {}) as {
    type?: unknown;
    code?: unknown;
    statusCode?: unknown;
    param?: unknown;
    requestId?: unknown;
    message?: unknown;
  };
  return {
    type: typeof e.type === "string" ? e.type : undefined,
    code: typeof e.code === "string" ? e.code : undefined,
    statusCode: typeof e.statusCode === "number" ? e.statusCode : undefined,
    param: typeof e.param === "string" ? e.param : undefined,
    requestId: typeof e.requestId === "string" ? e.requestId : undefined,
    message: typeof e.message === "string" ? e.message.slice(0, 300) : undefined,
  };
}

function isStripeError(error: unknown): boolean {
  const e = (error ?? {}) as { type?: unknown; statusCode?: unknown };
  return typeof e.type === "string" && typeof e.statusCode === "number";
}

/**
 * Traduz erro Stripe conhecido em diagnóstico acionável (sem segredo).
 * Só é exposto ao admin da plataforma; usuário comum vê o genérico.
 */
function stripeConfigHint(error: unknown): string | null {
  const d = describeStripeError(error);
  const msg = String(d.message ?? "").toLowerCase();
  if (d.statusCode === 401 || d.type === "StripeAuthenticationError") {
    return "Stripe recusou a autenticação (401): confira se STRIPE_SECRET_KEY no Worker é a chave secreta padrão (sk_test_/sk_live_) da conta/sandbox da plataforma.";
  }
  if (d.statusCode === 403 || msg.includes("permission") || msg.includes("restricted")) {
    return "Stripe recusou por permissão (403): a STRIPE_SECRET_KEY parece restricted key sem escrita em Products/Prices/Checkout Sessions/Customers/Subscriptions. Troque pela chave secreta padrão da conta/sandbox da plataforma nos secrets do Worker (Lovable).";
  }
  if (d.code === "resource_missing" || msg.includes("no such")) {
    return `Stripe não encontrou o recurso (${String(d.param ?? "sem param")}): preço/cliente pode ser de outra conta ou modo (teste/live) que o da STRIPE_SECRET_KEY.`;
  }
  if (d.type === "StripeInvalidRequestError") {
    return `Stripe recusou o parâmetro ${String(d.param ?? "?")} (${String(d.code ?? d.type)}): ${String(d.message ?? "")}`;
  }
  return null;
}

function env(name: string): string | undefined {
  return typeof process === "undefined" ? undefined : process.env[name];
}
function requireEnv(name: string): string {
  const value = env(name);
  if (!value) throw new SaasBillingError(500, `Configuração ${name} não foi fornecida.`);
  return value;
}
function json(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

let stripePromise: Promise<Stripe> | undefined;
function getStripe(): Promise<Stripe> {
  if (!stripePromise) {
    stripePromise = Promise.resolve(
      new Stripe(requireEnv("STRIPE_SECRET_KEY"), {
        httpClient: Stripe.createFetchHttpClient(),
      }),
    );
  }
  return stripePromise;
}

/** true quando a chave configurada é de teste (sandbox), sk_test_ ou rk_test_. */
export function stripeIsTestMode(): boolean {
  return stripeKeyMode(env("STRIPE_SECRET_KEY")) === "test";
}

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
 * Trava de modo: em produção, chave de teste recusa cobrança do SaaS com
 * erro claro (checkout/troca de plano). Status/portal/cancelamento seguem
 * abertos. Dev local nunca é travado — ver stripe-connect-environment.
 */
function assertStripeChargeAllowed(request: Request): void {
  if (stripeModeLockActive(env("STRIPE_SECRET_KEY"), stripeRuntimeSignals(request))) {
    console.error("[saas] charge blocked: test key in production", {
      keyMode: stripeKeyMode(env("STRIPE_SECRET_KEY")),
    });
    throw new SaasBillingError(503, STRIPE_TEST_MODE_IN_PRODUCTION_MESSAGE, true);
  }
}

// REST service_role enxuto (mesmo padrão de stripe-billing.server.ts).
async function rest<T>(
  table: string,
  params: Record<string, string> = {},
  init: { method?: string; body?: unknown; prefer?: string } = {},
): Promise<T | null> {
  const key = requireEnv("SUPABASE_SERVICE_ROLE_KEY");
  const url = new URL(`${requireEnv("SUPABASE_URL").replace(/\/$/, "")}/rest/v1/${table}`);
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
  const headers: Record<string, string> = { apikey: key, "content-type": "application/json" };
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
    throw new Error(`Supabase REST ${table} falhou (${response.status}): ${detail.slice(0, 300)}`);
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

type PlanRow = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  monthly_price_cents: number;
  trial_days: number;
  features: Record<string, unknown> | null;
  stripe_product_id?: string | null;
  stripe_price_id?: string | null;
};
type SubRow = {
  id: string;
  professional_id: string;
  saas_plan_id: string;
  status: string;
  current_period_start: string | null;
  current_period_end: string | null;
  trial_ends_at: string | null;
  cancel_at: string | null;
  canceled_at: string | null;
  failure_count: number;
  stripe_customer_id?: string | null;
  stripe_subscription_id?: string | null;
  past_due_since?: string | null;
};
type ProRow = { id: string; slug: string; business_name: string; user_id: string };

const PLAN_SELECT =
  "id,slug,name,description,monthly_price_cents,trial_days,features,stripe_product_id,stripe_price_id";
const SUB_SELECT =
  "id,professional_id,saas_plan_id,status,current_period_start,current_period_end,trial_ends_at,cancel_at,canceled_at,failure_count,stripe_customer_id,stripe_subscription_id,past_due_since";

/**
 * Garante os dois planos no banco (seed idempotente em código, além da
 * migração). Se as colunas stripe_* ainda não existirem (migração não
 * aplicada), cai para as colunas antigas sem quebrar o painel.
 */
async function ensurePlans(): Promise<PlanRow[]> {
  let plans: PlanRow[];
  try {
    plans = await restList<PlanRow>("saas_plans", {
      select: PLAN_SELECT,
      order: "monthly_price_cents",
    });
  } catch {
    plans = await restList<PlanRow>("saas_plans", {
      select: "id,slug,name,description,monthly_price_cents,trial_days,features",
      order: "monthly_price_cents",
    });
  }
  for (const def of SAAS_PLANS) {
    const existing = plans.find((p) => p.slug === def.slug);
    if (existing) {
      // Sincroniza preço/descrição/features com a definição em código
      // (ex.: Essencial R$ 27,90 e funcionários ilimitados) sem depender
      // de migração manual; o Price novo na Stripe nasce no checkout,
      // pois ensureStripePrice valida o valor e transfere a lookup_key.
      const features = { max_employees: def.maxEmployees, items: [...def.features] };
      const diverged =
        existing.name !== def.name ||
        existing.description !== def.description ||
        existing.monthly_price_cents !== def.monthlyPriceCents ||
        existing.trial_days !== def.trialDays ||
        JSON.stringify(existing.features ?? null) !== JSON.stringify(features);
      if (diverged) {
        const patched = await rest<PlanRow[]>(
          "saas_plans",
          { id: `eq.${existing.id}` },
          {
            method: "PATCH",
            prefer: "return=representation",
            body: {
              name: def.name,
              description: def.description,
              monthly_price_cents: def.monthlyPriceCents,
              // annual_price_cents fora do PATCH: a definição em código
              // não oferece anual (null) e não pode apagar um preço
              // anual gravado no banco, nem gravar 0 como preço.
              trial_days: def.trialDays,
              is_active: true,
              features,
            },
          },
        ).catch(() => null);
        if (patched?.[0]) Object.assign(existing, patched[0]);
      }
      continue;
    }
    const inserted = await rest<PlanRow[]>(
      "saas_plans",
      { on_conflict: "slug" },
      {
        method: "POST",
        prefer: "return=representation,resolution=ignore-duplicates",
        body: {
          slug: def.slug,
          name: def.name,
          description: def.description,
          monthly_price_cents: def.monthlyPriceCents,
          // Coluna NOT NULL: 0 no banco = anual não oferecido; o
          // checkout nunca lê esse valor sem o guard de preço > 0.
          annual_price_cents: def.annualPriceCents ?? 0,
          trial_days: def.trialDays,
          is_active: true,
          features: { max_employees: def.maxEmployees, items: [...def.features] },
        },
      },
    );
    if (inserted?.[0]) plans.push(inserted[0]);
  }
  return plans.sort((a, b) => a.monthly_price_cents - b.monthly_price_cents);
}

async function getSubscription(professionalId: string): Promise<SubRow | null> {
  try {
    return await restOne<SubRow>("saas_subscriptions", {
      select: SUB_SELECT,
      professional_id: `eq.${professionalId}`,
      order: "created_at.desc",
    });
  } catch {
    // Migração das colunas stripe_* ainda não aplicada.
    return restOne<SubRow>("saas_subscriptions", {
      select:
        "id,professional_id,saas_plan_id,status,current_period_start,current_period_end,trial_ends_at,cancel_at,canceled_at,failure_count",
      professional_id: `eq.${professionalId}`,
      order: "created_at.desc",
    });
  }
}

/**
 * Todo estabelecimento tem assinatura: quem não tem nasce em trial de
 * 14 dias no Essencial a partir de agora (vale para cadastro novo e
 * para o estabelecimento existente na ativação — sem trava surpresa).
 *
 * Só é chamado de rota AUTENTICADA do dono (status/checkout/portal/
 * reconciliação). Rota pública nunca cria trial (C-07): o trial nasce
 * no cadastro (trigger saas_create_trial) e aqui é a rede de segurança
 * do primeiro acesso logado.
 *
 * Corrida (A8): dois ensureTrial simultâneos inserem ao mesmo tempo;
 * com on_conflict=professional_id + ignore-duplicates (unique index
 * saas_subscriptions_professional_uidx), quem perde relê a linha do
 * vencedor em vez de violar o unique e retornar 500.
 */
async function ensureTrial(pro: ProRow, plans: PlanRow[]): Promise<SubRow> {
  const existing = await getSubscription(pro.id);
  if (existing) return existing;
  const essencial = plans.find((p) => p.slug === "essencial") ?? plans[0];
  if (!essencial) throw new SaasBillingError(500, "Planos da Zodyn não configurados.");
  const now = new Date();
  const trialEnds = new Date(now.getTime() + essencial.trial_days * 24 * 60 * 60 * 1000);
  const inserted = await rest<SubRow[]>(
    "saas_subscriptions",
    { on_conflict: "professional_id" },
    {
      method: "POST",
      prefer: "return=representation,resolution=ignore-duplicates",
      body: {
        professional_id: pro.id,
        saas_plan_id: essencial.id,
        status: "trialing",
        trial_ends_at: trialEnds.toISOString(),
        current_period_start: now.toISOString(),
        current_period_end: trialEnds.toISOString(),
      },
    },
  );
  if (inserted?.[0]) return inserted[0];
  // Conflito ignorado: outra chamada simultânea (ou o trigger do
  // cadastro) criou a assinatura primeiro. Relê e usa a dela.
  const winner = await getSubscription(pro.id);
  if (winner) return winner;
  throw new SaasBillingError(500, "Não foi possível iniciar o período grátis.");
}

async function authenticatedPro(request: Request): Promise<{
  pro: ProRow;
  email: string | null;
  isPlatformAdmin: boolean;
  token: string;
  userId: string;
}> {
  const authorization = request.headers.get("authorization") ?? "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!token) throw new SaasBillingError(401, "Entre na sua conta para continuar.");
  const { data, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !data.user) throw new SaasBillingError(401, "Sessão inválida. Entre novamente.");
  const pro = await restOne<ProRow>("profissionais", {
    select: "id,slug,business_name,user_id",
    user_id: `eq.${data.user.id}`,
  });
  if (!pro) throw new SaasBillingError(403, "Perfil do estabelecimento não encontrado.");
  const admin = await restOne<{ user_id: string }>("platform_admins", {
    select: "user_id",
    user_id: `eq.${data.user.id}`,
  }).catch(() => null);
  return {
    pro,
    email: data.user.email ?? null,
    isPlatformAdmin: Boolean(admin),
    token,
    userId: data.user.id,
  };
}

function assertSameOrigin(request: Request): void {
  const origin = request.headers.get("origin");
  if (!origin) return;
  const configured = env("APP_SITE_URL");
  // Aceita a origem configurada OU a do próprio request: APP_SITE_URL
  // velho (domínio anterior) não pode bloquear o checkout no domínio
  // atual. Origem diferente das duas continua recusada (CSRF).
  const allowed = new Set([new URL(request.url).origin]);
  if (configured) allowed.add(new URL(configured).origin);
  if (!allowed.has(origin)) throw new SaasBillingError(403, "Origem da requisição não autorizada.");
}

function siteUrl(request: Request): string {
  const configured = env("APP_SITE_URL");
  const origin = new URL(request.url).origin;
  // Retorno do checkout volta para onde o usuário está; APP_SITE_URL
  // de domínio anterior mandaria para uma URL morta.
  if (configured && new URL(configured).origin === origin) return configured.replace(/\/$/, "");
  return origin;
}

async function statusPayload(pro: ProRow, isPlatformAdmin: boolean, request: Request) {
  const plans = await ensurePlans();
  let sub = await ensureTrial(pro, plans);
  sub = await reconcileStaleSubscription(sub);
  const plan = plans.find((p) => p.id === sub.saas_plan_id) ?? null;
  const access = isPlatformAdmin
    ? { ...saasAccess(sub), allowed: true, publicPageActive: true }
    : saasAccess(sub);
  return {
    testMode: stripeIsTestMode(),
    // Alerta visível ao dono/admin: teste em produção = cobrança bloqueada.
    stripeModeLock: stripeModeLockActive(env("STRIPE_SECRET_KEY"), stripeRuntimeSignals(request)),
    isPlatformAdmin,
    plans: plans.map((p) => ({
      slug: p.slug,
      name: p.name,
      description: p.description,
      monthlyPriceCents: p.monthly_price_cents,
      trialDays: p.trial_days,
      features:
        p.features && Array.isArray((p.features as { items?: unknown }).items)
          ? ((p.features as { items: string[] }).items ?? [])
          : [],
      maxEmployees:
        p.features && typeof p.features === "object"
          ? ((p.features as { max_employees?: number | null }).max_employees ?? null)
          : null,
    })),
    subscription: {
      planSlug: plan?.slug ?? null,
      planName: plan?.name ?? null,
      status: sub.status,
      trialEndsAt: sub.trial_ends_at,
      currentPeriodEnd: sub.current_period_end,
      cancelAt: sub.cancel_at,
      hasStripeSubscription: Boolean(sub.stripe_subscription_id),
    },
    access,
  };
}

/** GET /api/saas/status — plano atual, trial/atraso e acesso do estabelecimento. */
export async function handleSaasStatus(request: Request): Promise<Response> {
  if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405);
  const { pro, isPlatformAdmin, token, userId } = await authenticatedPro(request);
  // Leitura sensível do dono (plano, datas, flag de admin): quem tem MFA
  // só lê com sessão AAL2. Checkout/portal do plano passam pela mesma
  // barreira (ação financeira): senha roubada em AAL1 não assina, troca
  // de plano nem abre o portal que cancela/troca cartão.
  await assertAal2IfMfaEnabled({
    token,
    userId,
    makeError: (status, message) => new SaasBillingError(status, message),
  });
  return json(await statusPayload(pro, isPlatformAdmin, request));
}

/**
 * Produto/preço na Stripe da plataforma, criados/reusados por lookup_key
 * (verificável, sem price_id inventado). Grava os IDs no plano quando a
 * migração já tiver as colunas.
 */
async function ensureStripePrice(stripe: Stripe, plan: PlanRow): Promise<string> {
  const lookupKey = saasPriceLookupKey(plan.slug);
  const usable = (p: Stripe.Price | undefined): p is Stripe.Price => isUsableSaasPrice(p, plan);
  // Mesmo padrão provado dos planos do estabelecimento: reusa o price_id
  // gravado, validando valor/intervalo, antes de procurar/criar outro.
  if (plan.stripe_price_id) {
    const stored = await stripe.prices.retrieve(plan.stripe_price_id).catch(() => undefined);
    if (usable(stored)) return stored.id;
  }
  const existing = await stripe.prices.list({ lookup_keys: [lookupKey], active: true, limit: 1 });
  if (usable(existing.data[0])) return existing.data[0].id;
  // stripe_product_id gravado pode ser do outro modo (sandbox x live):
  // só reusa se existir neste modo, senão cria produto novo aqui.
  const storedProduct = plan.stripe_product_id
    ? await stripe.products.retrieve(plan.stripe_product_id).catch(() => undefined)
    : undefined;
  const featureItems =
    plan.features && Array.isArray((plan.features as { items?: unknown }).items)
      ? ((plan.features as { items: string[] }).items ?? [])
      : [];
  const productId =
    storedProduct?.id ??
    (
      await stripe.products.create({
        name: `Zodyn ${plan.name}`,
        description: plan.description ?? undefined,
        marketing_features: featureItems.map((name) => ({ name })),
        metadata: { kind: "saas", plan_slug: plan.slug },
      })
    ).id;
  const product = { id: productId };
  const price = await stripe.prices.create(
    buildSaasPriceCreateParams({
      plan,
      productId: product.id,
      transferLookupKey: Boolean(existing.data[0]),
    }),
  );
  await rest(
    "saas_plans",
    { id: `eq.${plan.id}` },
    {
      method: "PATCH",
      prefer: "return=minimal",
      body: { stripe_product_id: product.id, stripe_price_id: price.id },
    },
  ).catch(() => undefined);
  return price.id;
}

/** URL da fatura hospedada (pagar proration pendente), se expandida. */
function hostedInvoiceUrl(subscription: Stripe.Subscription): string | null {
  const invoice = subscription.latest_invoice;
  if (invoice && typeof invoice === "object") return invoice.hosted_invoice_url ?? null;
  return null;
}

function isResourceMissing(error: unknown): boolean {
  return describeStripeError(error).code === "resource_missing";
}

/**
 * Assinatura Stripe viva deste estabelecimento, se existir — a verdade
 * para decidir checkout novo × troca de preço (C-10). Não confiar só
 * no status local: webhook perdido deixaria local canceled/pending com
 * a assinatura cobrando na Stripe, e abrir outro checkout duplicaria a
 * cobrança.
 *
 * - Com stripe_subscription_id local: busca na Stripe. resource_missing
 *   (id de outro modo teste/live ou apagado) = nenhuma viva neste modo,
 *   pode abrir checkout; outro erro propaga (fail-closed: na dúvida,
 *   não abrir checkout que pode duplicar).
 * - Sem id local: procura por metadata (kind=saas + professional_id),
 *   cobrindo checkout pago cujo webhook/reconciliação não gravaram.
 *   Achou viva: adota localmente via reconciliação e devolve. Se a
 *   busca falhar e já houve cobrança (customer conhecido ou status
 *   fora de trial), propaga; em trial puro sem customer, registra e
 *   segue — travar o primeiro checkout porque a busca caiu seria pior
 *   que o risco residual de duplicar (a sessão tem idempotency key e o
 *   retorno reconcilia).
 */
async function findExistingStripeSubscription(
  stripe: Stripe,
  pro: ProRow,
  sub: SubRow,
): Promise<Stripe.Subscription | null> {
  if (sub.stripe_subscription_id) {
    try {
      const existing = await stripe.subscriptions.retrieve(sub.stripe_subscription_id, {
        expand: ["latest_invoice"],
      });
      const owner = existing.metadata?.professional_id;
      if (owner && owner !== pro.id) {
        // Linha local apontando p/ assinatura de outro estabelecimento:
        // não trocar preço nem abrir checkout por cima. Suporte resolve.
        throw new SaasBillingError(
          409,
          "Encontramos uma inconsistência na sua assinatura. Fale com o suporte da Zodyn para regularizar.",
        );
      }
      return existing;
    } catch (error) {
      if (error instanceof SaasBillingError) throw error;
      if (isResourceMissing(error)) {
        console.warn("[saas] stripe_subscription_id inexistente no modo atual", sub.id);
        return null;
      }
      throw error;
    }
  }
  try {
    const found = await stripe.subscriptions.search({
      query: `metadata['kind']:'saas' AND metadata['professional_id']:'${pro.id}'`,
      limit: 10,
    });
    const live = found.data
      .filter(
        (candidate) =>
          candidate.metadata?.kind === "saas" &&
          candidate.metadata?.professional_id === pro.id &&
          isLiveStripeSubscriptionStatus(candidate.status),
      )
      .sort((a, b) => (b.created ?? 0) - (a.created ?? 0));
    if (live.length > 1) {
      console.warn("[saas] multiplas assinaturas Stripe vivas", pro.id, live.length);
    }
    const existing = live[0] ?? null;
    if (existing) {
      // Adota a assinatura encontrada (grava ids/status/plano do Price)
      // para o painel e os webhooks enxergarem o estado real.
      await reconcileStripeSubscription(stripe, existing);
      return stripe.subscriptions
        .retrieve(existing.id, { expand: ["latest_invoice"] })
        .catch(() => existing);
    }
    return null;
  } catch (error) {
    console.error(
      "[saas] busca de assinatura existente",
      JSON.stringify(describeStripeError(error)),
    );
    if (sub.stripe_customer_id || sub.status !== "trialing") throw error;
    return null;
  }
}

const CHECKOUT_BLOCKED_MESSAGES: Record<string, string> = {
  incomplete:
    "Há um pagamento de assinatura pendente de confirmação. Conclua esse pagamento ou aguarde ele expirar para assinar de novo.",
  unpaid:
    "Sua assinatura está com pagamento não confirmado. Regularize pelo portal de cobrança (Gerenciar cobrança) para trocar de plano.",
  paused:
    "Sua assinatura está pausada na Stripe. Retome pelo portal de cobrança (Gerenciar cobrança) para trocar de plano.",
  past_due_same_plan:
    "Você já está neste plano, com pagamento em atraso. Regularize pelo portal de cobrança (Gerenciar cobrança).",
  unknown_status:
    "Não foi possível confirmar o estado da sua assinatura na Stripe agora. Tente novamente em instantes.",
};

/**
 * POST /api/saas/checkout { planSlug } — assinar/trocar de plano.
 * Sem assinatura Stripe viva: Checkout hospedado (cartão; Pix não é
 * meio de assinatura recorrente automática na Stripe BR — documentado).
 * Com assinatura viva: troca o preço na mesma assinatura, cobrando a
 * proration na hora (always_invoice) e só aplicando a troca se pagar
 * (pending_if_incomplete) — plano novo nunca é gravado antes de pagar
 * (C-10). A decisão usa o status na Stripe, não o local, para não
 * abrir checkout duplicado com status local defasado.
 */
export async function handleSaasCheckout(request: Request): Promise<Response> {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  assertSameOrigin(request);
  const { pro, email, isPlatformAdmin, token, userId } = await authenticatedPro(request);
  await assertAal2IfMfaEnabled({
    token,
    userId,
    makeError: (status, message) => new SaasBillingError(status, message),
  });
  assertStripeChargeAllowed(request);
  const body = (await request.json().catch(() => ({}))) as { planSlug?: string };
  const slug = body.planSlug as SaasPlanSlug | undefined;
  if (slug !== "essencial" && slug !== "profissional") {
    throw new SaasBillingError(400, "Plano inválido.");
  }
  const plans = await ensurePlans();
  const plan = plans.find((p) => p.slug === slug);
  if (!plan) throw new SaasBillingError(500, "Plano não configurado.");
  try {
    const sub = await ensureTrial(pro, plans);
    const stripe = await getStripe();
    const priceId = await ensureStripePrice(stripe, plan);
    const existing = await findExistingStripeSubscription(stripe, pro, sub);
    const item = existing?.items.data[0];
    const decision = decideSaasCheckoutAction({
      stripeStatus: existing?.status ?? null,
      currentPlanSlug: planSlugFromStripePrice(item?.price, plans),
      targetPlanSlug: slug,
      hasPendingUpdate: Boolean(existing?.pending_update),
    });

    if (decision.action === "blocked") {
      throw new SaasBillingError(409, CHECKOUT_BLOCKED_MESSAGES[decision.reason]);
    }

    if (decision.action === "already_on_plan" && existing) {
      await reconcileStripeSubscription(stripe, existing);
      return json({ ok: true, changed: false, already: true, status: existing.status });
    }

    if (decision.action === "pending_update" && existing) {
      // Troca anterior aguardando pagamento da proration: plano antigo
      // continua valendo. Devolve a fatura p/ pagar, sem nova troca.
      await reconcileStripeSubscription(stripe, existing);
      const url = hostedInvoiceUrl(existing);
      return json({
        ok: true,
        changed: false,
        pending: true,
        status: existing.status,
        ...(url ? { url } : {}),
      });
    }

    if (decision.action === "change_price" && existing) {
      if (!item) throw new SaasBillingError(500, "Assinatura sem item para trocar de plano.");
      if (item.price.id === priceId) {
        await reconcileStripeSubscription(stripe, existing);
        return json({ ok: true, changed: false, already: true, status: existing.status });
      }
      const updated = await stripe.subscriptions.update(
        existing.id,
        buildSaasPlanChangeParams({ itemId: item.id, priceId }),
        {
          idempotencyKey: saasPlanChangeIdempotencyKey({
            stripeSubscriptionId: existing.id,
            itemId: item.id,
            fromPriceId: item.price.id,
            toPriceId: priceId,
            latestInvoiceId: latestInvoiceId(existing),
          }),
        },
      );
      // A resposta do update pode não refletir a troca aplicada ainda;
      // relê antes de sincronizar/decidir (documentação da Stripe).
      const fresh = await stripe.subscriptions
        .retrieve(existing.id, { expand: ["latest_invoice"] })
        .catch(() => updated);
      // Sincroniza do estado real: plano derivado do Price vigente.
      // Pagou => Price novo => plano novo. Não pagou => pending_update
      // mantém Price/plano antigos; nada é gravado antes de pagar.
      await reconcileStripeSubscription(stripe, fresh);
      const applied = isPlanChangeApplied({
        hasPendingUpdate: Boolean(fresh.pending_update),
        currentPriceId: fresh.items.data[0]?.price.id,
        targetPriceId: priceId,
      });
      const url = applied ? null : hostedInvoiceUrl(fresh);
      return json({
        ok: true,
        changed: applied,
        pending: !applied,
        status: fresh.status,
        ...(url ? { url } : {}),
      });
    }

    const stripeCustomerId = sub.stripe_customer_id ?? stripeId(existing?.customer);
    const session = await stripe.checkout.sessions.create(
      buildSaasCheckoutSessionParams({
        priceId,
        planSlug: slug,
        professionalId: pro.id,
        subscriptionId: sub.id,
        stripeCustomerId,
        email,
        siteUrl: siteUrl(request),
      }),
      {
        idempotencyKey: saasCheckoutIdempotencyKey({
          professionalId: pro.id,
          subscriptionId: sub.id,
          planSlug: slug,
          priceId,
          stripeCustomerId,
          email,
          cycleMarker: sub.current_period_end ?? sub.trial_ends_at ?? sub.status,
        }),
      },
    );
    if (!session.url) throw new SaasBillingError(500, "Não foi possível abrir o checkout.");
    return json({ url: session.url });
  } catch (error) {
    if (error instanceof SaasBillingError) throw error;
    console.error("[saas] checkout", JSON.stringify(describeStripeError(error)));
    const hint = isStripeError(error) ? stripeConfigHint(error) : null;
    if (hint && isPlatformAdmin) throw new SaasBillingError(500, hint, true);
    throw error;
  }
}

/** POST /api/saas/portal — portal do cliente (trocar cartão, cancelar, faturas). */
export async function handleSaasPortal(request: Request): Promise<Response> {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  assertSameOrigin(request);
  const { pro, isPlatformAdmin, token, userId } = await authenticatedPro(request);
  await assertAal2IfMfaEnabled({
    token,
    userId,
    makeError: (status, message) => new SaasBillingError(status, message),
  });
  const plans = await ensurePlans();
  const sub = await ensureTrial(pro, plans);
  if (!sub.stripe_customer_id) {
    throw new SaasBillingError(400, "Assine um plano primeiro para gerenciar a cobrança.");
  }
  const stripe = await getStripe();
  try {
    const session = await stripe.billingPortal.sessions.create({
      customer: sub.stripe_customer_id,
      return_url: `${siteUrl(request)}/app/configuracoes?tab=plano`,
      locale: "pt-BR",
    });
    return json({ url: session.url });
  } catch (error) {
    console.error("[saas] portal", JSON.stringify(describeStripeError(error)));
    const hint = isStripeError(error) ? stripeConfigHint(error) : null;
    if (hint && isPlatformAdmin) throw new SaasBillingError(500, hint, true);
    throw error;
  }
}

/**
 * GET /api/saas/public-status?slug= — a página pública está pausada?
 * Só um booleano: nunca expõe inadimplência ao cliente final.
 *
 * SOMENTE LEITURA (C-07): nada de ensurePlans/ensureTrial aqui. Quem
 * sabe o slug (público, no sitemap) não pode iniciar o trial alheio
 * nem gerar escrita sem autenticação. O trial nasce no cadastro
 * (trigger) e no primeiro acesso autenticado do dono; a decisão de
 * pausar sem assinatura está documentada em saas-public-status.ts.
 */
export async function handleSaasPublicStatus(request: Request): Promise<Response> {
  if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405);
  const slug = new URL(request.url).searchParams.get("slug") ?? "";
  if (!slug) throw new SaasBillingError(400, "slug obrigatório.");
  const pro = await restOne<ProRow>("profissionais", {
    select: "id,slug,business_name,user_id",
    slug: `eq.${slug}`,
  });
  if (!pro)
    return json({ paused: decidePublicPagePaused({ proFound: false, subscription: null }).paused });
  let sub: SubRow | null = null;
  let readFailed = false;
  try {
    sub = await getSubscription(pro.id);
  } catch (error) {
    readFailed = true;
    console.error("[saas] public-status leitura", error instanceof Error ? error.message : error);
  }
  const decision = decidePublicPagePaused({ proFound: true, subscription: sub, readFailed });
  return json({ paused: decision.paused });
}

// ---------------------------------------------------------------------------
// Webhooks da plataforma (eventos do SaaS; conta conectada nunca cai aqui)
// ---------------------------------------------------------------------------

function stripeId(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && "id" in value) {
    const id = (value as { id?: unknown }).id;
    return typeof id === "string" ? id : null;
  }
  return null;
}
function unixToIso(value: number | null | undefined): string | null {
  return typeof value === "number" ? new Date(value * 1000).toISOString() : null;
}

function mapStatus(stripeStatus: string): string {
  switch (stripeStatus) {
    case "trialing":
      return "trialing";
    case "active":
      return "active";
    case "past_due":
    case "unpaid":
      return "past_due";
    case "canceled":
      return "canceled";
    case "incomplete_expired":
      return "expired";
    default:
      return "pending";
  }
}

async function findSubByStripeOrMetadata(
  stripeSubscriptionId: string | null,
  metadata: Stripe.Metadata | null | undefined,
): Promise<SubRow | null> {
  const localId = metadata?.saas_subscription_id;
  if (localId) {
    const byLocal = await restOne<SubRow>("saas_subscriptions", {
      select: SUB_SELECT,
      id: `eq.${localId}`,
    }).catch(() => null);
    if (byLocal) return byLocal;
  }
  if (stripeSubscriptionId) {
    return restOne<SubRow>("saas_subscriptions", {
      select: SUB_SELECT,
      stripe_subscription_id: `eq.${stripeSubscriptionId}`,
    }).catch(() => null);
  }
  return null;
}

async function syncSubscription(subscription: Stripe.Subscription): Promise<boolean> {
  const row = await findSubByStripeOrMetadata(subscription.id, subscription.metadata);
  if (!row) return false;
  const item = subscription.items?.data?.[0] as
    | {
        current_period_start?: number;
        current_period_end?: number;
        price?: { id?: string; lookup_key?: string | null };
      }
    | undefined;
  const status = mapStatus(subscription.status);
  const plans = await ensurePlans();
  // Plano = Price vigente na Stripe (C-10): troca com pagamento pendente
  // mantém o Price antigo, logo o plano antigo — metadata gravada antes
  // de pagar não promove ninguém. Metadata só é fallback p/ Price sem
  // lookup_key reconhecível (ex.: criado à mão no Dashboard).
  const planSlug = planSlugFromStripePrice(item?.price, plans) ?? subscription.metadata?.plan_slug;
  const plan = planSlug ? plans.find((p) => p.slug === planSlug) : undefined;
  await rest(
    "saas_subscriptions",
    { id: `eq.${row.id}` },
    {
      method: "PATCH",
      prefer: "return=minimal",
      body: {
        ...(plan ? { saas_plan_id: plan.id } : {}),
        status,
        stripe_customer_id: stripeId(subscription.customer),
        stripe_subscription_id: subscription.id,
        current_period_start: unixToIso(item?.current_period_start ?? subscription.start_date),
        current_period_end: unixToIso(item?.current_period_end),
        trial_ends_at: unixToIso(subscription.trial_end) ?? row.trial_ends_at,
        cancel_at: unixToIso(subscription.cancel_at),
        canceled_at: unixToIso(subscription.canceled_at),
        past_due_since:
          status === "past_due" ? (row.past_due_since ?? new Date().toISOString()) : null,
        ...(status === "active" ? { failure_count: 0 } : {}),
        updated_at: new Date().toISOString(),
      },
    },
  );
  return true;
}

async function recordPayment(
  invoice: Stripe.Invoice,
  status: "pending" | "confirmed" | "overdue",
): Promise<void> {
  const subscriptionId = stripeId(
    (invoice as unknown as { subscription?: unknown }).subscription ??
      (invoice as unknown as { parent?: { subscription_details?: { subscription?: unknown } } })
        .parent?.subscription_details?.subscription,
  );
  const metadata =
    (invoice as unknown as { parent?: { subscription_details?: { metadata?: Stripe.Metadata } } })
      .parent?.subscription_details?.metadata ?? invoice.metadata;
  const row = await findSubByStripeOrMetadata(subscriptionId, metadata);
  if (!row) return;
  const amount = status === "confirmed" ? (invoice.amount_paid ?? 0) : (invoice.amount_due ?? 0);
  const body = {
    subscription_id: row.id,
    stripe_invoice_id: invoice.id,
    status,
    amount_cents: amount,
    billing_type: "card",
    invoice_url: invoice.hosted_invoice_url ?? null,
    due_date: invoice.due_date ? unixToIso(invoice.due_date)?.slice(0, 10) : null,
    paid_at:
      status === "confirmed"
        ? (unixToIso(invoice.status_transitions?.paid_at) ?? new Date().toISOString())
        : null,
    metadata: { kind: "saas", stripe_invoice_id: invoice.id },
  };
  const existing = await restOne<{ id: string }>("saas_payments", {
    select: "id",
    stripe_invoice_id: `eq.${invoice.id}`,
  }).catch(() => null);
  if (existing) {
    await rest(
      "saas_payments",
      { id: `eq.${existing.id}` },
      {
        method: "PATCH",
        prefer: "return=minimal",
        body,
      },
    );
  } else {
    await rest(
      "saas_payments",
      { on_conflict: "stripe_invoice_id" },
      {
        method: "POST",
        prefer: "return=minimal,resolution=ignore-duplicates",
        body,
      },
    );
  }
  if (status === "overdue") {
    await rest(
      "saas_subscriptions",
      { id: `eq.${row.id}` },
      {
        method: "PATCH",
        prefer: "return=minimal",
        body: {
          status: "past_due",
          failure_count: (row.failure_count ?? 0) + 1,
          past_due_since: row.past_due_since ?? new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      },
    );
  }
}

/**
 * Reconcilia uma assinatura Stripe do SaaS com o banco: ativa/atualiza
 * saas_subscriptions e grava a fatura mais recente em saas_payments
 * (idempotente por stripe_invoice_id, via recordPayment). É o mesmo
 * caminho do webhook, chamado também no retorno do checkout e no
 * status com período vencido — webhook atrasado/ausente não deixa
 * quem pagou sem ativação.
 */
async function reconcileStripeSubscription(
  stripe: Stripe,
  subscription: Stripe.Subscription,
): Promise<boolean> {
  const synced = await syncSubscription(subscription);
  if (!synced) return false;
  const invoiceId = latestInvoiceId(subscription);
  if (invoiceId) {
    const invoice = await stripe.invoices.retrieve(invoiceId).catch(() => null);
    const paymentStatus = invoice ? paymentStatusForInvoice(invoice.status) : null;
    if (invoice && paymentStatus) await recordPayment(invoice, paymentStatus);
  }
  return true;
}

// Throttle por isolate: reconciliar no status no máximo 1x/15min por
// assinatura, para não chamar a Stripe a cada leitura do painel.
const reconcileAttempts = new Map<string, number>();
const RECONCILE_THROTTLE_MS = 15 * 60 * 1000;
function reconcileThrottled(key: string): boolean {
  const now = Date.now();
  const last = reconcileAttempts.get(key) ?? 0;
  if (now - last < RECONCILE_THROTTLE_MS) return true;
  reconcileAttempts.set(key, now);
  return false;
}

/**
 * Status com assinatura active/past_due e período vencido (webhook de
 * renovação/cancelamento pode ter se perdido): reconsulta a Stripe e
 * atualiza o banco antes de calcular o acesso. Falha na Stripe não
 * quebra o status — vale o entitlement fail-closed sobre o dado local.
 * Não roda em rota pública (public-status): slug público não pode
 * disparar chamada à Stripe.
 */
async function reconcileStaleSubscription(sub: SubRow): Promise<SubRow> {
  if (!sub.stripe_subscription_id) return sub;
  if (sub.status !== "active" && sub.status !== "past_due") return sub;
  const periodEndMs = sub.current_period_end ? Date.parse(sub.current_period_end) : NaN;
  const stale = Number.isNaN(periodEndMs) || periodEndMs <= Date.now();
  if (!stale || reconcileThrottled(`stale:${sub.id}`)) return sub;
  try {
    const stripe = await getStripe();
    const subscription = await stripe.subscriptions.retrieve(sub.stripe_subscription_id);
    if (await reconcileStripeSubscription(stripe, subscription)) {
      return (await getSubscription(sub.professional_id)) ?? sub;
    }
  } catch (error) {
    console.error("[saas] reconcile_stale", JSON.stringify(describeStripeError(error)));
  }
  return sub;
}

/**
 * POST /api/saas/reconcile-checkout { sessionId? } — retorno do Checkout.
 * O front chama ao detectar `saas=success`; o servidor confirma na
 * Stripe (sessão paga, metadata do SaaS, deste estabelecimento) e ativa
 * saas_subscriptions + saas_payments mesmo se o webhook não chegou.
 * Sem sessionId (retorno antigo sem placeholder na success_url), procura
 * a assinatura do SaaS deste estabelecimento na Stripe por metadata.
 * Idempotente: chamar de novo não duplica pagamento nem cobrança.
 */
export async function handleSaasReconcileCheckout(request: Request): Promise<Response> {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  assertSameOrigin(request);
  const { pro, isPlatformAdmin } = await authenticatedPro(request);
  // Reconciliação ativa plano pago: mesma trava do checkout.
  assertStripeChargeAllowed(request);
  const body = (await request.json().catch(() => ({}))) as { sessionId?: unknown };
  const sessionId = typeof body.sessionId === "string" ? body.sessionId : "";
  if (sessionId && !/^cs_(test|live)_[A-Za-z0-9]+$/.test(sessionId)) {
    throw new SaasBillingError(400, "Sessão de checkout inválida.");
  }
  try {
    const plans = await ensurePlans();
    const sub = await ensureTrial(pro, plans);
    const stripe = await getStripe();

    let subscription: Stripe.Subscription | null = null;
    if (sessionId) {
      const session = await stripe.checkout.sessions.retrieve(sessionId);
      const validation = validateSaasCheckoutSession(session, {
        professionalId: pro.id,
        subscriptionId: sub.id,
      });
      if (!validation.ok) {
        return json({ reconciled: false, reason: validation.reason });
      }
      subscription = await stripe.subscriptions.retrieve(validation.stripeSubscriptionId);
    } else if (!reconcileThrottled(`search:${pro.id}`)) {
      const found = await stripe.subscriptions.search({
        query: `metadata['kind']:'saas' AND metadata['professional_id']:'${pro.id}'`,
        limit: 10,
      });
      const picked = pickSaasSubscriptionForPro(found.data, pro.id);
      subscription = picked
        ? (found.data.find((candidate) => candidate.id === picked.id) ?? null)
        : null;
    }

    if (!subscription) return json({ reconciled: false, reason: "assinatura_nao_encontrada" });
    const reconciled = await reconcileStripeSubscription(stripe, subscription);
    if (!reconciled) return json({ reconciled: false, reason: "assinatura_local_nao_encontrada" });
    return json({ reconciled: true, status: subscription.status });
  } catch (error) {
    if (error instanceof SaasBillingError) throw error;
    console.error("[saas] reconcile_checkout", JSON.stringify(describeStripeError(error)));
    const hint = isStripeError(error) ? stripeConfigHint(error) : null;
    if (hint && isPlatformAdmin) throw new SaasBillingError(500, hint, true);
    throw error;
  }
}

/**
 * Processa evento v1 da conta da plataforma se for do SaaS.
 * Retorna true se tratou; false para o chamador ignorar/registrar.
 * Idempotência do evento é do chamador (webhook_events/claimEvent).
 */
export async function processSaasPlatformEvent(event: Stripe.Event): Promise<boolean> {
  if (event.account) return false; // evento de conta conectada nunca é do SaaS
  const stripe = await getStripe();
  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object as Stripe.Checkout.Session;
      if (session.metadata?.kind !== "saas" || session.mode !== "subscription") return false;
      const subscriptionId = stripeId(session.subscription);
      if (!subscriptionId) return true;
      const subscription = await stripe.subscriptions.retrieve(subscriptionId);
      // Evento do SaaS que não grava NÃO é "processado": lançar faz o
      // webhook responder 500 e a Stripe retentar, em vez de marcar
      // processed e perder a ativação em silêncio.
      if (!(await reconcileStripeSubscription(stripe, subscription))) {
        throw new Error(`saas checkout sem assinatura local (session ${session.id})`);
      }
      return true;
    }
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted": {
      const subscription = event.data.object as Stripe.Subscription;
      if (subscription.metadata?.kind !== "saas") return false;
      if (!(await syncSubscription(subscription))) {
        throw new Error(`saas subscription sem linha local (${subscription.id})`);
      }
      return true;
    }
    case "invoice.paid": {
      const invoice = event.data.object as Stripe.Invoice;
      const subscriptionId = stripeId(
        (invoice as unknown as { subscription?: unknown }).subscription ??
          (invoice as unknown as { parent?: { subscription_details?: { subscription?: unknown } } })
            .parent?.subscription_details?.subscription,
      );
      if (!subscriptionId) return false;
      const row = await findSubByStripeOrMetadata(subscriptionId, invoice.metadata);
      if (!row) {
        // Fatura da plataforma sem linha local: pode ser fora do SaaS;
        // registra em log em vez de sumir como "ignorado".
        console.warn("[saas] invoice.paid sem assinatura local", invoice.id);
        return false;
      }
      await recordPayment(invoice, "confirmed");
      const subscription = await stripe.subscriptions.retrieve(subscriptionId).catch(() => null);
      if (subscription) await syncSubscription(subscription);
      return true;
    }
    case "invoice.payment_failed": {
      const invoice = event.data.object as Stripe.Invoice;
      const subscriptionId = stripeId(
        (invoice as unknown as { subscription?: unknown }).subscription ??
          (invoice as unknown as { parent?: { subscription_details?: { subscription?: unknown } } })
            .parent?.subscription_details?.subscription,
      );
      if (!subscriptionId) return false;
      const row = await findSubByStripeOrMetadata(subscriptionId, invoice.metadata);
      if (!row) return false;
      await recordPayment(invoice, "overdue");
      return true;
    }
    default:
      return false;
  }
}

export async function handleSaas(request: Request, pathname: string): Promise<Response> {
  switch (pathname) {
    case "/api/saas/status":
      return handleSaasStatus(request);
    case "/api/saas/checkout":
      return handleSaasCheckout(request);
    case "/api/saas/portal":
      return handleSaasPortal(request);
    case "/api/saas/reconcile-checkout":
      return handleSaasReconcileCheckout(request);
    case "/api/saas/public-status":
      return handleSaasPublicStatus(request);
    default:
      return json({ error: "not_found" }, 404);
  }
}
