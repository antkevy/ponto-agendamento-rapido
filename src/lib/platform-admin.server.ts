import { supabaseAdmin } from "../integrations/supabase/client.server";
import { zonedDateKey, zonedMonthBounds } from "./booking";
import { assertAal2IfMfaEnabled } from "./mfa-aal.server";
import {
  clientIpFromHeaders,
  isUuid,
  maskEmail,
  maskPhone,
  sanitizeAuditDetails,
  sanitizeErrorText,
  sanitizeRequirements,
} from "./platform-admin-masking";

/**
 * Admin da plataforma (Fase 1 — somente leitura).
 *
 * Barreira real fica aqui, no servidor: JWT da sessão -> auth.getUser ->
 * confere `platform_admins` -> só então a service role lê dados de todos
 * os estabelecimentos. Esconder o menu no front não é segurança.
 *
 * Admin é SOMENTE quem está em `platform_admins` (a migração
 * 20261221220000 já foi aplicada e as contas do Antony já estão na
 * tabela). O fallback temporário por e-mail hardcoded foi removido na
 * correção de segurança de 2026-12-22: ele anulava a revogação (tirar
 * da tabela não tirava o acesso) e um e-mail recadastrado herdaria
 * admin da plataforma. Para revogar, basta deletar a linha da tabela.
 *
 * Quem tem MFA cadastrado só entra com sessão AAL2 (senha + código);
 * sessão AAL1 recebe 403 pedindo para completar o MFA. Quem não tem
 * MFA não é bloqueado por esta checagem.
 *
 * Leitura sensível gera auditoria (item 10/C-02): cada aba grava
 * `read:<aba>` em `platform_audit_log` com o IP em `details.ip`
 * (a tabela não tem coluna de IP). A gravação corre em paralelo e a
 * resposta espera no máximo AUDIT_WAIT_MS por ela; falha só loga no
 * servidor, nunca quebra a leitura. `/me` não audita: é checagem de
 * menu a cada login, não leitura de dados de terceiros.
 *
 * Payloads enxutos (C-03): listas mascaram e-mail/telefone (o
 * detalhe de um estabelecimento revela), a lista de pagamentos não
 * carrega `invoice_url` (link hospedado da Stripe funciona como
 * bearer token) e `details`/`requirements`/`last_error` passam por
 * truncamento/sanitização em platform-admin-masking.ts. Exceção
 * deliberada: abas Auditoria e Admins mostram o e-mail dos próprios
 * admins — mascarar ali destruiria a prestação de contas e não há
 * "detalhe" para revelar depois.
 */

export class PlatformAdminError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

// Tabelas novas ainda não estão nos tipos gerados; ponte tipada por linha
// (sem editar os tipos gerados), sempre atrás da verificação de admin.
type StripeAccountRow = {
  professional_id: string;
  stripe_account_id: string;
  account_status: string | null;
  charges_enabled: boolean;
  payouts_enabled: boolean;
  details_submitted: boolean;
  requirements: unknown;
  last_error: unknown;
  connected_at: string | null;
  updated_at: string | null;
};

type SaasSubscriptionRow = {
  id: string;
  professional_id: string;
  saas_plan_id: string;
  status: string;
  trial_ends_at: string | null;
  current_period_start: string | null;
  current_period_end: string | null;
  failure_count: number;
  canceled_at: string | null;
  created_at: string;
};

type SaasPlanRow = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  monthly_price_cents: number;
  annual_price_cents: number | null;
  trial_days: number;
  is_active: boolean;
  created_at: string;
};

type AppointmentRow = {
  professional_id: string;
  starts_at: string;
  created_at: string;
  status: string;
};

type WebhookEventRow = {
  id: string;
  provider: string | null;
  type: string;
  status: string;
  attempts: number;
  last_error: unknown;
  created_at: string;
  processed_at: string | null;
};

type PlatformAdminRow = {
  user_id: string;
  email: string | null;
  created_at: string;
  created_by: string | null;
};

type UserSecurityRow = { user_id: string; role: string | null };

type SaasPaymentRow = {
  id: string;
  subscription_id: string;
  status: string;
  amount_cents: number;
  billing_type: string | null;
  due_date: string | null;
  paid_at: string | null;
  created_at: string;
};

type AuditLogRow = {
  id: string;
  admin_user_id: string;
  action: string;
  professional_id: string | null;
  details: unknown;
  created_at: string;
};

type DbError = { message: string; code?: string };
type QueryResult<T> = PromiseLike<{ data: T | null; error: DbError | null; count: number | null }>;
type QueryBuilder<Row> = QueryResult<Row[]> & {
  select: (
    cols?: string,
    opts?: { count?: "exact" | "planned" | "estimated"; head?: boolean },
  ) => QueryBuilder<Row>;
  eq: (col: string, value: unknown) => QueryBuilder<Row>;
  neq: (col: string, value: unknown) => QueryBuilder<Row>;
  order: (col: string, opts?: { ascending?: boolean }) => QueryBuilder<Row>;
  limit: (n: number) => QueryBuilder<Row>;
  maybeSingle: () => QueryResult<Row | null>;
  insert: (row: Record<string, unknown>) => QueryBuilder<Row>;
};

const db = () =>
  supabaseAdmin as unknown as {
    from: <Row>(table: string) => QueryBuilder<Row>;
    auth: typeof supabaseAdmin.auth;
  };

async function requirePlatformAdmin(request: Request) {
  const authorization = request.headers.get("authorization") ?? "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!token) throw new PlatformAdminError(401, "Entre na sua conta para continuar.");
  const { data, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !data.user) throw new PlatformAdminError(401, "Sessão inválida. Entre novamente.");
  const user = data.user;

  const { data: row, error: tableError } = await db()
    .from<Pick<PlatformAdminRow, "user_id">>("platform_admins")
    .select("user_id")
    .eq("user_id", user.id)
    .maybeSingle();
  // Erro na consulta falha fechado: sem fallback por e-mail.
  if (tableError || !row) {
    throw new PlatformAdminError(403, "Sem acesso ao admin da plataforma.");
  }

  await assertAal2IfMfaEnabled({
    token,
    userId: user.id,
    makeError: (status, message) => new PlatformAdminError(status, message),
  });
  return user;
}

type ProfessionalRow = {
  id: string;
  business_name: string;
  slug: string;
  user_id: string;
  owner_name: string | null;
  email: string | null;
  phone: string | null;
  city: string | null;
  category: string | null;
  created_at: string;
};

async function ownerEmails(): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  for (let page = 1; page <= 20; page += 1) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({
      page,
      perPage: 100,
    });
    if (error) break;
    for (const u of data.users) if (u.email) map.set(u.id, u.email);
    if (data.users.length < 100) break;
  }
  return map;
}

async function loadAll() {
  const [pros, stripes, subs, plans, appts, webhooks, emails] = await Promise.all([
    db()
      .from<ProfessionalRow>("profissionais")
      .select("id,business_name,slug,user_id,owner_name,email,phone,city,category,created_at")
      .order("created_at", { ascending: false })
      .limit(1000),
    db()
      .from<StripeAccountRow>("stripe_accounts")
      .select(
        "professional_id,stripe_account_id,account_status,charges_enabled,payouts_enabled,details_submitted,requirements,last_error,connected_at",
      )
      .limit(1000),
    db()
      .from<SaasSubscriptionRow>("saas_subscriptions")
      .select(
        "professional_id,saas_plan_id,status,trial_ends_at,current_period_start,current_period_end,failure_count,canceled_at,created_at",
      )
      .order("created_at", { ascending: false })
      .limit(1000),
    db()
      .from<SaasPlanRow>("saas_plans")
      .select("id,name,slug,monthly_price_cents,annual_price_cents,is_active"),
    db()
      .from<AppointmentRow>("agendamentos")
      .select("professional_id,starts_at,created_at,status")
      .order("starts_at", { ascending: false })
      .limit(5000),
    db()
      .from<WebhookEventRow>("webhook_events")
      .select("id,type,status,attempts,last_error,created_at,processed_at")
      .neq("status", "processed")
      .order("created_at", { ascending: false })
      .limit(50),
    ownerEmails(),
  ]);
  for (const r of [pros, stripes, subs, plans, appts, webhooks]) {
    if (r.error) throw new PlatformAdminError(500, "Não foi possível carregar os dados.");
  }
  return {
    pros: pros.data ?? [],
    stripes: stripes.data ?? [],
    subs: subs.data ?? [],
    plans: plans.data ?? [],
    appts: appts.data ?? [],
    webhooks: webhooks.data ?? [],
    emails,
  };
}

function summarize(data: Awaited<ReturnType<typeof loadAll>>, revealContacts = false) {
  const now = new Date();
  // Mês civil brasileiro: no Worker (UTC) getFullYear/getMonth viram o
  // mês 3h antes da meia-noite de Brasília e o "mês atual" do admin
  // contava agendamentos do mês seguinte na virada.
  const [monthYear, month] = zonedDateKey(now, "America/Sao_Paulo").split("-").map(Number);
  const monthStart = zonedMonthBounds(monthYear, month, "America/Sao_Paulo").start.getTime();
  const thirtyDaysAgo = now.getTime() - 30 * 24 * 60 * 60 * 1000;
  const in7Days = now.getTime() + 7 * 24 * 60 * 60 * 1000;

  const planById = new Map(data.plans.map((p) => [p.id, p] as const));
  const stripeByPro = new Map(data.stripes.map((s) => [s.professional_id, s] as const));
  const subByPro = new Map<string, SaasSubscriptionRow>();
  for (const s of data.subs)
    if (!subByPro.has(s.professional_id)) subByPro.set(s.professional_id, s);

  const apptStats = new Map<string, { month: number; last: string | null; active30: boolean }>();
  for (const a of data.appts) {
    const st = apptStats.get(a.professional_id) ?? {
      month: 0,
      last: null,
      active30: false,
    };
    const starts = new Date(a.starts_at).getTime();
    if (starts >= monthStart) st.month += 1;
    if (!st.last || starts > new Date(st.last).getTime()) st.last = a.starts_at;
    if (starts >= thirtyDaysAgo) st.active30 = true;
    apptStats.set(a.professional_id, st);
  }

  const establishments = data.pros.map((p) => {
    const sub = subByPro.get(p.id);
    const plan = sub ? planById.get(sub.saas_plan_id) : null;
    const stripe = stripeByPro.get(p.id);
    const stats = apptStats.get(p.id) ?? {
      month: 0,
      last: null,
      active30: false,
    };
    return {
      id: p.id,
      businessName: p.business_name,
      slug: p.slug,
      ownerName: p.owner_name,
      ownerEmail: revealContacts
        ? (data.emails.get(p.user_id) ?? p.email)
        : maskEmail(data.emails.get(p.user_id) ?? p.email),
      phone: revealContacts ? p.phone : maskPhone(p.phone),
      city: p.city,
      category: p.category,
      createdAt: p.created_at,
      saasPlanName: plan?.name ?? null,
      saasStatus: sub?.status ?? null,
      trialEndsAt: sub?.trial_ends_at ?? null,
      currentPeriodEnd: sub?.current_period_end ?? null,
      failureCount: sub?.failure_count ?? 0,
      stripeStatus: stripe?.account_status ?? null,
      stripeChargesEnabled: stripe?.charges_enabled ?? false,
      stripePayoutsEnabled: stripe?.payouts_enabled ?? false,
      stripeAccountId: stripe?.stripe_account_id ?? null,
      appointmentsMonth: stats.month,
      lastAppointmentAt: stats.last,
      active30: stats.active30,
    };
  });

  const byStatus: Record<string, number> = {};
  let mrrCents = 0;
  for (const e of establishments) {
    const key = e.saasStatus ?? "sem_plano";
    byStatus[key] = (byStatus[key] ?? 0) + 1;
  }
  for (const s of data.subs) {
    if (s.status === "active") {
      // MRR: só pagante ativo; trial/atraso fora
      mrrCents += planById.get(s.saas_plan_id)?.monthly_price_cents ?? 0;
    }
  }

  const alerts = {
    stripeRestricted: establishments.filter(
      (e) => e.stripeStatus === "restricted" || e.stripeStatus === "disabled",
    ).length,
    webhookFailures: data.webhooks.length,
    trialsEnding7d: establishments.filter(
      (e) =>
        e.saasStatus === "trialing" &&
        e.trialEndsAt &&
        new Date(e.trialEndsAt).getTime() <= in7Days,
    ).length,
    pastDue: byStatus["past_due"] ?? 0,
  };

  return {
    overview: {
      totalEstablishments: establishments.length,
      newThisMonth: establishments.filter((e) => new Date(e.createdAt).getTime() >= monthStart)
        .length,
      active30: establishments.filter((e) => e.active30).length,
      subscriptionsByStatus: byStatus,
      mrrCents,
      alerts,
    },
    establishments,
    webhookFailures: data.webhooks.map((w) => ({
      id: w.id,
      type: w.type,
      status: w.status,
      attempts: w.attempts,
      lastError: sanitizeErrorText(w.last_error),
      createdAt: w.created_at,
    })),
  };
}

const LIST_LIMIT = 200;

async function proNames(): Promise<Map<string, { name: string; slug: string }>> {
  const { data } = await db()
    .from<Pick<ProfessionalRow, "id" | "business_name" | "slug">>("profissionais")
    .select("id,business_name,slug")
    .limit(1000);
  return new Map((data ?? []).map((p) => [p.id, { name: p.business_name, slug: p.slug }] as const));
}

async function handleUsers() {
  const [{ data: authData, error: authError }, pros, admins, security] = await Promise.all([
    supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: LIST_LIMIT }),
    db()
      .from<Pick<ProfessionalRow, "id" | "business_name" | "slug" | "user_id">>("profissionais")
      .select("id,business_name,slug,user_id")
      .limit(1000),
    db()
      .from<Pick<PlatformAdminRow, "user_id" | "email">>("platform_admins")
      .select("user_id,email")
      .limit(100),
    db().from<UserSecurityRow>("user_security").select("user_id,role").limit(1000),
  ]);
  if (authError) throw new PlatformAdminError(500, "Não foi possível carregar os usuários.");
  const proByUser = new Map((pros.data ?? []).map((p) => [p.user_id, p] as const));
  const adminIds = new Set((admins.data ?? []).map((a) => a.user_id));
  const roleByUser = new Map((security.data ?? []).map((s) => [s.user_id, s.role] as const));
  const users = authData.users.map((u) => {
    const pro = proByUser.get(u.id);
    // Admin só pela tabela platform_admins (sem fallback por e-mail).
    const isAdmin = adminIds.has(u.id);
    return {
      id: u.id,
      // Lista mascarada; e-mail completo só no detalhe do estabelecimento.
      email: maskEmail(u.email),
      createdAt: u.created_at,
      lastSignInAt: u.last_sign_in_at ?? null,
      emailConfirmed: !!u.email_confirmed_at,
      role: roleByUser.get(u.id) ?? null,
      isPlatformAdmin: isAdmin,
      businessName: pro?.business_name ?? null,
      businessSlug: pro?.slug ?? null,
      link: pro
        ? isAdmin
          ? "Admin da plataforma · dono de estabelecimento"
          : "Dono de estabelecimento"
        : isAdmin
          ? "Admin da plataforma"
          : "Sem vínculo",
    };
  });
  return jsonResponse({ ok: true, users });
}

async function handleSubscriptions() {
  const [subs, plans, pros] = await Promise.all([
    db()
      .from<SaasSubscriptionRow>("saas_subscriptions")
      .select(
        "id,professional_id,saas_plan_id,status,current_period_start,current_period_end,trial_ends_at,failure_count,canceled_at,created_at",
      )
      .order("created_at", { ascending: false })
      .limit(LIST_LIMIT),
    db()
      .from<Pick<SaasPlanRow, "id" | "name" | "monthly_price_cents">>("saas_plans")
      .select("id,name,monthly_price_cents"),
    proNames(),
  ]);
  if (subs.error) throw new PlatformAdminError(500, "Não foi possível carregar as assinaturas.");
  const planById = new Map((plans.data ?? []).map((p) => [p.id, p] as const));
  return jsonResponse({
    ok: true,
    subscriptions: (subs.data ?? []).map((s) => ({
      id: s.id,
      businessName: pros.get(s.professional_id)?.name ?? "Estabelecimento removido",
      businessSlug: pros.get(s.professional_id)?.slug ?? null,
      planName: planById.get(s.saas_plan_id)?.name ?? "Plano removido",
      monthlyPriceCents: planById.get(s.saas_plan_id)?.monthly_price_cents ?? null,
      status: s.status,
      currentPeriodStart: s.current_period_start,
      currentPeriodEnd: s.current_period_end,
      trialEndsAt: s.trial_ends_at,
      failureCount: s.failure_count,
      canceledAt: s.canceled_at,
      createdAt: s.created_at,
    })),
  });
}

async function handlePayments() {
  const [payments, subs, pros] = await Promise.all([
    db()
      .from<SaasPaymentRow>("saas_payments")
      .select("id,subscription_id,status,amount_cents,billing_type,due_date,paid_at,created_at")
      .order("created_at", { ascending: false })
      .limit(LIST_LIMIT),
    db()
      .from<Pick<SaasSubscriptionRow, "id" | "professional_id">>("saas_subscriptions")
      .select("id,professional_id")
      .limit(1000),
    proNames(),
  ]);
  if (payments.error) throw new PlatformAdminError(500, "Não foi possível carregar os pagamentos.");
  const proBySub = new Map((subs.data ?? []).map((s) => [s.id, s.professional_id] as const));
  const rows = (payments.data ?? []).map((p) => {
    const proId = proBySub.get(p.subscription_id);
    const pro = proId ? pros.get(proId) : undefined;
    return {
      id: p.id,
      businessName: pro?.name ?? "Estabelecimento removido",
      businessSlug: pro?.slug ?? null,
      status: p.status,
      amountCents: p.amount_cents,
      billingType: p.billing_type,
      // Sem invoice_url: o link hospedado da fatura Stripe é bearer
      // token (quem tem, vê/paga). Fatura se abre no painel Stripe.
      dueDate: p.due_date,
      paidAt: p.paid_at,
      createdAt: p.created_at,
    };
  });
  const totals = {
    receivedCents: rows
      .filter((r) => r.status === "received" || r.status === "confirmed")
      .reduce((sum, r) => sum + r.amountCents, 0),
    pendingCents: rows
      .filter((r) => r.status === "pending")
      .reduce((sum, r) => sum + r.amountCents, 0),
    overdueCents: rows
      .filter((r) => r.status === "overdue")
      .reduce((sum, r) => sum + r.amountCents, 0),
  };
  return jsonResponse({ ok: true, payments: rows, totals });
}

async function handlePlans() {
  const [plans, subs] = await Promise.all([
    db()
      .from<SaasPlanRow>("saas_plans")
      .select(
        "id,name,slug,description,monthly_price_cents,annual_price_cents,trial_days,is_active,created_at",
      )
      .order("monthly_price_cents", { ascending: true })
      .limit(LIST_LIMIT),
    db()
      .from<Pick<SaasSubscriptionRow, "saas_plan_id" | "status">>("saas_subscriptions")
      .select("saas_plan_id,status")
      .limit(1000),
  ]);
  if (plans.error) throw new PlatformAdminError(500, "Não foi possível carregar os planos.");
  const counts = new Map<string, number>();
  for (const s of subs.data ?? []) {
    if (s.status === "active" || s.status === "trialing" || s.status === "past_due") {
      counts.set(s.saas_plan_id, (counts.get(s.saas_plan_id) ?? 0) + 1);
    }
  }
  return jsonResponse({
    ok: true,
    plans: (plans.data ?? []).map((p) => ({
      id: p.id,
      name: p.name,
      slug: p.slug,
      description: p.description,
      monthlyPriceCents: p.monthly_price_cents,
      annualPriceCents: p.annual_price_cents,
      trialDays: p.trial_days,
      isActive: p.is_active,
      subscribers: counts.get(p.id) ?? 0,
      createdAt: p.created_at,
    })),
  });
}

async function handleHealth() {
  const [stripes, webhooks, pros] = await Promise.all([
    db()
      .from<StripeAccountRow>("stripe_accounts")
      .select(
        "professional_id,stripe_account_id,account_status,charges_enabled,payouts_enabled,details_submitted,requirements,connected_at,updated_at",
      )
      .order("updated_at", { ascending: false })
      .limit(LIST_LIMIT),
    db()
      .from<WebhookEventRow>("webhook_events")
      .select("id,provider,type,status,attempts,last_error,created_at")
      .neq("status", "processed")
      .order("created_at", { ascending: false })
      .limit(50),
    proNames(),
  ]);
  if (stripes.error || webhooks.error)
    throw new PlatformAdminError(500, "Não foi possível carregar a saúde da plataforma.");
  return jsonResponse({
    ok: true,
    stripeAccounts: (stripes.data ?? []).map((s) => {
      const pending = sanitizeRequirements(s.requirements).currently_due.slice(0, 10);
      const pro = pros.get(s.professional_id);
      return {
        businessName: pro?.name ?? "Estabelecimento removido",
        businessSlug: pro?.slug ?? null,
        accountId: s.stripe_account_id,
        status: s.account_status,
        chargesEnabled: s.charges_enabled,
        payoutsEnabled: s.payouts_enabled,
        detailsSubmitted: s.details_submitted,
        pendingRequirements: pending,
        connectedAt: s.connected_at,
        updatedAt: s.updated_at,
      };
    }),
    webhookFailures: (webhooks.data ?? []).map((w) => ({
      id: w.id,
      provider: w.provider,
      type: w.type,
      status: w.status,
      attempts: w.attempts,
      lastError: sanitizeErrorText(w.last_error),
      createdAt: w.created_at,
    })),
  });
}

async function handleAudit() {
  const [logs, admins, pros] = await Promise.all([
    db()
      .from<AuditLogRow>("platform_audit_log")
      .select("id,admin_user_id,action,professional_id,details,created_at")
      .order("created_at", { ascending: false })
      .limit(LIST_LIMIT),
    db()
      .from<Pick<PlatformAdminRow, "user_id" | "email">>("platform_admins")
      .select("user_id,email")
      .limit(100),
    proNames(),
  ]);
  if (logs.error) throw new PlatformAdminError(500, "Não foi possível carregar a auditoria.");
  const emailById = new Map((admins.data ?? []).map((a) => [a.user_id, a.email] as const));
  return jsonResponse({
    ok: true,
    entries: (logs.data ?? []).map((l) => ({
      id: l.id,
      adminEmail: emailById.get(l.admin_user_id) ?? null,
      action: l.action,
      businessName: l.professional_id ? (pros.get(l.professional_id)?.name ?? null) : null,
      details: sanitizeAuditDetails(l.details),
      createdAt: l.created_at,
    })),
  });
}

async function handleAdmins() {
  const { data, error } = await db()
    .from<PlatformAdminRow>("platform_admins")
    .select("user_id,email,created_at,created_by")
    .order("created_at", { ascending: true })
    .limit(100);
  if (error) throw new PlatformAdminError(500, "Não foi possível carregar os admins.");
  return jsonResponse({
    ok: true,
    admins: (data ?? []).map((a) => ({
      email: a.email,
      createdAt: a.created_at,
      createdBy: a.created_by,
    })),
  });
}

/** Abas auditáveis: caminho -> nome gravado em `read:<aba>`. */
const AUDITED_TABS: Record<string, string> = {
  "/api/platform-admin/overview": "overview",
  "/api/platform-admin/detail": "detail",
  "/api/platform-admin/users": "users",
  "/api/platform-admin/subscriptions": "subscriptions",
  "/api/platform-admin/payments": "payments",
  "/api/platform-admin/plans": "plans",
  "/api/platform-admin/health": "health",
  "/api/platform-admin/audit": "audit",
  "/api/platform-admin/admins": "admins",
};

/** Teto de espera pela gravação da auditoria antes de responder. */
const AUDIT_WAIT_MS = 300;

/**
 * Grava a leitura em `platform_audit_log` sem atrasar a resposta de
 * forma relevante e sem quebrar a leitura se a gravação falhar:
 * dispara o insert, espera no máximo AUDIT_WAIT_MS e só loga o erro.
 * (O handler não recebe o `ctx` do Worker, então não há waitUntil;
 * o insert já despachado normalmente conclui mesmo após o teto.)
 */
async function auditRead(
  request: Request,
  adminUserId: string,
  tab: string,
  professionalId: string | null,
): Promise<void> {
  const insert = (async () => {
    const { error } = await db()
      .from<AuditLogRow>("platform_audit_log")
      .insert({
        admin_user_id: adminUserId,
        action: `read:${tab}`,
        professional_id: isUuid(professionalId) ? professionalId : null,
        details: { ip: clientIpFromHeaders(request.headers), tab },
      });
    if (error) throw error;
  })().catch((error: unknown) => {
    console.error(
      "[platform-admin] falha ao gravar auditoria de leitura",
      tab,
      error instanceof Error ? error.message : error,
    );
  });
  await Promise.race([insert, new Promise<void>((resolve) => setTimeout(resolve, AUDIT_WAIT_MS))]);
}

export async function handlePlatformAdmin(request: Request, pathname: string): Promise<Response> {
  if (request.method !== "GET") return jsonResponse({ error: "method_not_allowed" }, 405);
  const user = await requirePlatformAdmin(request);

  if (pathname === "/api/platform-admin/me") {
    return jsonResponse({
      ok: true,
      isPlatformAdmin: true,
      email: user.email ?? null,
    });
  }

  const tab = AUDITED_TABS[pathname];
  if (!tab) return jsonResponse({ error: "not_found" }, 404);

  const detailId =
    pathname === "/api/platform-admin/detail"
      ? (new URL(request.url).searchParams.get("id") ?? "")
      : null;
  // Auditoria em paralelo com a leitura; aguardada (com teto) no fim.
  const audit = auditRead(request, user.id, tab, detailId);

  let response: Response;
  if (pathname === "/api/platform-admin/users") response = await handleUsers();
  else if (pathname === "/api/platform-admin/subscriptions") response = await handleSubscriptions();
  else if (pathname === "/api/platform-admin/payments") response = await handlePayments();
  else if (pathname === "/api/platform-admin/plans") response = await handlePlans();
  else if (pathname === "/api/platform-admin/health") response = await handleHealth();
  else if (pathname === "/api/platform-admin/audit") response = await handleAudit();
  else if (pathname === "/api/platform-admin/admins") response = await handleAdmins();
  else {
    const data = await loadAll();

    if (pathname === "/api/platform-admin/overview") {
      response = jsonResponse({ ok: true, ...summarize(data) });
    } else {
      // detail: único lugar que revela e-mail/telefone completos.
      const summary = summarize(data, true);
      const establishment = summary.establishments.find((e) => e.id === detailId);
      if (!establishment) {
        await audit;
        throw new PlatformAdminError(404, "Estabelecimento não encontrado.");
      }
      const id = establishment.id;

      const [services, employees, clients, appointments] = await Promise.all([
        db()
          .from<{ id: string }>("servicos")
          .select("id", { count: "exact", head: true })
          .eq("professional_id", id),
        db()
          .from<{ id: string }>("funcionarios")
          .select("id", { count: "exact", head: true })
          .eq("professional_id", id),
        db()
          .from<{ id: string }>("clientes")
          .select("id", { count: "exact", head: true })
          .eq("professional_id", id),
        db()
          .from<{ id: string }>("agendamentos")
          .select("id", { count: "exact", head: true })
          .eq("professional_id", id),
      ]);
      const stripe = data.stripes.find((s) => s.professional_id === id);
      response = jsonResponse({
        ok: true,
        establishment,
        counters: {
          services: services.count ?? 0,
          employees: employees.count ?? 0,
          clients: clients.count ?? 0,
          appointments: appointments.count ?? 0,
        },
        stripe: stripe
          ? {
              accountId: stripe.stripe_account_id,
              status: stripe.account_status,
              chargesEnabled: stripe.charges_enabled,
              payoutsEnabled: stripe.payouts_enabled,
              detailsSubmitted: stripe.details_submitted,
              connectedAt: stripe.connected_at,
              requirements: sanitizeRequirements(stripe.requirements),
              lastError: sanitizeErrorText(stripe.last_error),
            }
          : null,
        webhookFailures: summary.webhookFailures.slice(0, 10),
      });
    }
  }

  await audit;
  return response;
}
