/**
 * Web Push no Worker — somente servidor (service_role + VAPID privada).
 *
 * Envio pelo protocolo Web Push (RFC 8291 aes128gcm + RFC 8292 VAPID)
 * com WebCrypto nativo: sem dependência nova. Secrets esperados:
 *   VAPID_PRIVATE_KEY  — escalar P-256 em base64url (par da chave pública
 *                        em src/lib/push.ts). Sem ele, push fica desligado
 *                        (config responde enabled=false; nada quebra).
 *   PUSH_CRON_SECRET   — protege POST /api/push/reminders/run.
 *
 * Lembrete ~1h antes: o Worker do Lovable não tem cron garantido, então
 * (1) endpoint protegido para cron externo (cron-job.org, pg_cron etc.)
 * chamar a cada 10 min — caminho pontual; e (2) disparo oportunista
 * best-effort (throttle em memória) em visitas à página pública.
 *
 * Schema ausente (migração não aplicada) nunca quebra agendamento: a
 * oferta some da UI e o subscribe responde 503 amigável.
 */

import {
  base64UrlToBytes,
  bytesToBase64Url,
  confirmationPayload,
  encryptPushPayload,
  isAllowedPushEndpoint,
  ownerDepositPayload,
  parsePushSubscription,
  pushGate,
  reminderPayload,
  REMINDER_WINDOW_MAX_MINUTES,
  REMINDER_WINDOW_MIN_MINUTES,
  VAPID_PUBLIC_KEY,
  type PushGate,
  type PushPayload,
  type PushSubscriptionInput,
} from "./push.ts";
import { supabaseAdmin } from "../integrations/supabase/client.server";

export class PushError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function env(name: string): string | undefined {
  return typeof process === "undefined" ? undefined : process.env[name];
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

// ---------------------------------------------------------------------------
// REST service_role (mesmo padrão de public-booking.server.ts)
// ---------------------------------------------------------------------------

async function restRaw(
  table: string,
  params: Record<string, string> = {},
  init: { method?: string; body?: unknown; prefer?: string } = {},
): Promise<{ ok: boolean; status: number; text: string }> {
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  const base = env("SUPABASE_URL");
  if (!key || !base) throw new PushError(503, "Notificações indisponíveis no momento.");
  const url = new URL(`${base.replace(/\/$/, "")}/rest/v1/${table}`);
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
  return { ok: response.ok, status: response.status, text: await response.text().catch(() => "") };
}

async function restList<T>(table: string, params: Record<string, string> = {}): Promise<T[]> {
  const { ok, status, text } = await restRaw(table, params);
  if (!ok) throw new Error(`Supabase REST ${table} falhou (${status}).`);
  const rows = text ? (JSON.parse(text) as unknown) : [];
  return Array.isArray(rows) ? (rows as T[]) : [];
}

async function restOne<T>(table: string, params: Record<string, string> = {}): Promise<T | null> {
  const rows = await restList<T>(table, { ...params, limit: "1" });
  return rows[0] ?? null;
}

// ---------------------------------------------------------------------------
// Gate por estabelecimento
// ---------------------------------------------------------------------------

type ProRow = {
  id: string;
  slug: string;
  business_name: string;
  timezone: string | null;
  push_reminders_enabled?: boolean | null;
};

async function fetchProBySlug(slug: string): Promise<ProRow | null> {
  // push_reminders_enabled/timezone podem não existir ainda (migração
  // pendente): tenta completo e cai para o básico sem quebrar.
  return restOne<ProRow>("profissionais", {
    select: "id,slug,business_name,timezone,push_reminders_enabled",
    slug: `eq.${slug}`,
  }).catch(() =>
    restOne<ProRow>("profissionais", {
      select: "id,slug,business_name",
      slug: `eq.${slug}`,
    }).then((row) => (row ? { ...row, timezone: null } : null)),
  );
}

async function fetchProById(id: string): Promise<ProRow | null> {
  return restOne<ProRow>("profissionais", {
    select: "id,slug,business_name,timezone,push_reminders_enabled",
    id: `eq.${id}`,
  }).catch(() =>
    restOne<ProRow>("profissionais", {
      select: "id,slug,business_name",
      id: `eq.${id}`,
    }).then((row) => (row ? { ...row, timezone: null } : null)),
  );
}

async function fetchProByUserId(userId: string): Promise<ProRow | null> {
  return restOne<ProRow>("profissionais", {
    select: "id,slug,business_name,timezone,push_reminders_enabled",
    user_id: `eq.${userId}`,
  }).catch(() =>
    restOne<ProRow>("profissionais", {
      select: "id,slug,business_name",
      user_id: `eq.${userId}`,
    }).then((row) => (row ? { ...row, timezone: null } : null)),
  );
}

/**
 * Dono autenticado a partir do JWT do painel (mesma barreira dos outros
 * endpoints do dono). Sem token válido, nenhum vínculo de aparelho é
 * criado/apagado em nome de estabelecimento nenhum.
 */
async function authenticatedOwnerPro(request: Request): Promise<ProRow> {
  const authorization = request.headers.get("authorization") ?? "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!token) throw new PushError(401, "Entre na sua conta para continuar.");
  const { data, error } = await supabaseAdmin.auth.getUser(token);
  const user = data.user;
  if (error || !user || !UUID_RE.test(user.id)) {
    throw new PushError(401, "Sessão inválida. Entre novamente.");
  }
  const pro = await fetchProByUserId(user.id);
  if (!pro) throw new PushError(403, "Perfil do estabelecimento não encontrado.");
  return pro;
}

async function gateForPro(pro: ProRow): Promise<PushGate> {
  const sub = await restOne<{
    saas_plan_id: string;
    status: string;
    trial_ends_at: string | null;
    current_period_end: string | null;
    past_due_since: string | null;
    cancel_at: string | null;
  }>("saas_subscriptions", {
    select: "saas_plan_id,status,trial_ends_at,current_period_end,past_due_since,cancel_at",
    professional_id: `eq.${pro.id}`,
  }).catch(() => null);
  let planSlug: string | null = null;
  if (sub?.saas_plan_id) {
    const plan = await restOne<{ slug: string }>("saas_plans", {
      select: "slug",
      id: `eq.${sub.saas_plan_id}`,
    }).catch(() => null);
    planSlug = plan?.slug ?? null;
  }
  return pushGate({
    planSlug,
    subscription: sub,
    ownerEnabled: pro.push_reminders_enabled ?? null,
  });
}

function pushConfigured(): boolean {
  return Boolean(env("VAPID_PRIVATE_KEY"));
}

// ---------------------------------------------------------------------------
// Protocolo Web Push (RFC 8291 + 8292) com WebCrypto
// ---------------------------------------------------------------------------

async function vapidAuthorization(endpoint: string): Promise<string> {
  const privateKeyB64 = env("VAPID_PRIVATE_KEY");
  if (!privateKeyB64) throw new PushError(503, "Notificações indisponíveis no momento.");
  const publicBytes = base64UrlToBytes(VAPID_PUBLIC_KEY);
  const jwk: JsonWebKey = {
    kty: "EC",
    crv: "P-256",
    d: privateKeyB64,
    x: bytesToBase64Url(publicBytes.slice(1, 33)),
    y: bytesToBase64Url(publicBytes.slice(33, 65)),
  };
  const signingKey = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const encoder = new TextEncoder();
  const header = bytesToBase64Url(encoder.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = bytesToBase64Url(
    encoder.encode(
      JSON.stringify({
        aud: new URL(endpoint).origin,
        exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60,
        sub: env("VAPID_SUBJECT") || env("APP_SITE_URL") || "https://zodyn.lovable.app",
      }),
    ),
  );
  const unsigned = `${header}.${claims}`;
  const signature = new Uint8Array(
    await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      signingKey,
      encoder.encode(unsigned) as BufferSource,
    ),
  );
  return `vapid t=${unsigned}.${bytesToBase64Url(signature)}, k=${VAPID_PUBLIC_KEY}`;
}

export type SendPushResult = { ok: boolean; status: number; gone: boolean };

export async function sendPush(
  subscription: PushSubscriptionInput,
  payload: PushPayload,
  options: { ttlSeconds?: number; urgency?: "normal" | "high" } = {},
): Promise<SendPushResult> {
  // Defesa em profundidade: linha gravada antes da allowlist (ou inserida
  // por outra via) nunca vira POST do Worker para host arbitrário.
  // gone=true faz o chamador apagar a subscription inválida.
  if (!isAllowedPushEndpoint(subscription.endpoint)) {
    return { ok: false, status: 0, gone: true };
  }
  const body = await encryptPushPayload(subscription, JSON.stringify(payload));
  const response = await fetch(subscription.endpoint, {
    method: "POST",
    headers: {
      authorization: await vapidAuthorization(subscription.endpoint),
      "content-encoding": "aes128gcm",
      "content-type": "application/octet-stream",
      ttl: String(options.ttlSeconds ?? 3600),
      urgency: options.urgency ?? "normal",
    },
    body: body as BodyInit,
  });
  return {
    ok: response.ok,
    status: response.status,
    gone: response.status === 404 || response.status === 410,
  };
}

// ---------------------------------------------------------------------------
// Endpoints
// ---------------------------------------------------------------------------

/** GET /api/push/config?slug= — a UI só oferece se enabled=true. */
export async function handlePushConfig(request: Request): Promise<Response> {
  if (request.method !== "GET") throw new PushError(405, "Método não permitido.");
  const slug = new URL(request.url).searchParams.get("slug")?.trim() ?? "";
  if (!slug || !pushConfigured()) {
    return jsonResponse({ enabled: false, vapidPublicKey: VAPID_PUBLIC_KEY });
  }
  const pro = await fetchProBySlug(slug).catch(() => null);
  if (!pro) return jsonResponse({ enabled: false, vapidPublicKey: VAPID_PUBLIC_KEY });
  const gate = await gateForPro(pro).catch(() => ({ allowed: false, reason: "inativo" as const }));
  return jsonResponse({ enabled: gate.allowed, vapidPublicKey: VAPID_PUBLIC_KEY });
}

/**
 * POST /api/push/subscribe — cliente optou após agendar. Amarra a
 * subscription ao agendamento (id + código de confirmação conferem) e
 * dispara a confirmação imediata. Essencial/desligado: servidor recusa.
 */
export async function handlePushSubscribe(request: Request): Promise<Response> {
  if (request.method !== "POST") throw new PushError(405, "Método não permitido.");
  const url = new URL(request.url);
  const origin = request.headers.get("origin");
  if (origin && origin !== url.origin) throw new PushError(403, "Origem não permitida.");
  if (!pushConfigured()) throw new PushError(503, "Notificações indisponíveis no momento.");

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) throw new PushError(400, "Requisição inválida.");
  const slug = typeof body.slug === "string" ? body.slug.trim() : "";
  const agendamentoId =
    typeof body.agendamento_id === "string" && UUID_RE.test(body.agendamento_id)
      ? body.agendamento_id
      : null;
  const accessCode = typeof body.access_code === "string" ? body.access_code : "";
  const subscription = parsePushSubscription(body.subscription);
  if (!slug || !agendamentoId || !subscription) {
    throw new PushError(400, "Não foi possível ativar as notificações.");
  }

  const pro = await fetchProBySlug(slug);
  if (!pro) throw new PushError(404, "Estabelecimento não encontrado.");
  const gate = await gateForPro(pro);
  if (!gate.allowed) {
    throw new PushError(403, "Notificações não estão disponíveis para este estabelecimento.");
  }

  const appointment = await restOne<{
    id: string;
    professional_id: string;
    access_code: string | null;
    starts_at: string;
    status: string;
    service_snapshot_name: string | null;
  }>("agendamentos", {
    select: "id,professional_id,access_code,starts_at,status,service_snapshot_name",
    id: `eq.${agendamentoId}`,
  });
  if (
    !appointment ||
    appointment.professional_id !== pro.id ||
    !accessCode ||
    appointment.access_code !== accessCode
  ) {
    throw new PushError(403, "Agendamento não encontrado para ativar as notificações.");
  }

  const upsert = await upsertPushSubscription({
    professional_id: pro.id,
    agendamento_id: appointment.id,
    endpoint: subscription.endpoint,
    p256dh: subscription.keys.p256dh,
    auth: subscription.keys.auth,
  });
  if (!upsert.ok) {
    // Migração ainda não aplicada ou erro transitório: booking já está
    // confirmado; só a notificação fica para depois.
    throw new PushError(503, "Notificações ainda não estão disponíveis. Tente mais tarde.");
  }

  let confirmationSent = false;
  try {
    const result = await sendPush(
      subscription,
      confirmationPayload({
        businessName: pro.business_name,
        slug: pro.slug,
        serviceName: appointment.service_snapshot_name,
        startsAt: new Date(appointment.starts_at),
        timeZone: pro.timezone,
        agendamentoId: appointment.id,
      }),
      { ttlSeconds: 24 * 3600 },
    );
    confirmationSent = result.ok;
    if (result.gone) await deleteSubscription(subscription.endpoint);
  } catch {
    // Confirmação é best-effort; o lembrete continua valendo.
  }
  return jsonResponse({ ok: true, confirmationSent });
}

/**
 * Upsert da subscription sem roubar a linha de outro papel: o mesmo
 * aparelho (endpoint) pode ser dono de um estabelecimento E cliente
 * com agendamento (neste ou em outro). A chave é
 * (endpoint, professional_id, agendamento_id) — índice único
 * NULLS NOT DISTINCT da migração 20261228010000. Antes dela, o único
 * índice é (endpoint): o fallback mantém o comportamento antigo até
 * a migração ser aplicada, em vez de quebrar o subscribe.
 */
async function upsertPushSubscription(row: {
  professional_id: string;
  agendamento_id: string | null;
  endpoint: string;
  p256dh: string;
  auth: string;
}): Promise<{ ok: boolean; status: number; text: string }> {
  const body = { ...row, reminder_sent_at: null, updated_at: new Date().toISOString() };
  const scoped = await restRaw(
    "push_subscriptions",
    { on_conflict: "endpoint,professional_id,agendamento_id" },
    { method: "POST", prefer: "resolution=merge-duplicates,return=minimal", body },
  );
  if (scoped.ok) return scoped;
  return restRaw(
    "push_subscriptions",
    { on_conflict: "endpoint" },
    { method: "POST", prefer: "resolution=merge-duplicates,return=minimal", body },
  );
}

async function deleteSubscription(endpoint: string): Promise<void> {
  await restRaw(
    "push_subscriptions",
    { endpoint: `eq.${endpoint}` },
    { method: "DELETE", prefer: "return=minimal" },
  ).catch(() => undefined);
}

// ---------------------------------------------------------------------------
// Push do dono (sinal / total antecipado confirmado)
// ---------------------------------------------------------------------------
//
// Sem tabela nova: a subscription do aparelho do dono mora na mesma
// push_subscriptions, com agendamento_id NULL — cliente sempre tem
// agendamento_id, então os lembretes nunca alcançam a linha do dono e o
// aviso de pagamento nunca alcança cliente. A chave única é
// (endpoint, professional_id, agendamento_id): o mesmo aparelho pode
// ser dono e cliente sem um subscribe apagar o outro. Mesmo gate do
// lembrete (Profissional/trial, interruptor do dono): nenhuma regra
// de plano nova.

/**
 * POST /api/push/owner-subscribe — dono logado ativa neste aparelho o
 * aviso de sinal/total antecipado pago. DELETE no mesmo caminho desativa
 * (apaga só a linha do dono deste estabelecimento, nunca a de cliente).
 */
export async function handleOwnerPushSubscribe(request: Request): Promise<Response> {
  if (request.method !== "POST" && request.method !== "DELETE") {
    throw new PushError(405, "Método não permitido.");
  }
  const url = new URL(request.url);
  const origin = request.headers.get("origin");
  if (origin && origin !== url.origin) throw new PushError(403, "Origem não permitida.");
  if (!pushConfigured()) throw new PushError(503, "Notificações indisponíveis no momento.");

  const pro = await authenticatedOwnerPro(request);
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) throw new PushError(400, "Requisição inválida.");

  if (request.method === "DELETE") {
    const endpoint = typeof body.endpoint === "string" ? body.endpoint : "";
    if (!endpoint) throw new PushError(400, "Aparelho inválido.");
    await restRaw(
      "push_subscriptions",
      {
        endpoint: `eq.${endpoint}`,
        professional_id: `eq.${pro.id}`,
        agendamento_id: "is.null",
      },
      { method: "DELETE", prefer: "return=minimal" },
    ).catch(() => undefined);
    return jsonResponse({ ok: true, enabled: false });
  }

  const gate = await gateForPro(pro);
  if (!gate.allowed) {
    throw new PushError(
      403,
      "Aviso de pagamento por notificação é do plano Profissional (liberado no período grátis). O comprovante continua em Dinheiro.",
    );
  }
  const subscription = parsePushSubscription(body.subscription);
  if (!subscription) throw new PushError(400, "Não foi possível ativar as notificações.");

  const upsert = await upsertPushSubscription({
    professional_id: pro.id,
    agendamento_id: null,
    endpoint: subscription.endpoint,
    p256dh: subscription.keys.p256dh,
    auth: subscription.keys.auth,
  });
  if (!upsert.ok) {
    throw new PushError(503, "Notificações ainda não estão disponíveis. Tente mais tarde.");
  }
  return jsonResponse({ ok: true, enabled: true });
}

export type OwnerDepositPushResult = { sent: number; cleaned: number; skipped: boolean };

/**
 * Avisa os aparelhos do dono que um sinal/total antecipado foi confirmado.
 * Best-effort: quem chama (webhook) nunca falha por causa do push — o
 * comprovante no painel é o registro; isto é só o toque na hora.
 */
export async function notifyOwnerDepositPaid(input: {
  professionalId: string;
  transactionId: string;
  amountCents: number;
  paidFull: boolean;
  clientName: string | null;
  serviceName: string | null;
  startsAt: string | null;
}): Promise<OwnerDepositPushResult> {
  const result: OwnerDepositPushResult = { sent: 0, cleaned: 0, skipped: false };
  if (!pushConfigured()) return { ...result, skipped: true };
  const pro = await fetchProById(input.professionalId).catch(() => null);
  if (!pro) return { ...result, skipped: true };
  const gate = await gateForPro(pro).catch(() => ({ allowed: false, reason: "inativo" as const }));
  if (!gate.allowed) return { ...result, skipped: true };

  const subscriptions = await restList<{
    endpoint: string;
    p256dh: string;
    auth: string;
  }>("push_subscriptions", {
    select: "endpoint,p256dh,auth",
    professional_id: `eq.${pro.id}`,
    agendamento_id: "is.null",
    limit: "20",
  }).catch(() => []);
  if (subscriptions.length === 0) return { ...result, skipped: true };

  const payload = ownerDepositPayload({
    transactionId: input.transactionId,
    amountCents: input.amountCents,
    paidFull: input.paidFull,
    clientName: input.clientName,
    serviceName: input.serviceName,
    startsAt: input.startsAt ? new Date(input.startsAt) : null,
    timeZone: pro.timezone,
  });
  for (const row of subscriptions) {
    try {
      const sent = await sendPush(
        { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
        payload,
        { ttlSeconds: 24 * 3600, urgency: "high" },
      );
      if (sent.ok) {
        result.sent++;
      } else if (sent.gone) {
        await deleteSubscription(row.endpoint);
        result.cleaned++;
      }
    } catch {
      // Um aparelho falhando não segura os outros nem o webhook.
    }
  }
  return result;
}

// ---------------------------------------------------------------------------
// Lembretes (~1h antes)
// ---------------------------------------------------------------------------

type ReminderSubscriptionRow = {
  id: string;
  professional_id: string;
  agendamento_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
};

export type ReminderRunResult = { checked: number; sent: number; cleaned: number; skipped: number };

export async function runReminders(now: Date = new Date()): Promise<ReminderRunResult> {
  const result: ReminderRunResult = { checked: 0, sent: 0, cleaned: 0, skipped: 0 };
  if (!pushConfigured()) return result;

  const from = new Date(now.getTime() + REMINDER_WINDOW_MIN_MINUTES * 60_000).toISOString();
  const to = new Date(now.getTime() + REMINDER_WINDOW_MAX_MINUTES * 60_000).toISOString();
  const appointments = await restList<{
    id: string;
    professional_id: string;
    starts_at: string;
    service_snapshot_name: string | null;
  }>("agendamentos", {
    select: "id,professional_id,starts_at,service_snapshot_name",
    status: "eq.confirmed",
    starts_at: `gte.${from}`,
    // PostgREST: segundo filtro na mesma coluna via and=
    and: `(starts_at.lte.${to})`,
    limit: "200",
  }).catch(() => []);
  if (appointments.length === 0) return result;

  const subscriptions = await restList<ReminderSubscriptionRow>("push_subscriptions", {
    select: "id,professional_id,agendamento_id,endpoint,p256dh,auth",
    agendamento_id: `in.(${appointments.map((a) => a.id).join(",")})`,
    reminder_sent_at: "is.null",
    limit: "200",
  }).catch(() => []);
  result.checked = subscriptions.length;

  const appointmentById = new Map(appointments.map((a) => [a.id, a]));
  const proCache = new Map<string, { pro: ProRow; gate: PushGate } | null>();

  for (const row of subscriptions) {
    const appointment = appointmentById.get(row.agendamento_id);
    if (!appointment) continue;
    if (!proCache.has(row.professional_id)) {
      const pro = await fetchProById(row.professional_id).catch(() => null);
      proCache.set(
        row.professional_id,
        pro
          ? {
              pro,
              gate: await gateForPro(pro).catch(() => ({
                allowed: false,
                reason: "inativo" as const,
              })),
            }
          : null,
      );
    }
    const cached = proCache.get(row.professional_id);
    if (!cached || !cached.gate.allowed) {
      result.skipped++;
      continue;
    }

    // Claim atômico: só um runner (cron ou oportunista) envia por linha.
    const claim = await restRaw(
      "push_subscriptions",
      { id: `eq.${row.id}`, reminder_sent_at: "is.null" },
      {
        method: "PATCH",
        prefer: "return=representation",
        body: { reminder_sent_at: now.toISOString(), updated_at: now.toISOString() },
      },
    ).catch(() => null);
    const claimed =
      claim?.ok && claim.text ? (JSON.parse(claim.text) as unknown[]).length > 0 : false;
    if (!claimed) continue;

    try {
      const sent = await sendPush(
        { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
        reminderPayload({
          businessName: cached.pro.business_name,
          slug: cached.pro.slug,
          serviceName: appointment.service_snapshot_name,
          startsAt: new Date(appointment.starts_at),
          timeZone: cached.pro.timezone,
          agendamentoId: appointment.id,
        }),
        { ttlSeconds: 3600, urgency: "high" },
      );
      if (sent.ok) {
        result.sent++;
      } else if (sent.gone) {
        await deleteSubscription(row.endpoint);
        result.cleaned++;
      } else {
        // Falha transitória: desfaz o claim para o próximo runner tentar
        // ainda dentro da janela.
        await restRaw(
          "push_subscriptions",
          { id: `eq.${row.id}` },
          { method: "PATCH", prefer: "return=minimal", body: { reminder_sent_at: null } },
        ).catch(() => undefined);
        result.skipped++;
      }
    } catch {
      await restRaw(
        "push_subscriptions",
        { id: `eq.${row.id}` },
        { method: "PATCH", prefer: "return=minimal", body: { reminder_sent_at: null } },
      ).catch(() => undefined);
      result.skipped++;
    }
  }
  return result;
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** POST /api/push/reminders/run — cron externo a cada ~10 min. */
export async function handlePushRemindersRun(request: Request): Promise<Response> {
  if (request.method !== "POST") throw new PushError(405, "Método não permitido.");
  const secret = env("PUSH_CRON_SECRET");
  if (!secret) throw new PushError(503, "Lembretes ainda não configurados.");
  const provided = request.headers.get("x-push-cron-secret") ?? "";
  if (!timingSafeEqual(provided, secret)) throw new PushError(401, "Não autorizado.");
  const result = await runReminders();
  return jsonResponse({ ok: true, ...result });
}

// Disparo oportunista: visitas à página pública tentam rodar os lembretes
// no máximo a cada 10 min por isolate. Best-effort — pontualidade de
// verdade vem do cron externo chamando /api/push/reminders/run.
let lastOpportunisticRun = 0;
const OPPORTUNISTIC_THROTTLE_MS = 10 * 60_000;

export async function maybeRunRemindersOpportunistic(): Promise<void> {
  const now = Date.now();
  if (now - lastOpportunisticRun < OPPORTUNISTIC_THROTTLE_MS) return;
  lastOpportunisticRun = now;
  await runReminders().catch(() => undefined);
}

export async function handlePushRoute(request: Request, pathname: string): Promise<Response> {
  switch (pathname) {
    case "/api/push/config":
      return handlePushConfig(request);
    case "/api/push/subscribe":
      return handlePushSubscribe(request);
    case "/api/push/owner-subscribe":
      return handleOwnerPushSubscribe(request);
    case "/api/push/reminders/run":
      return handlePushRemindersRun(request);
    default:
      return jsonResponse({ error: "not_found" }, 404);
  }
}
