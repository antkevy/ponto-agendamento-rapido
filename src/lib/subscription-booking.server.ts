/**
 * Consumo de benefícios de assinatura no agendamento público.
 *
 * Somente no Worker: usa service_role e as RPCs book_with_subscription /
 * get_subscription_benefits. O navegador nunca envia professional_id nem
 * "possuo assinatura": ele envia slug + contato + código de acesso, e o banco
 * valida e consome o benefício em uma única transação.
 */

import { reconcileProfessionalSubscriptions, StripeBillingError } from "./stripe-billing.server";
import { verifyTurnstile } from "./turnstile";

type ProfessionalRow = { id: string; slug: string; business_name: string };
type BenefitRow = {
  subscription_id: string;
  plan_id: string;
  plan_name: string;
  service_id: string;
  service_name: string;
  quantity: number;
  used: number;
  remaining: number;
  current_period_end: string | null;
  status: string;
};
type BookingRpcRow = { id: string; access_code: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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

function requirePost(request: Request, url: URL): void {
  if (request.method !== "POST") throw new StripeBillingError(405, "Método não permitido.");
  const origin = request.headers.get("origin");
  if (origin && origin !== url.origin) {
    throw new StripeBillingError(403, "Origem da requisição não permitida.");
  }
}

function requireString(value: unknown, name: string, max = 500): string {
  if (typeof value !== "string" || value.trim() === "" || value.length > max) {
    throw new StripeBillingError(400, `Dado inválido: ${name}.`);
  }
  return value.trim();
}

function optionalString(value: unknown, max = 2000): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || value.length > max) {
    throw new StripeBillingError(400, "Dado inválido nos observações.");
  }
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function requireUuid(value: unknown, name: string): string {
  if (typeof value !== "string" || !UUID_RE.test(value)) {
    throw new StripeBillingError(400, `Dado inválido: ${name}.`);
  }
  return value;
}

function requireFutureIso(value: unknown, name: string): string {
  if (typeof value !== "string" || Number.isNaN(Date.parse(value))) {
    throw new StripeBillingError(400, `Data inválida: ${name}.`);
  }
  const date = new Date(value);
  if (date.getTime() <= Date.now()) {
    throw new StripeBillingError(400, `Data inválida: ${name}.`);
  }
  return date.toISOString();
}

function requireContact(value: unknown): string {
  const contact = requireString(value, "contato", 320);
  const digits = contact.replace(/\D/g, "");
  const isEmail = contact.includes("@");
  if (isEmail) {
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(contact)) {
      throw new StripeBillingError(400, "Informe um e-mail ou WhatsApp válido.");
    }
  } else if (digits.length < 10 || digits.length > 13) {
    throw new StripeBillingError(400, "Informe um e-mail ou WhatsApp válido.");
  }
  return contact;
}

function requireAccessCode(value: unknown): string {
  const code = requireString(value, "código de acesso", 6);
  if (!/^\d{6}$/.test(code)) {
    throw new StripeBillingError(400, "Informe o código de acesso de 6 dígitos.");
  }
  return code;
}

async function restOne<T>(table: string, params: Record<string, string>): Promise<T | null> {
  const key = requireEnv("SUPABASE_SERVICE_ROLE_KEY");
  const url = new URL(`${requireEnv("SUPABASE_URL").replace(/\/$/, "")}/rest/v1/${table}`);
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);

  const headers: Record<string, string> = { apikey: key, "content-type": "application/json" };
  if (!key.startsWith("sb_secret_") && !key.startsWith("sb_publishable_")) {
    headers.authorization = `Bearer ${key}`;
  }
  const response = await fetch(url, { headers });
  if (!response.ok) throw new Error(`Supabase REST ${table} falhou (${response.status}).`);
  const rows = (await response.json()) as T[];
  return rows[0] ?? null;
}

/**
 * Traduz o erro das RPCs para HTTP sem repassar detalhes internos do banco.
 * O corpo do PostgREST nunca é devolvido ao navegador: só mensagens fixas.
 */
function rpcErrorDetail(detail: string): StripeBillingError {
  if (detail.includes("rate_limited")) {
    return new StripeBillingError(
      429,
      "Muitas tentativas. Aguarde alguns minutos e tente novamente.",
    );
  }
  if (detail.includes("invalid_client")) {
    return new StripeBillingError(400, "Contato ou código de acesso inválido.");
  }
  if (detail.includes("subscription_not_found")) {
    return new StripeBillingError(404, "Assinatura não encontrada para este contato e código.");
  }
  if (detail.includes("subscription_unavailable")) {
    return new StripeBillingError(
      409,
      "Esta assinatura está vencida, cancelada ou sem direito a agendamentos.",
    );
  }
  if (detail.includes("benefit_exhausted")) {
    return new StripeBillingError(409, "O limite deste serviço no plano já foi utilizado.");
  }
  if (detail.includes("benefit_unavailable")) {
    return new StripeBillingError(409, "Este serviço não está incluído no plano contratado.");
  }
  if (detail.includes("invalid_employee")) {
    return new StripeBillingError(400, "Selecione um profissional disponível para este serviço.");
  }
  if (detail.includes("schedule_unavailable")) {
    return new StripeBillingError(
      409,
      "Esse horário está fora do funcionamento ou bloqueado. Escolha outro.",
    );
  }
  if (detail.includes("slot_conflict")) {
    return new StripeBillingError(409, "Esse horário acabou de ser reservado. Escolha outro.");
  }
  if (detail.includes("invalid_request")) {
    return new StripeBillingError(400, "Dados inválidos para o agendamento.");
  }
  if (detail.includes("no_conflito_agendamentos") || detail.includes("exclusion")) {
    return new StripeBillingError(409, "Esse horário acabou de ser reservado. Escolha outro.");
  }
  return new StripeBillingError(500, "Não foi possível concluir o agendamento com o plano.");
}

async function callRpcList<T>(name: string, body: Record<string, unknown>): Promise<T[]> {
  const key = requireEnv("SUPABASE_SERVICE_ROLE_KEY");
  const base = requireEnv("SUPABASE_URL").replace(/\/$/, "");
  const headers: Record<string, string> = { apikey: key, "content-type": "application/json" };
  if (!key.startsWith("sb_secret_") && !key.startsWith("sb_publishable_")) {
    headers.authorization = `Bearer ${key}`;
  }

  const response = await fetch(`${base}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const detail = (await response.text().catch(() => "")).slice(0, 500);
    throw rpcErrorDetail(detail);
  }
  const rows = (await response.json()) as T[];
  return Array.isArray(rows) ? rows : [];
}

async function callRpc<T>(name: string, body: Record<string, unknown>): Promise<T> {
  const rows = await callRpcList<T>(name, body);
  if (rows.length === 0) {
    // O banco não confirmou a operação: não invente sucesso nem detalhe interno.
    throw new StripeBillingError(500, "Não foi possível concluir o agendamento com o plano.");
  }
  return rows[0];
}

async function professionalBySlug(slug: string): Promise<ProfessionalRow> {
  const pro = await restOne<ProfessionalRow>("profissionais", {
    select: "id,slug,business_name",
    slug: `eq.${slug}`,
  });
  if (!pro) throw new StripeBillingError(404, "Estabelecimento não encontrado.");
  return pro;
}

/** Benefícios reais, emitidos somente depois da validação no banco. */
export async function handleSubscriptionBenefits(request: Request): Promise<Response> {
  const url = new URL(request.url);
  requirePost(request, url);
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) throw new StripeBillingError(400, "Requisição inválida.");

  const slug = requireString(body.slug, "estabelecimento", 200);
  const contact = requireContact(body.contact);
  const code = requireAccessCode(body.code);
  const pro = await professionalBySlug(slug);
  // Atualiza o espelho local com o Stripe antes de consultar benefícios
  // (compensa webhook de renovação não entregue). Nunca bloqueia a consulta.
  await reconcileProfessionalSubscriptions(pro.id);

  const benefits = await callRpcList<BenefitRow>("get_subscription_benefits", {
    _professional_id: pro.id,
    _contact: contact,
    _code: code,
  });
  return jsonResponse({
    benefits: benefits.map((row) => ({
      subscriptionId: row.subscription_id,
      planId: row.plan_id,
      planName: row.plan_name,
      serviceId: row.service_id,
      serviceName: row.service_name,
      quantity: row.quantity,
      used: row.used,
      remaining: row.remaining,
      currentPeriodEnd: row.current_period_end,
      status: row.status,
    })),
  });
}

/** Painel de assinaturas do cliente: contato + código validados no banco. */
export async function handleClientSubscriptions(request: Request): Promise<Response> {
  const url = new URL(request.url);
  requirePost(request, url);
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) throw new StripeBillingError(400, "Requisição inválida.");
  const contact = requireContact(body.contact);
  const code = requireAccessCode(body.code);
  const items = await callRpcList<unknown>("client_subscription_dashboard", {
    _contact: contact,
    _code: code,
  }).catch(() => {
    throw new StripeBillingError(500, "Não foi possível consultar suas assinaturas.");
  });
  // A RPC retorna um array JSON único; PostgREST pode entregá-lo já como lista.
  const list = items.length === 1 && Array.isArray(items[0]) ? (items[0] as unknown[]) : items;
  return jsonResponse({ items: list });
}

/** Grava agendamento e consumo da utilização na mesma transação. */
export async function handleSubscriptionBooking(request: Request): Promise<Response> {
  const url = new URL(request.url);
  requirePost(request, url);
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) throw new StripeBillingError(400, "Requisição inválida.");

  const slug = requireString(body.slug, "estabelecimento", 200);
  const contact = requireContact(body.contact);
  const code = requireAccessCode(body.code);
  const pro = await professionalBySlug(slug);
  // Mesma reconciliação da consulta de benefícios: o consumo exige período e
  // status atualizados no banco.
  await reconcileProfessionalSubscriptions(pro.id);

  const captchaToken = typeof body.captchaToken === "string" ? body.captchaToken : "";
  const captchaRequired = import.meta.env.PROD || env("NODE_ENV") === "production";
  if (captchaRequired && !captchaToken) {
    throw new StripeBillingError(400, "Conclua a verificação de segurança antes de continuar.");
  }
  if (captchaToken) {
    const configured = env("APP_SITE_URL");
    const expectedHost = configured ? new URL(configured).hostname : url.hostname;
    const result = await verifyTurnstile(captchaToken, env("TURNSTILE_SECRET_KEY"), expectedHost);
    if (!result.ok) {
      throw new StripeBillingError(400, "Verificação de segurança expirada. Tente novamente.");
    }
  }

  const subscriptionId = requireUuid(body.subscription_id, "assinatura");
  const serviceId = requireUuid(body.service_id, "serviço");
  const employeeId =
    body.employee_id === null || body.employee_id === undefined
      ? null
      : requireUuid(body.employee_id, "profissional");
  const startsAt = requireFutureIso(body.starts_at, "início");
  const endsAt = requireFutureIso(body.ends_at, "fim");
  if (Date.parse(endsAt) <= Date.parse(startsAt)) {
    throw new StripeBillingError(400, "Horário de término inválido.");
  }
  const clientName = requireString(body.client_name, "nome", 200);
  const clientPhone = requireString(body.client_phone, "WhatsApp", 30);
  const clientEmail = optionalString(body.client_email, 320);
  const notes = optionalString(body.notes, 2000);

  const booked = await callRpc<BookingRpcRow>("book_with_subscription", {
    _professional_id: pro.id,
    _subscription_id: subscriptionId,
    _contact: contact,
    _code: code,
    _service_id: serviceId,
    _employee_id: employeeId,
    _starts_at: startsAt,
    _ends_at: endsAt,
    _client_name: clientName,
    _client_phone: clientPhone,
    _client_email: clientEmail,
    _notes: notes,
  });
  return jsonResponse({ id: booked.id, accessCode: booked.access_code });
}
