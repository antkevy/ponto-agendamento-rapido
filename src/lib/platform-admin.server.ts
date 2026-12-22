import { supabaseAdmin } from "../integrations/supabase/client.server";

/**
 * Admin da plataforma (Fase 1 — somente leitura).
 *
 * Barreira real fica aqui, no servidor: JWT da sessão -> auth.getUser ->
 * confere `platform_admins` -> só então a service role lê dados de todos
 * os estabelecimentos. Esconder o menu no front não é segurança.
 *
 * Fallback temporário: enquanto a migração 20261221220000 não for aplicada
 * no Supabase remoto (banco externo, não gerenciado pelo Lovable), a
 * allowlist de e-mails abaixo — decisão do Antony em 2026-12-21, as duas
 * contas — mantém o acesso funcionando. O e-mail vem do token validado
 * pelo Supabase Auth, nunca do cliente. Ao remover a conta de teste
 * (antes de vender a terceiros), tirar daqui E de platform_admins.
 */
const PLATFORM_ADMIN_EMAILS = new Set(["teste1@gmail.com", "anthonykevy@gmail.com"]);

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

// Tabelas novas ainda não estão nos tipos gerados; acesso sem tipagem aqui,
// sempre atrás da verificação de admin.
const db = () =>
  supabaseAdmin as unknown as {
    from: (table: string) => any;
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
    .from("platform_admins")
    .select("user_id")
    .eq("user_id", user.id)
    .maybeSingle();
  if (!tableError && row) return user;

  const email = (user.email ?? "").trim().toLowerCase();
  if (PLATFORM_ADMIN_EMAILS.has(email)) return user;

  throw new PlatformAdminError(403, "Sem acesso ao admin da plataforma.");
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
      .from("profissionais")
      .select("id,business_name,slug,user_id,owner_name,email,phone,city,category,created_at")
      .order("created_at", { ascending: false })
      .limit(1000),
    db()
      .from("stripe_accounts")
      .select(
        "professional_id,stripe_account_id,account_status,charges_enabled,payouts_enabled,details_submitted,requirements,last_error,connected_at",
      )
      .limit(1000),
    db()
      .from("saas_subscriptions")
      .select(
        "professional_id,saas_plan_id,status,trial_ends_at,current_period_start,current_period_end,failure_count,canceled_at,created_at",
      )
      .order("created_at", { ascending: false })
      .limit(1000),
    db().from("saas_plans").select("id,name,slug,monthly_price_cents,annual_price_cents,is_active"),
    db()
      .from("agendamentos")
      .select("professional_id,starts_at,created_at,status")
      .order("starts_at", { ascending: false })
      .limit(5000),
    db()
      .from("webhook_events")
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
    pros: (pros.data ?? []) as ProfessionalRow[],
    stripes: stripes.data ?? [],
    subs: subs.data ?? [],
    plans: plans.data ?? [],
    appts: appts.data ?? [],
    webhooks: webhooks.data ?? [],
    emails,
  };
}

function summarize(data: Awaited<ReturnType<typeof loadAll>>) {
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const thirtyDaysAgo = now.getTime() - 30 * 24 * 60 * 60 * 1000;
  const in7Days = now.getTime() + 7 * 24 * 60 * 60 * 1000;

  const planById = new Map(data.plans.map((p: any) => [p.id, p]));
  const stripeByPro = new Map(data.stripes.map((s: any) => [s.professional_id, s]));
  const subByPro = new Map<string, any>();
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
      ownerEmail: data.emails.get(p.user_id) ?? p.email,
      phone: p.phone,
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
    if (s.status === "active" || s.status === "past_due") {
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
    webhookFailures: data.webhooks.map((w: any) => ({
      id: w.id,
      type: w.type,
      status: w.status,
      attempts: w.attempts,
      lastError: w.last_error ? String(w.last_error).slice(0, 300) : null,
      createdAt: w.created_at,
    })),
  };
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

  const data = await loadAll();
  const summary = summarize(data);

  if (pathname === "/api/platform-admin/overview") {
    return jsonResponse({ ok: true, ...summary });
  }

  if (pathname === "/api/platform-admin/detail") {
    const id = new URL(request.url).searchParams.get("id") ?? "";
    const establishment = summary.establishments.find((e) => e.id === id);
    if (!establishment) throw new PlatformAdminError(404, "Estabelecimento não encontrado.");

    const [services, employees, clients, appointments] = await Promise.all([
      db().from("servicos").select("id", { count: "exact", head: true }).eq("professional_id", id),
      db()
        .from("funcionarios")
        .select("id", { count: "exact", head: true })
        .eq("professional_id", id),
      db().from("clientes").select("id", { count: "exact", head: true }).eq("professional_id", id),
      db()
        .from("agendamentos")
        .select("id", { count: "exact", head: true })
        .eq("professional_id", id),
    ]);
    const stripe = data.stripes.find((s: any) => s.professional_id === id) as any;
    return jsonResponse({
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
            requirements: stripe.requirements ?? {},
            lastError: stripe.last_error ?? null,
          }
        : null,
      webhookFailures: summary.webhookFailures.slice(0, 10),
    });
  }

  return jsonResponse({ error: "not_found" }, 404);
}
